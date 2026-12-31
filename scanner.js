/* bnkbud Scanner v3.5.0 — Universal Intelligent Academic Scanner (9-Stage Adaptive Offline OCR + PDF-Native + QR) */
window.BnkScanner = (function () {
  'use strict';

  let tesseractReady = null;
  let activeStream = null;
  let activeVideoEl = null;
  let scanRafId = null;
  let cameraGen = 0; // bumped on every start/stop; stale async starts self-abort
  let cameraVisHandler = null;
  let activeScanGen = 0; // bumped on cancelActiveScan() for graceful cancellation
  const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

  const LOCAL_OCR_ASSETS = [
    './libs/tesseract.min.js',
    './libs/worker.min.js',
    './libs/tesseract-core-lstm.wasm',
    './libs/tesseract-core-lstm.wasm.js',
    './libs/tesseract-core-simd-lstm.wasm',
    './libs/tesseract-core-simd-lstm.wasm.js',
    './libs/eng.traineddata.gz'
  ];

  const SCAN_MODES = {
    quick:   { id: 'quick',   label: 'Quick',   maxPasses: 2,  psms: ['6', '11'], targetLatencyMs: 2500 },
    smart:   { id: 'smart',   label: 'Smart',   maxPasses: 5,  psms: ['6', '11', '4', '7'], targetLatencyMs: 6000 },
    extreme: { id: 'extreme', label: 'Extreme', maxPasses: 10, psms: ['6', '11', '4', '7', '8', '3', '13'], targetLatencyMs: 14000 }
  };

  const DAY_LIST = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const DAY_MAP = {
    mon: 'Mon', monday: 'Mon', mo: 'Mon', mond: 'Mon', m0nday: 'Mon', m0n: 'Mon',
    somwar: 'Mon', somvar: 'Mon', 'सोमवार': 'Mon', 'सोम': 'Mon',
    tue: 'Tue', tues: 'Tue', tuesday: 'Tue', tu: 'Tue', tue5day: 'Tue',
    mangalwar: 'Tue', mangalvar: 'Tue', 'मंगलवार': 'Tue', 'मंगल': 'Tue',
    wed: 'Wed', wednesday: 'Wed', we: 'Wed', wedn: 'Wed',
    budhwar: 'Wed', budhvar: 'Wed', 'बुधवार': 'Wed', 'बुध': 'Wed',
    thu: 'Thu', thur: 'Thu', thurs: 'Thu', thursday: 'Thu', th: 'Thu',
    guruwar: 'Thu', guruvar: 'Thu', brihaspatiwar: 'Thu', 'गुरुवार': 'Thu', 'गुरु': 'Thu',
    fri: 'Fri', friday: 'Fri', fr: 'Fri', frid: 'Fri',
    shukrawar: 'Fri', shukravar: 'Fri', 'शुक्रवार': 'Fri', 'शुक्र': 'Fri',
    sat: 'Sat', saturday: 'Sat', sa: 'Sat', satu: 'Sat', '5at': 'Sat',
    shaniwar: 'Sat', shanivar: 'Sat', 'शनिवार': 'Sat', 'शनि': 'Sat',
    sun: 'Sun', sunday: 'Sun', su: 'Sun', sund: 'Sun',
    raviwar: 'Sun', ravivar: 'Sun', 'रविवार': 'Sun', 'रवि': 'Sun'
  };

  const IGNORE_CELL_REGEX = /^(break|lunch|lunchh|lunch\s*break|nch|aunch|unch|recess|tea|tea\s*break|tiffin|short\s*break|long\s*break|free|holiday|off|na|n\/a|nil|none|empty|-+|–+|—+|x+|time|day|days|day\s*\/\s*time|time\s*\/\s*day|sr\.?\s*no\.?|period|slot|lecture)$/i;
  const FOOTER_STOP_REGEX = /\b(course\s*code|subject\s*code|course\s*name|faculty\s*name|prepared\s*by|issued\s*by|approved\s*by|abrivaition|abbreviation|initials|class\s*coordinator|hod\s*sign|principal|dean)\b/i;
  const ROOM_REGEX = /\b(?:(?:ULC|LH|CR|LT|NH|AB|NB|OB|SB|MB|CB|BLOCK|BLDG|ROOM|RM|HALL|AUD|COMPUTER\s*LAB|COMP\s*LAB|LAB|CLASS)\s*[-:.]?\s*\d[A-Z0-9]{0,5}(?:[-\/][A-Z0-9]{1,4})?)\b/i;
  const FACULTY_REGEX = /\b(?:Prof\.?|Dr\.?|Mr\.?|Ms\.?|Mrs\.?|Er\.?|Asst\.?\s*Prof\.?)\s+(?:[A-Z]\.\s*)?(?![A-Z]{2,}\b)[A-Z][a-z]{1,14}(?:\s+(?![A-Z]{2,}\b)[A-Z][a-z]{1,14})?/;
  const OPTIONAL_REGEX = /\b(library|lib\b|sports?|mentoring|mentor|minor|mdmc|mini\s*project|spcr|expert\s*session|counsel\w*|activity|club|elective|open\s*elective|self\s*study|nptel|honours?|honors?|remedial|yoga|nss|ncc)\b/i;
  const LAB_REGEX = /(\(\s*p\s*\)|\blab\b|\bpractical\b|\bprac\b|\bworkshop\b|\bstudio\b|\bbatch\b|\bb[123]\b)/i;

  function loadScript(src, timeoutMs) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      let done = false;
      const timer = timeoutMs ? setTimeout(() => {
        if (done) return;
        done = true;
        s.remove();
        reject(new Error('Local OCR engine timed out. Check offline assets.'));
      }, timeoutMs) : null;
      s.src = src;
      s.async = true;
      s.onload = () => { if (!done) { done = true; if (timer) clearTimeout(timer); resolve(); } };
      s.onerror = () => { if (!done) { done = true; if (timer) clearTimeout(timer); reject(new Error(`Local OCR asset missing: ${src}`)); } };
      document.head.appendChild(s);
    });
  }

  // Strictly local-only Tesseract loading (no CDN fallback for core scans per v3.5.0 offline contract)
  function ensureTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!tesseractReady) {
      const attempt = (async () => {
        await loadScript('./libs/tesseract.min.js', 20000);
        if (!window.Tesseract) throw new Error('Local OCR engine failed to load (./libs/tesseract.min.js missing).');
        return window.Tesseract;
      })();
      tesseractReady = attempt.catch((err) => { tesseractReady = null; throw err; });
    }
    return tesseractReady;
  }

  // Pin explicit local workerPath, corePath, and langPath — zero external CDN dependency
  async function tesseractWorkerOpts() {
    return {
      workerPath: './libs/worker.min.js',
      corePath: './libs',
      langPath: './libs',
      cacheMethod: 'none'
    };
  }

  async function checkOfflineOcrReadiness() {
    const report = { ready: true, assets: [], missing: [], checkedAt: new Date().toISOString() };
    if (typeof fetch !== 'function') {
      report.assets = LOCAL_OCR_ASSETS.map((p) => ({ path: p, ok: true, mode: 'static-manifest' }));
      return report;
    }
    for (const asset of LOCAL_OCR_ASSETS) {
      try {
        const res = await fetch(asset, { method: 'HEAD' });
        const ok = !!(res && res.ok);
        report.assets.push({ path: asset, ok, size: Number(res.headers && res.headers.get('content-length')) || 0 });
        if (!ok) { report.ready = false; report.missing.push(asset); }
      } catch (_) {
        report.assets.push({ path: asset, ok: false, size: 0 });
        report.ready = false;
        report.missing.push(asset);
      }
    }
    return report;
  }

  function cancelActiveScan() {
    activeScanGen += 1;
    return activeScanGen;
  }

  function assertImageFile(file, opts) {
    const o = opts || {};
    if (!file) throw new Error('No image selected. Please try again.');
    if (file.size && file.size > MAX_IMAGE_BYTES) {
      throw new Error('Image too large (max 15 MB). Use a smaller image.');
    }
    if (o.requireImageType && file.type && !/^image\//i.test(file.type)) {
      throw new Error('Not a valid image file. Upload a QR screenshot or photo.');
    }
  }

  async function ensureJsQR() {
    if (typeof window.jsQR === 'function') return window.jsQR;
    try {
      await loadScript('./libs/jsqr.min.js?v=3.1.0', 20000);
      if (typeof window.jsQR === 'function') return window.jsQR;
    } catch (_) {}
    try {
      await loadScript('./libs/jsqr.min.js', 20000);
      if (typeof window.jsQR === 'function') return window.jsQR;
    } catch (__) {}
    return null;
  }

  /* ---- Step 1: Universal Image Preprocessor (Light/Dark Mode, Any Pastel/Header Colors, Colored Ink) ---- */
  async function preprocessTimetableImage(file) {
    assertImageFile(file);
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;

        const targetMinW = 1600;
        const MAX_DIM = 2200; // cap BOTH axes (tall screenshots too)
        let scale = 1;
        if (w < targetMinW) scale = Math.min(2.6, targetMinW / Math.max(1, w));
        else if (w > MAX_DIM) scale = MAX_DIM / w;
        if (h * scale > MAX_DIM) scale = MAX_DIM / Math.max(1, h);
        if (w * scale > MAX_DIM) scale = MAX_DIM / Math.max(1, w);
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));

        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);

        // Keep a soft neutral grayscale canvas as a safe fallback for faint/non-standard screenshots
        const softCanvas = document.createElement('canvas');
        softCanvas.width = w;
        softCanvas.height = h;
        const softCtx = softCanvas.getContext('2d', { willReadFrequently: true });
        softCtx.drawImage(canvas, 0, 0);

        const imgData = ctx.getImageData(0, 0, w, h);
        const d = imgData.data;

        // Detect full dark-mode screenshots (>55% dark pixels) and invert them cleanly
        let darkCount = 0;
        let sampleTotal = 0;
        for (let i = 0; i < d.length; i += 16) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          if (lum < 95) darkCount++;
          sampleTotal++;
        }
        const isDarkScreenshot = sampleTotal > 0 && (darkCount / sampleTotal) > 0.55;
        if (isDarkScreenshot) {
          for (let i = 0; i < d.length; i += 4) {
            d[i] = 255 - d[i];
            d[i + 1] = 255 - d[i + 1];
            d[i + 2] = 255 - d[i + 2];
          }
        }

        // Build soft grayscale fallback canvas (mild contrast stretch only)
        const softData = softCtx.getImageData(0, 0, w, h);
        const sd = softData.data;
        for (let i = 0; i < sd.length; i += 4) {
          const r = isDarkScreenshot ? 255 - sd[i] : sd[i];
          const g = isDarkScreenshot ? 255 - sd[i + 1] : sd[i + 1];
          const b = isDarkScreenshot ? 255 - sd[i + 2] : sd[i + 2];
          const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
          sd[i] = sd[i + 1] = sd[i + 2] = lum;
        }
        softCtx.putImageData(softData, 0, 0);

        // Pass 1: Row-band classifier for colored headers vs dark headers with white text
        const bandMode = new Uint8Array(h);
        for (let y = 0; y < h; y++) {
          let darkBgPx = 0;
          let coloredBgPx = 0;
          let veryDarkInkPx = 0;
          let brightPx = 0;
          const rowOff = y * w * 4;
          for (let x = 0; x < w; x += 2) {
            const i = rowOff + x * 4;
            const r = d[i], g = d[i + 1], b = d[i + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const sat = Math.max(r, g, b) - Math.min(r, g, b);
            if (lum < 60 && sat < 55) veryDarkInkPx++;
            else if (sat > 38 && lum >= 55 && lum <= 210) coloredBgPx++;
            if (lum < 115) darkBgPx++;
            else if (lum > 195) brightPx++;
          }
          const sampled = w / 2;
          if (coloredBgPx > sampled * 0.34 && veryDarkInkPx > sampled * 0.006) {
            bandMode[y] = 2; // Black text on colored header (green/blue/orange/yellow)
          } else if (darkBgPx > sampled * 0.42 && brightPx > sampled * 0.02 && veryDarkInkPx < sampled * 0.02) {
            bandMode[y] = 1; // White text on dark navy/black header
          }
        }

        // Pass 2: Clean grayscale buffer lifting pastel/colored cell fills while preserving ink & borders
        const hist = new Uint32Array(256);
        const gray = new Uint8Array(w * h);

        for (let y = 0; y < h; y++) {
          const mode = bandMode[y];
          for (let x = 0; x < w; x++) {
            const p = y * w + x;
            const i = p * 4;
            const r = d[i], g = d[i + 1], b = d[i + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            const minC = Math.min(r, g, b);
            const maxC = Math.max(r, g, b);
            const sat = maxC - minC;

            let v;
            if (mode === 1) {
              const isDarkBg = lum < 130 && maxC < 170;
              v = isDarkBg ? 255 : Math.max(0, 255 - lum);
            } else if (mode === 2) {
              if (sat > 28 && lum > 58) v = 255;
              else v = Math.round(lum);
            } else {
              // Lift ANY pastel/light colored cell background (blue, pink, green, yellow, orange, purple)
              const isLightPastelFill = lum > 168 && sat > 22;
              const isGreenFill = g > r + 28 && g > b + 28 && lum > 62;
              const isYellowFill = lum > 175 && maxC > 200;
              const isColoredInk = sat > 52 && lum < 155;
              if (isLightPastelFill || isYellowFill || isGreenFill) {
                v = 255;
              } else if (isColoredInk) {
                v = Math.round(0.32 * lum + 0.68 * minC);
              } else {
                v = Math.round(lum);
              }
            }

            v = v < 0 ? 0 : v > 255 ? 255 : v;
            gray[p] = v;
            hist[v]++;
          }
        }

        // Percentile auto-levels stretch
        const total = w * h;
        let low = 0, high = 255, acc = 0;
        for (let v = 0; v < 256; v++) {
          acc += hist[v];
          if (acc >= total * 0.008) { low = v; break; }
        }
        acc = 0;
        for (let v = 255; v >= 0; v--) {
          acc += hist[v];
          if (acc >= total * 0.03) { high = v; break; }
        }
        const span = Math.max(45, high - low);

        const cleanGray = new Uint8Array(w * h);
        for (let i = 0, p = 0; i < d.length; i += 4, p++) {
          let v = ((gray[p] - low) * 255) / span;
          if (v < 0) v = 0;
          else if (v > 255) v = 255;
          if (v > 205) v = 255;
          else if (v < 140) v = Math.max(0, Math.round(v * 0.68));
          else v = Math.round(v);
          cleanGray[p] = v;
          d[i] = d[i + 1] = d[i + 2] = v;
        }

        ctx.putImageData(imgData, 0, 0);
        resolve({ canvas, softCanvas, gray: cleanGray, width: w, height: h });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Could not open photo. Try a clearer image.'));
      };
      img.src = url;
    });
  }

  /* ---- Step 2: Bordered Table Grid Detector (Supports Dark & Faint Gray Excel Gridlines) ---- */
  function clusterCoords(coords, tol) {
    if (!coords.length) return [];
    const groups = [[coords[0]]];
    for (let i = 1; i < coords.length; i++) {
      const last = groups[groups.length - 1];
      if (coords[i] - last[last.length - 1] <= tol) {
        last.push(coords[i]);
      } else {
        groups.push([coords[i]]);
      }
    }
    return groups.map((g) => Math.round(g.reduce((a, b) => a + b, 0) / g.length));
  }

  function detectTableGrid(gray, w, h) {
    // Allow faint Excel borders (up to 198) and small gaps (up to 8px) for slightly tilted phone photos
    const DARK_THR = 198;
    const hRaw = [];

    const minHRun = w * 0.28;
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      let best = 0, cur = 0, gap = 0;
      for (let x = 0; x < w; x++) {
        if (gray[rowOff + x] < DARK_THR) {
          cur += 1 + gap;
          gap = 0;
          if (cur > best) best = cur;
        } else if (cur > 0 && gap < 8) {
          gap++;
        } else {
          cur = 0;
          gap = 0;
        }
      }
      if (best >= minHRun) hRaw.push(y);
    }

    const rowYs = clusterCoords(hRaw, Math.max(5, Math.round(h * 0.005)));
    if (rowYs.length < 4) return null;

    const yTop = rowYs[0];
    const yBot = rowYs[rowYs.length - 1];
    const spanH = yBot - yTop;
    if (spanH < h * 0.20) return null;

    const minVRun = spanH * 0.22;
    const vRaw = [];
    for (let x = 0; x < w; x++) {
      let best = 0, cur = 0, gap = 0;
      for (let y = yTop; y <= yBot; y++) {
        if (gray[y * w + x] < DARK_THR) {
          cur += 1 + gap;
          gap = 0;
          if (cur > best) best = cur;
        } else if (cur > 0 && gap < 8) {
          gap++;
        } else {
          cur = 0;
          gap = 0;
        }
      }
      if (best >= minVRun) vRaw.push(x);
    }

    const colXs = clusterCoords(vRaw, Math.max(6, Math.round(w * 0.006)));
    if (colXs.length < 4) return null;

    return { rowYs, colXs };
  }

  function hasHorizontalBorder(gray, w, h, y, x0, x1) {
    const xa = Math.round(x0 + (x1 - x0) * 0.14);
    const xb = Math.round(x1 - (x1 - x0) * 0.14);
    if (xb <= xa) return true;
    const ya = Math.max(0, y - 4);
    const yb = Math.min(h - 1, y + 4);
    let darkCols = 0;
    for (let x = xa; x <= xb; x++) {
      let hit = false;
      for (let yy = ya; yy <= yb; yy++) {
        if (gray[yy * w + x] < 195) { hit = true; break; }
      }
      if (hit) darkCols++;
    }
    return darkCols / (xb - xa + 1) >= 0.38;
  }

  function hasVerticalBorder(gray, w, h, x, y0, y1) {
    const ya = Math.round(y0 + (y1 - y0) * 0.14);
    const yb = Math.round(y1 - (y1 - y0) * 0.14);
    if (yb <= ya) return true;
    const xa = Math.max(0, x - 4);
    const xb = Math.min(w - 1, x + 4);
    let darkRows = 0;
    for (let y = ya; y <= yb; y++) {
      let hit = false;
      for (let xx = xa; xx <= xb; xx++) {
        if (gray[y * w + xx] < 195) { hit = true; break; }
      }
      if (hit) darkRows++;
    }
    return darkRows / (yb - ya + 1) >= 0.38;
  }

  function cellInkRatio(gray, w, h, x0, y0, x1, y1) {
    const padX = Math.min(6, Math.max(3, Math.round((x1 - x0) * 0.04)));
    const padY = Math.min(6, Math.max(3, Math.round((y1 - y0) * 0.06)));
    const xa = Math.max(0, x0 + padX);
    const xb = Math.min(w - 1, x1 - padX);
    const ya = Math.max(0, y0 + padY);
    const yb = Math.min(h - 1, y1 - padY);
    if (xb <= xa + 4 || yb <= ya + 4) return 0;
    let dark = 0;
    let total = 0;
    for (let y = ya; y <= yb; y += 2) {
      const off = y * w;
      for (let x = xa; x <= xb; x += 2) {
        total++;
        if (gray[off + x] < 165) dark++;
      }
    }
    return total ? dark / total : 0;
  }

  function cropCellToCanvas(srcCanvas, x0, y0, x1, y1) {
    const padX = Math.min(6, Math.max(3, Math.round((x1 - x0) * 0.03)));
    const padY = Math.min(6, Math.max(3, Math.round((y1 - y0) * 0.05)));
    const sx = Math.max(0, x0 + padX);
    const sy = Math.max(0, y0 + padY);
    const sw = Math.max(1, (x1 - padX) - sx);
    const sh = Math.max(1, (y1 - padY) - sy);

    // v3.9.0: Higher upscale + wider white quiet-zone margin for Tesseract LSTM accuracy
    const scale = Math.min(3.2, Math.max(1.4, 145 / Math.min(sw, sh)));
    const dw = Math.round(sw * scale);
    const dh = Math.round(sh * scale);
    const margin = 24;

    const c = document.createElement('canvas');
    c.width = dw + margin * 2;
    c.height = dh + margin * 2;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(srcCanvas, sx, sy, sw, sh, margin, margin, dw, dh);
    try {
      const imgData = ctx.getImageData(margin, margin, dw, dh);
      const d = imgData.data;
      let lo = 255, hi = 0;
      for (let i = 0; i < d.length; i += 4) {
        const lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
        if (lum < lo) lo = lum;
        if (lum > hi) hi = lum;
      }
      const span = Math.max(18, hi - lo);
      if (span < 215) {
        for (let i = 0; i < d.length; i += 4) {
          const lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
          let v = ((lum - lo) * 255) / span;
          v = v < 145 ? Math.max(0, v * 0.82) : v > 205 ? 255 : v;
          const out = v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
          d[i] = d[i + 1] = d[i + 2] = out;
        }
        ctx.putImageData(imgData, margin, margin);
      }
    } catch (_) {}
    return c;
  }

  /* ---- Normalization Helpers ---- */
  function normalizeDayToken(txt) {
    const raw = String(txt || '').trim();
    if (!raw || raw.length > 26) return null;
    // Check individual words too (e.g. "Monday (1)" or "DAY: MON")
    const words = raw.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    for (const w of words) {
      if (w.length < 2 || w.length > 12) continue;
      if (DAY_MAP[w]) return DAY_MAP[w];
      if (w.length >= 3 && DAY_MAP[w.slice(0, 3)]) return DAY_MAP[w.slice(0, 3)];
    }
    const clean = raw.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (clean.length >= 3 && clean.length <= 12) {
      if (/m[o0]nd?a?y?/.test(clean)) return 'Mon';
      if (/tue/.test(clean)) return 'Tue';
      if (/wed/.test(clean)) return 'Wed';
      if (/thu/.test(clean)) return 'Thu';
      if (/fri/.test(clean)) return 'Fri';
      if (/sat/.test(clean)) return 'Sat';
    }
    return null;
  }

  function normTimeToken(raw, isEnd = false, refStartMins = null, ampmHint = null) {
    const s = String(raw || '')
      .replace(/[Oo](?=\d)/g, '0')
      .replace(/(?<=\d)[Oo]/g, '0')
      .replace(/[lI|](?=\d)/g, '1');

    let hh = null;
    let mm = 0;
    const ampmMatch = s.match(/\b(am|pm)\b/i);
    const ampm = ampmMatch ? ampmMatch[1].toLowerCase() : (ampmHint ? ampmHint.toLowerCase() : null);

    let m = s.match(/(\d{1,2})\s*[:.;,]\s*(\d{2})/);
    if (m) {
      hh = Number(m[1]);
      mm = Number(m[2]);
    } else {
      // 4-digit military/compact format like 0930 or 1430
      m = s.match(/\b([012]?\d)(\d{2})\b/);
      if (m && Number(m[1]) <= 23 && Number(m[2]) <= 59) {
        hh = Number(m[1]);
        mm = Number(m[2]);
      } else {
        // Hour-only format like "9 AM", "10", "2 PM"
        m = s.match(/\b(\d{1,2})\b/);
        if (m) {
          hh = Number(m[1]);
          mm = 0;
        }
      }
    }

    if (hh === null || isNaN(hh) || isNaN(mm) || hh > 23 || mm > 59) return null;

    if (ampm === 'pm' && hh < 12) hh += 12;
    else if (ampm === 'am' && hh === 12) hh = 0;
    else if (!ampm) {
      // College timetable heuristic: 1:00–7:59 are PM (13:00–19:59)
      if (hh >= 1 && hh <= 7) hh += 12;
      else if (isEnd && refStartMins !== null && hh * 60 + mm < refStartMins && hh < 12) hh += 12;
    }

    if (hh < 7 || hh > 21) return null;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  function extractTimeRangeFromText(text) {
    const s = String(text || '')
      .replace(/[Oo](?=\d)/g, '0')
      .replace(/(?<=\d)[Oo]/g, '0')
      .replace(/[|]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // 1. Standard HH:MM - HH:MM (optional AM/PM)
    const rangeRe = /(\d{1,2}\s*[:.;,]\s*\d{2}(?:\s*[ap]m)?)\s*(?:[-–—~]|to|t0|1o)+\s*(\d{1,2}\s*[:.;,]\s*\d{2}(?:\s*[ap]m)?)/i;
    let m = s.match(rangeRe);
    if (m) {
      const start = normTimeToken(m[1]);
      if (start) {
        const startM = window.BnkEngine.toMins(start);
        const end = normTimeToken(m[2], true, startM);
        if (end && window.BnkEngine.toMins(end) > startM && window.BnkEngine.toMins(end) - startM <= 300) {
          return { start, end };
        }
      }
    }

    // 2. 4-digit compact range like "0930 - 1030"
    m = s.match(/\b(\d{3,4})\s*(?:[-–—~]|to)+\s*(\d{3,4})\b/i);
    if (m) {
      const start = normTimeToken(m[1]);
      if (start) {
        const startM = window.BnkEngine.toMins(start);
        const end = normTimeToken(m[2], true, startM);
        if (end && window.BnkEngine.toMins(end) > startM && window.BnkEngine.toMins(end) - startM <= 300) {
          return { start, end };
        }
      }
    }

    // 3. Hour-only range like "9 - 10", "10 to 11", "9 AM - 10 AM"
    m = s.match(/\b(\d{1,2}(?:\s*[ap]m)?)\s*(?:[-–—~]|to)+\s*(\d{1,2}(?:\s*[ap]m)?)\b/i);
    if (m) {
      const start = normTimeToken(m[1]);
      if (start) {
        const startM = window.BnkEngine.toMins(start);
        const end = normTimeToken(m[2], true, startM);
        if (end && window.BnkEngine.toMins(end) > startM && window.BnkEngine.toMins(end) - startM <= 240) {
          return { start, end };
        }
      }
    }

    // 4. Two separate HH:MM tokens in same cell (e.g. stacked on two lines: "09:30\n10:30")
    const allTimes = [...s.matchAll(/\b(\d{1,2}[:.;,]\d{2}(?:\s*[ap]m)?)\b/gi)];
    if (allTimes.length >= 2) {
      const start = normTimeToken(allTimes[0][1]);
      if (start) {
        const startM = window.BnkEngine.toMins(start);
        const end = normTimeToken(allTimes[1][1], true, startM);
        if (end && window.BnkEngine.toMins(end) > startM && window.BnkEngine.toMins(end) - startM <= 240) {
          return { start, end };
        }
      }
    }

    // 5. Single HH:MM token -> assume 1-hour slot
    if (allTimes.length === 1) {
      const start = normTimeToken(allTimes[0][1]);
      if (start) {
        const startM = window.BnkEngine.toMins(start);
        const endM = startM + 60;
        const end = `${String(Math.floor(endM / 60)).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}`;
        return { start, end, inferredEnd: true };
      }
    }

    return null;
  }

  /* ---- Subject canonicalisation (v3.1.0) ----
   * One identity per subject across OCR variants: break cells dropped,
   * confusables folded (0S->OS, D8MS->DBMS, S P C R->SPCR), trailing
   * Lab/Practical/B1-B3 moved to type=lab, exact duplicates deduped,
   * consecutive same-subject slots merged, display variant by frequency vote.
   * If engine.js provides BnkEngine.canonicalSubjectId it is authoritative
   * for identity+display; otherwise the local fallback below is used. */
  function toMinsSafe(hhmm) {
    if (window.BnkEngine && typeof window.BnkEngine.toMins === 'function') {
      const v = window.BnkEngine.toMins(hhmm);
      if (typeof v === 'number' && !isNaN(v)) return v;
    }
    const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  }

  function isBreakSubject(raw) {
    const t = String(raw || '').toLowerCase().replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) return false;
    return /^(nch|aunch|unch|lunch|tea|recess|tiffin|break|short break|long break|lunch break|tea break|nch break|aunch break|unch break)$/.test(t);
  }

  // Fold OCR confusables in a display string (identity + readable display).
  function foldConfusables(raw) {
    let t = String(raw || '').replace(/\s+/g, ' ').trim();
    if (/^(li|lib)$/i.test(t)) return 'Library';
    // Spaced-out acronym letters: S P C R -> SPCR, M D M C -> MDMC, O S -> OS
    t = t.replace(/\b(?:[A-Z0-9]\s+){1,}[A-Z0-9]\b/g, (m) => m.replace(/\s+/g, ''));
    // Mini Project-11 / -1l / -1I / -ll -> Mini Project-II
    t = t.replace(/\bmini\s*project\s*[-–]?\s*(?:11|1l|1i|ll|ii)\b/gi, 'Mini Project-II');
    // Per-token digit confusables in acronym-like tokens: 0S/O0S->OS,
    // 0OPS->OOPS, D8MS->DBMS. Only 0->O / 8->B, only when the digit is not
    // a trailing course number (CS101, B1 stay untouched).
    t = t.split(' ').map((tok) => {
      const core = tok.replace(/[^A-Za-z0-9]/g, '');
      if (/^[A-Z0-9]{2,7}$/.test(core) && /[A-Z]/.test(core) && /[08]/.test(core) && !/\d$/.test(core)) {
        // O0S -> OS (0 duplicating the O), but 0OPS -> OOPS (both kept)
        return tok.replace(/O0(?=[A-Z])/g, 'O').replace(/0/g, 'O').replace(/8/g, 'B');
      }
      if (/^0[A-Za-z]/.test(tok)) return 'O' + tok.slice(1);
      return tok;
    }).join(' ');
    return t.replace(/\s+/g, ' ').trim();
  }

  function truncateSubjectId(id) {
    const t = String(id || '').trim();
    if (t.length <= 28) return t;
    const cut = t.slice(0, 29);
    const sp = cut.lastIndexOf(' ');
    return (sp >= 8 ? cut.slice(0, sp) : t.slice(0, 28)).replace(/[\s\-–—/]+$/, '').trim();
  }

  // Returns {display, key, lab} for a raw subjectId (lab = trailing marker found).
  function canonicalSubject(rawId) {
    let id = foldConfusables(String(rawId || '').replace(/[()[\],;:]+/g, ' '));
    let lab = false;
    // v3.1.0: Keep "Lab" when stem is a generic noun (e.g. "Computer Lab") to avoid colliding with plain "Computer"
    const genericLabStems = /^(computer|programming|coding|hardware|software|electronics|physics|chemistry|workshop|project|mini\s*project|general|open|research|skill)$/i;
    for (let i = 0; i < 3; i++) {
      const m = id.match(/^(.*?)[\s\-–—]*(lab|practical|prac|b[123])$/i);
      if (!m || !m[1].trim()) break;
      const stem = m[1].trim();
      const suf = m[2].toLowerCase();
      if ((suf === 'lab' || suf === 'practical' || suf === 'prac') && genericLabStems.test(stem)) {
        lab = true;
        break;
      }
      lab = true;
      id = stem;
    }
    if (/^li$/i.test(id) || /^lib$/i.test(id)) id = 'Library';
    id = foldConfusables(id);
    let display = id;
    let key = null;
    const eng = window.BnkEngine;
    if (eng && typeof eng.canonicalSubjectId === 'function') {
      try {
        const c = eng.canonicalSubjectId(id);
        if (typeof c === 'string' && c.trim()) {
          display = foldConfusables(c.trim());
          key = display.toLowerCase().replace(/[^a-z0-9]/g, '');
        }
      } catch (_) { /* fall through to local identity */ }
    }
    if (!key) key = display.toLowerCase().replace(/[^a-z0-9]/g, '');
    // v3.1.0: Apply user-learned OCR aliases if stored
    try {
      const rawAliases = (typeof localStorage !== 'undefined' && localStorage.getItem('bnkbud_ocr_aliases')) || '';
      if (rawAliases) {
        const aliases = JSON.parse(rawAliases);
        const mapped = aliases[display] || aliases[key] || aliases[String(rawId || '').trim()];
        if (mapped && typeof mapped === 'string' && mapped.trim()) {
          display = mapped.trim();
          key = display.toLowerCase().replace(/[^a-z0-9]/g, '');
        }
      }
    } catch (_) {}
    return { display: truncateSubjectId(display), key, lab };
  }

  function mergeRoomFaculty(dst, src) {
    for (const f of ['room', 'faculty']) {
      const a = String(dst[f] || '').trim();
      const b = String(src[f] || '').trim();
      if (b && !a) dst[f] = b;
      else if (a && b && a.toLowerCase() !== b.toLowerCase() && !a.toLowerCase().includes(b.toLowerCase())) {
        dst[f] = f === 'faculty' ? `${a} / ${b}` : a; // room: keep first; faculty: keep both
      }
    }
  }

  function canonicalizeSlots(slots, opts) {
    const input = Array.isArray(slots) ? slots : [];
    const preserveBreaks = Boolean(opts && opts.preserveBreaks);
    // Pass 1: canonical identity + display-variant frequency voting
    const prepared = [];
    const votes = new Map(); // key -> Map(display -> {count, first})
    input.forEach((raw, idx) => {
      if (!raw || !raw.day || !raw.start || !raw.end) return;
      // v3.1.0: Reject invalid days (only Mon-Sat) and invalid/inverted times (e.g. 99:99 or end <= start)
      const allowSun = (typeof window !== 'undefined' && window.__bnkIncludeSunday === true);
      if (!(allowSun ? /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/i : /^(Mon|Tue|Wed|Thu|Fri|Sat)$/i).test(String(raw.day).trim())) return;
      if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(raw.start).trim()) || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(String(raw.end).trim())) return;
      if (toMinsSafe(raw.end) <= toMinsSafe(raw.start)) return;
      const rawId = String(raw.subjectId || raw.subjectName || '').trim();
      const isBrk = raw.type === 'break' || isBreakSubject(rawId) || isBreakSubject(raw.subjectName);
      if (isBrk) {
        if (!preserveBreaks) return;
        prepared.push({ raw, isBreak: true, idx });
        return;
      }
      if (!rawId) return;
      if (IGNORE_CELL_REGEX.test(rawId)) return;
      const canon = canonicalSubject(rawId);
      if (!canon.display || isBreakSubject(canon.display)) return;
      if (!votes.has(canon.key)) votes.set(canon.key, new Map());
      const vm = votes.get(canon.key);
      const v = vm.get(canon.display) || { count: 0, first: idx };
      v.count++;
      vm.set(canon.display, v);
      prepared.push({ raw, canon, idx });
    });
    const winner = new Map();
    for (const [key, vm] of votes.entries()) {
      let best = null;
      for (const [display, v] of vm.entries()) {
        const digitPenalty = /\d/.test(display) ? 1 : 0;
        const capsBonus = /^[A-Z0-9][A-Z0-9\s\-/]*$/.test(display) ? 1 : 0;
        const score = [v.count, -digitPenalty, capsBonus, -v.first];
        if (!best || score.some((x, i) => x !== best.score[i] && x > best.score[i] &&
            score.slice(0, i).every((y, j) => y === best.score[j]))) {
          best = { display, score };
        }
      }
      winner.set(key, best.display);
    }
    // Pass 2: build canonical slots, reclassify type, dedupe exact slots
    const byExact = new Map();
    for (const item of prepared) {
      const { raw, canon, idx } = item;
      if (item.isBreak) {
        const brkSlot = {
          slotId: raw.slotId || `ocr_${raw.day}_${String(raw.start).replace(':', '')}_lunch_${idx}`,
          day: raw.day,
          start: raw.start,
          end: raw.end,
          subjectId: 'LUNCH',
          subjectName: 'Lunch Break',
          room: '',
          faculty: '',
          type: 'break'
        };
        const exactKey = `${brkSlot.day}|${brkSlot.start}|${brkSlot.end}|__BREAK__`;
        if (!byExact.has(exactKey)) byExact.set(exactKey, brkSlot);
        continue;
      }
      const display = winner.get(canon.key) || canon.display;
      const nameText = `${raw.subjectId || ''} ${raw.subjectName || ''}`;
      const labMarker = canon.lab || LAB_REGEX.test(nameText);
      let type;
      if (OPTIONAL_REGEX.test(display) || OPTIONAL_REGEX.test(nameText)) type = 'optional';
      else if (labMarker || raw.type === 'lab') type = 'lab';
      else type = 'theory'; // Project Management / Tutorial / long theory: not optional, not lab
      const slot = Object.assign({}, raw, {
        slotId: raw.slotId || `ocr_${raw.day}_${String(raw.start).replace(':', '')}_${idx}`,
        subjectId: display,
        subjectName: foldConfusables(String(raw.subjectName || '').trim()) || display,
        room: String(raw.room || '').trim(),
        faculty: String(raw.faculty || '').trim(),
        type
      });
      if (type === 'optional') slot._origType = labMarker ? 'lab' : (raw._origType && raw._origType !== 'optional' ? raw._origType : 'theory');
      else if (slot._origType === 'optional') delete slot._origType;
      const exactKey = `${slot.day}|${slot.start}|${slot.end}|${canon.key}`;
      const prev = byExact.get(exactKey);
      if (!prev) { byExact.set(exactKey, slot); continue; }
      mergeRoomFaculty(prev, slot);
      if (slot.subjectName.length > prev.subjectName.length) prev.subjectName = slot.subjectName;
      // Type precedence on duplicates: lab > theory > optional
      const rank = { optional: 0, theory: 1, lab: 2 };
      if (rank[slot.type] > rank[prev.type]) {
        prev.type = slot.type;
        if (prev.type !== 'optional' && prev._origType === 'optional') delete prev._origType;
      }
    }
    // Pass 3: sort + merge consecutive same canonical subject on same day (never merge breaks).
    const dayOrder = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    const sorted = Array.from(byExact.values()).sort((a, b) => {
      const d = (dayOrder[a.day] ?? 9) - (dayOrder[b.day] ?? 9);
      return d !== 0 ? d : toMinsSafe(a.start) - toMinsSafe(b.start);
    });
    const out = [];
    for (const s of sorted) {
      const prev = out[out.length - 1];
      if (prev && prev.type !== 'break' && s.type !== 'break' && prev.day === s.day && prev.end === s.start &&
          canonicalSubject(prev.subjectId).key === canonicalSubject(s.subjectId).key) {
        prev.end = s.end;
        mergeRoomFaculty(prev, s);
        const rank = { optional: 0, theory: 1, lab: 2 };
        if (rank[s.type] > rank[prev.type]) prev.type = s.type;
        if (prev.type !== 'optional' && prev._origType === 'optional') delete prev._origType;
      } else {
        out.push(s);
      }
    }
    return out;
  }

  function cleanCellIntoSlot(rawText, day, start, end, idx, opts) {
    const preserveBreaks = Boolean(opts && opts.preserveBreaks);
    let txt = String(rawText || '')
      .replace(/-\s*\n\s*/g, '-')
      .replace(/\s+/g, ' ')
      .replace(/[|\\_~`]+/g, ' ')
      .trim();
    if (!txt || txt.length < 2) return null;
    const isBreakTxt = isBreakSubject(txt) || (
      /\b(lunch|lunch\s*break|short\s*break|long\s*break|tea\s*break|recess|tiffin)\b/i.test(txt) &&
      txt.replace(/\b(lunch|lunch\s*break|short\s*break|long\s*break|tea\s*break|recess|tiffin)\b/gi, '').trim().length < 3
    );
    if (isBreakTxt) {
      if (!preserveBreaks) return null;
      return {
        slotId: `ocr_${day}_${start.replace(':', '')}_lunch_${idx}`,
        day,
        start,
        end,
        subjectId: 'LUNCH',
        subjectName: 'Lunch Break',
        room: '',
        faculty: '',
        type: 'break'
      };
    }
    if (IGNORE_CELL_REGEX.test(txt)) return null;
    if (FOOTER_STOP_REGEX.test(txt)) return null;

    txt = txt
      .replace(/Technic\s+al/gi, 'Technical')
      .replace(/Proj\s+ect/gi, 'Project')
      .replace(/Activ\s+ity/gi, 'Activity');

    const rm = txt.match(ROOM_REGEX);
    let room = rm ? rm[0].replace(/\s+/g, ' ').trim() : '';

    const fm = txt.match(FACULTY_REGEX);
    const initMatch = txt.match(/\(([A-Z]{2,3})\)/);
    let faculty = fm ? fm[0].trim() : (initMatch ? initMatch[1] : '');

    const isOpt = OPTIONAL_REGEX.test(txt);
    const isLab = !isOpt && LAB_REGEX.test(txt); // duration alone is NOT lab
    const type = isOpt ? 'optional' : isLab ? 'lab' : 'theory';

    let cleaned = txt;
    if (rm) cleaned = cleaned.replace(rm[0], ' ');
    if (fm) cleaned = cleaned.replace(fm[0], ' ');
    if (initMatch) cleaned = cleaned.replace(initMatch[0], ' ');
    cleaned = cleaned
      .replace(/\(\s*[TP]\s*\)/gi, ' ')
      .replace(/[()[\],;:]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Greedy-delete guard: room/faculty extraction must never eat the whole
    // cell (Computer Lab / Class Test / NH OS / Prof. Sharma OS survive).
    if (!cleaned || cleaned.length < 2) {
      cleaned = txt.replace(/[()[\],;:]+/g, ' ').replace(/\s+/g, ' ').trim();
      room = '';
      faculty = '';
    }
    if (!cleaned || cleaned.length < 2 || IGNORE_CELL_REGEX.test(cleaned) || isBreakSubject(cleaned)) return null;

    return {
      slotId: `ocr_${day}_${start.replace(':', '')}_${idx}`,
      day,
      start,
      end,
      subjectId: cleaned, // canonicalizeSlots() folds/truncates at return points
      subjectName: cleaned.slice(0, 48),
      room,
      faculty,
      type
    };
  }

  function mergeConsecutiveSlots(slots, opts) {
    return canonicalizeSlots(slots, opts);
  }

  /* ---- Step 3: Cell-by-Cell Bordered Grid OCR (Supports BOTH Time×Day & Day×Time Layouts!) ---- */
  async function runBorderedGridOcr(worker, prep, grid, onProgress, opts) {
    const { canvas, gray, width: w, height: h } = prep;
    const { rowYs, colXs } = grid;
    const numRows = rowYs.length - 1;
    const numCols = colXs.length - 1;
    const rawLog = [];

    async function ocrBox(x0, y0, x1, y1, psm = '6') {
      if (cellInkRatio(gray, w, h, x0, y0, x1, y1) < 0.002) return '';
      const crop = cropCellToCanvas(canvas, x0, y0, x1, y1);
      await worker.setParameters({ tessedit_pageseg_mode: psm });
      const res = await worker.recognize(crop);
      return ((res && res.data && res.data.text) || '').replace(/\s+/g, ' ').trim();
    }

    // A. Scan up to 12 top rows for Day header row (standard layout: Days across columns)
    if (onProgress) onProgress('Detecting weekday headers…', 30);
    let headerRowIdx = -1;
    let dayCols = {};

    const maxHeaderScan = Math.min(12, numRows);
    for (let r = 0; r < maxHeaderScan; r++) {
      const rh = rowYs[r + 1] - rowYs[r];
      if (rh < 12 || rh > h * 0.16) continue;
      const hits = {};
      for (let c = 0; c < numCols; c++) {
        const txt = await ocrBox(colXs[c], rowYs[r], colXs[c + 1], rowYs[r + 1], '6');
        const d = normalizeDayToken(txt);
        if (d) hits[c] = d;
      }
      if (Object.keys(hits).length >= 3) {
        headerRowIdx = r;
        dayCols = hits;
        rawLog.push(`HEADER ROW ${r}: ${JSON.stringify(hits)}`);
        break;
      }
    }

    if (headerRowIdx >= 0) {
      // Fill single missing day column between detected day columns
      const colIndices = Object.keys(dayCols).map(Number).sort((a, b) => a - b);
      for (let i = 0; i < colIndices.length - 1; i++) {
        const c1 = colIndices[i], c2 = colIndices[i + 1];
        if (c2 - c1 === 2) {
          const d1 = DAY_LIST.indexOf(dayCols[c1]);
          const d2 = DAY_LIST.indexOf(dayCols[c2]);
          if (d2 - d1 === 2 && DAY_LIST[d1 + 1]) dayCols[c1 + 1] = DAY_LIST[d1 + 1];
        }
      }

      const firstDayCol = Math.min(...Object.keys(dayCols).map(Number));
      const dayColList = Object.keys(dayCols).map(Number).sort((a, b) => a - b);

      // Find which column before firstDayCol holds the times (handles Sr.No | Time | Mon...)
      let timeColIdx = firstDayCol > 0 ? firstDayCol - 1 : 0;
      if (firstDayCol > 1) {
        let bestCol = timeColIdx, bestHits = -1;
        for (let tc = 0; tc < firstDayCol; tc++) {
          let hits = 0;
          for (let r = headerRowIdx + 1; r < Math.min(numRows, headerRowIdx + 6); r++) {
            const tTxt = await ocrBox(colXs[tc], rowYs[r], colXs[tc + 1], rowYs[r + 1], '6');
            if (extractTimeRangeFromText(tTxt)) hits++;
          }
          if (hits > bestHits) { bestHits = hits; bestCol = tc; }
        }
        timeColIdx = bestCol;
      }

      if (onProgress) onProgress('Reading time slots…', 40);
      const timeRows = [];
      let emptyRun = 0;
      for (let r = headerRowIdx + 1; r < numRows; r++) {
        const rh = rowYs[r + 1] - rowYs[r];
        if (rh < 12) continue;

        let internalVBorders = 0;
        for (let k = 1; k < dayColList.length; k++) {
          if (hasVerticalBorder(gray, w, h, colXs[dayColList[k]], rowYs[r], rowYs[r + 1])) {
            internalVBorders++;
          }
        }

        const tTxt = await ocrBox(colXs[timeColIdx], rowYs[r], colXs[timeColIdx + 1], rowYs[r + 1], '6');
        if (FOOTER_STOP_REGEX.test(tTxt)) break;

        const tr = extractTimeRangeFromText(tTxt);
        const isSpanningBreak = internalVBorders === 0 && dayColList.length >= 3;

        if (!tr) {
          emptyRun++;
          if (timeRows.length >= 3 && emptyRun >= 2) break;
          continue;
        }
        emptyRun = 0;
        timeRows.push({ r, start: tr.start, end: tr.end, isBreak: isSpanningBreak });
        rawLog.push(`ROW ${r}: ${tr.start}-${tr.end}${isSpanningBreak ? ' [BREAK]' : ''} (${tTxt})`);
      }

      if (timeRows.length >= 2) {
        const tasks = [];
        const breakSlots = [];
        for (const c of dayColList) {
          const day = dayCols[c];
          const visited = new Set();
          for (let ti = 0; ti < timeRows.length; ti++) {
            const rowObj = timeRows[ti];
            if (rowObj.isBreak) {
              if (opts && opts.preserveBreaks) {
                breakSlots.push({
                  slotId: `ocr_${day}_${rowObj.start.replace(':', '')}_lunch_${ti}`,
                  day,
                  start: rowObj.start,
                  end: rowObj.end,
                  subjectId: 'LUNCH',
                  subjectName: 'Lunch Break',
                  room: '',
                  faculty: '',
                  type: 'break'
                });
              }
              continue;
            }
            if (visited.has(ti)) continue;

            let endTi = ti;
            while (endTi + 1 < timeRows.length) {
              const nextObj = timeRows[endTi + 1];
              if (nextObj.isBreak || nextObj.r !== timeRows[endTi].r + 1) break;
              if (hasHorizontalBorder(gray, w, h, rowYs[nextObj.r], colXs[c], colXs[c + 1])) break;
              endTi++;
              visited.add(endTi);
            }

            const y0 = rowYs[rowObj.r];
            const y1 = rowYs[timeRows[endTi].r + 1];
            const x0 = colXs[c];
            const x1 = colXs[c + 1];

            if (cellInkRatio(gray, w, h, x0, y0, x1, y1) >= 0.0025) {
              tasks.push({ day, start: rowObj.start, end: timeRows[endTi].end, x0, y0, x1, y1 });
            }
          }
        }

        const slots = [];
        for (let i = 0; i < tasks.length; i++) {
          const t = tasks[i];
          if (onProgress) {
            const pct = 46 + Math.round(((i + 1) / Math.max(1, tasks.length)) * 50);
            onProgress(`Reading cell ${i + 1}/${tasks.length} (${t.day} ${t.start})…`, pct);
          }
          const txt = await ocrBox(t.x0, t.y0, t.x1, t.y1, '6');
          rawLog.push(`${t.day} ${t.start}-${t.end}: ${txt}`);
          const slot = cleanCellIntoSlot(txt, t.day, t.start, t.end, i, opts);
          if (slot) slots.push(slot);
        }
        if (breakSlots.length) slots.push(...breakSlots);

        if (slots.filter((x) => x.type !== 'break').length >= 3) {
          return { parsedSlots: mergeConsecutiveSlots(slots, opts), rawText: rawLog.join('\n'), method: 'grid' };
        }
      }
    }

    // B. Transposed layout: Days down the leftmost columns, Times across a top row!
    if (onProgress) onProgress('Checking Day×Time horizontal layout…', 38);
    let dayColIdx = -1;
    let dayRows = {};
    for (let c = 0; c < Math.min(3, numCols); c++) {
      const hits = {};
      for (let r = 0; r < numRows; r++) {
        const rh = rowYs[r + 1] - rowYs[r];
        if (rh < 12) continue;
        const txt = await ocrBox(colXs[c], rowYs[r], colXs[c + 1], rowYs[r + 1], '6');
        const d = normalizeDayToken(txt);
        if (d) hits[r] = d;
      }
      if (Object.keys(hits).length >= 3) {
        dayColIdx = c;
        dayRows = hits;
        rawLog.push(`DAY COL ${c}: ${JSON.stringify(hits)}`);
        break;
      }
    }

    if (dayColIdx >= 0) {
      const firstDayRow = Math.min(...Object.keys(dayRows).map(Number));
      // Search up to 3 rows above firstDayRow for the Time header row (handles "Lecture 1/2/3" sub-header!)
      let bestTimeRow = -1;
      let timeCols = [];
      for (let trIdx = Math.max(0, firstDayRow - 3); trIdx < firstDayRow; trIdx++) {
        const found = [];
        for (let c = dayColIdx + 1; c < numCols; c++) {
          const tTxt = await ocrBox(colXs[c], rowYs[trIdx], colXs[c + 1], rowYs[trIdx + 1], '6');
          const tr = extractTimeRangeFromText(tTxt);
          if (tr) found.push({ c, start: tr.start, end: tr.end });
        }
        if (found.length > timeCols.length) {
          timeCols = found;
          bestTimeRow = trIdx;
        }
      }

      if (timeCols.length >= 2) {
        rawLog.push(`TIME ROW ${bestTimeRow}: ${timeCols.map((x) => `${x.start}-${x.end}`).join(', ')}`);
        const dayRowList = Object.keys(dayRows).map(Number).sort((a, b) => a - b);
        const tasks = [];
        for (const r of dayRowList) {
          const day = dayRows[r];
          const visited = new Set();
          for (let ci = 0; ci < timeCols.length; ci++) {
            if (visited.has(ci)) continue;
            let endCi = ci;
            while (endCi + 1 < timeCols.length) {
              const nextC = timeCols[endCi + 1];
              if (nextC.c !== timeCols[endCi].c + 1) break;
              if (hasVerticalBorder(gray, w, h, colXs[nextC.c], rowYs[r], rowYs[r + 1])) break;
              endCi++;
              visited.add(endCi);
            }
            const x0 = colXs[timeCols[ci].c];
            const x1 = colXs[timeCols[endCi].c + 1];
            const y0 = rowYs[r];
            const y1 = rowYs[r + 1];
            if (cellInkRatio(gray, w, h, x0, y0, x1, y1) >= 0.0025) {
              tasks.push({ day, start: timeCols[ci].start, end: timeCols[endCi].end, x0, y0, x1, y1 });
            }
          }
        }

        const slots = [];
        for (let i = 0; i < tasks.length; i++) {
          const t = tasks[i];
          if (onProgress) {
            const pct = 46 + Math.round(((i + 1) / Math.max(1, tasks.length)) * 50);
            onProgress(`Reading cell ${i + 1}/${tasks.length} (${t.day} ${t.start})…`, pct);
          }
          const txt = await ocrBox(t.x0, t.y0, t.x1, t.y1, '6');
          rawLog.push(`${t.day} ${t.start}-${t.end}: ${txt}`);
          const slot = cleanCellIntoSlot(txt, t.day, t.start, t.end, i, opts);
          if (slot) slots.push(slot);
        }

        if (slots.filter((x) => x.type !== 'break').length >= 3) {
          return { parsedSlots: mergeConsecutiveSlots(slots, opts), rawText: rawLog.join('\n'), method: 'grid' };
        }
      }
    }

    return null;
  }

  /* ---- Fallback: Full-Page 2D Bounding-Box + Line Parser (Borderless / Colored / Photo Timetables) ---- */
  function clusterByAxis(tokens, axis, tol) {
    const sorted = [...tokens].sort((a, b) => a[axis] - b[axis]);
    const clusters = [];
    for (const t of sorted) {
      const last = clusters[clusters.length - 1];
      if (last && Math.abs(t[axis] - last.pos) <= tol) {
        last.items.push(t);
        last.pos = last.items.reduce((s, x) => s + x[axis], 0) / last.items.length;
      } else {
        clusters.push({ pos: t[axis], items: [t] });
      }
    }
    return clusters;
  }

  function buildIntervals(centers, minEdge, maxEdge) {
    const sorted = [...centers].sort((a, b) => a.pos - b.pos);
    return sorted.map((c, i) => {
      const prevGap = i > 0 ? c.pos - sorted[i - 1].pos : (sorted[1] ? sorted[1].pos - c.pos : 120);
      const nextGap = i < sorted.length - 1 ? sorted[i + 1].pos - c.pos : prevGap;
      const lo = i === 0 ? Math.max(minEdge, c.pos - nextGap * 0.55) : (sorted[i - 1].pos + c.pos) / 2;
      const hi = i === sorted.length - 1 ? Math.min(maxEdge, c.pos + prevGap * 0.55) : (c.pos + sorted[i + 1].pos) / 2;
      return Object.assign({}, c, { lo, hi });
    });
  }

  function findBucket(val, intervals) {
    for (const iv of intervals) {
      if (val >= iv.lo && val <= iv.hi) return iv;
    }
    return null;
  }

  function extractWordsFromTesseract(data) {
    if (Array.isArray(data.words) && data.words.length > 0) return data.words;
    const out = [];
    if (Array.isArray(data.lines)) {
      for (const l of data.lines) {
        if (Array.isArray(l.words)) out.push(...l.words);
      }
    }
    if (!out.length && Array.isArray(data.blocks)) {
      for (const b of data.blocks) {
        for (const p of (b.paragraphs || [])) {
          for (const l of (p.lines || [])) {
            if (Array.isArray(l.words)) out.push(...l.words);
          }
        }
      }
    }
    return out;
  }

  function parseOcrWordsToSlots(rawWords, imgW, imgH, opts) {
    const words = (rawWords || [])
      .filter((w) => w && w.bbox && w.text && w.text.trim().length > 0 && (w.confidence === undefined || w.confidence >= 15))
      .map((w) => ({
        text: w.text.trim(),
        x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1,
        cx: (w.bbox.x0 + w.bbox.x1) / 2, cy: (w.bbox.y0 + w.bbox.y1) / 2
      }));
    if (words.length < 6) return [];

    let tableBottomY = imgH;
    for (const lc of clusterByAxis(words, 'cy', Math.max(12, imgH * 0.012))) {
      const lineStr = lc.items.sort((a, b) => a.x0 - b.x0).map((x) => x.text).join(' ');
      if (FOOTER_STOP_REGEX.test(lineStr)) {
        const minY = Math.min(...lc.items.map((x) => x.y0));
        if (minY > imgH * 0.45 && minY < tableBottomY) tableBottomY = minY - 6;
      }
    }
    const activeWords = words.filter((w) => w.cy <= tableBottomY);

    const dayHits = [];
    for (const w of activeWords) {
      const d = normalizeDayToken(w.text);
      if (d) dayHits.push(Object.assign({}, w, { day: d }));
    }
    if (dayHits.length < 2) return [];

    const xSpread = Math.max(...dayHits.map((d) => d.cx)) - Math.min(...dayHits.map((d) => d.cx));
    const ySpread = Math.max(...dayHits.map((d) => d.cy)) - Math.min(...dayHits.map((d) => d.cy));
    const daysAreRows = ySpread > xSpread;

    const clusters = daysAreRows
      ? clusterByAxis(dayHits, 'cx', imgW * 0.10).sort((a, b) => a.pos - b.pos)
      : clusterByAxis(dayHits, 'cy', imgH * 0.07).sort((a, b) => a.pos - b.pos);
    const headerDays = (clusters.find((c) => new Set(c.items.map((x) => x.day)).size >= 2) || clusters[0]).items;

    const seenDay = new Set();
    const uniqueDays = [];
    for (const hd of headerDays.sort((a, b) => (daysAreRows ? a.cy - b.cy : a.cx - b.cx))) {
      if (!seenDay.has(hd.day)) {
        seenDay.add(hd.day);
        uniqueDays.push({ day: hd.day, pos: daysAreRows ? hd.cy : hd.cx });
      }
    }
    if (uniqueDays.length < 2) return [];

    // Match HH:MM, 0930-1030, or 9-10 style time tokens
    const timeLikeWords = activeWords.filter((w) => /(\d{1,2}[:.;,]\d{2}|\d{1,2}\s*[-–]\s*\d{1,2}|[012]\d[03]0)/.test(w.text));
    if (timeLikeWords.length < 2) return [];

    const timeBand = daysAreRows
      ? clusterByAxis(timeLikeWords, 'cy', imgH * 0.07).sort((a, b) => b.items.length - a.items.length)[0]
      : clusterByAxis(timeLikeWords, 'cx', imgW * 0.16).sort((a, b) => b.items.length - a.items.length)[0];
    if (!timeBand) return [];

    const tMin = daysAreRows ? Math.min(...timeBand.items.map((w) => w.y0)) - imgH * 0.025 : Math.min(...timeBand.items.map((w) => w.x0)) - imgW * 0.035;
    const tMax = daysAreRows ? Math.max(...timeBand.items.map((w) => w.y1)) + imgH * 0.025 : Math.max(...timeBand.items.map((w) => w.x1)) + imgW * 0.035;
    const bandWords = activeWords.filter((w) => (daysAreRows ? w.cy >= tMin && w.cy <= tMax : w.cx >= tMin && w.cx <= tMax));
    const timeGroups = daysAreRows ? clusterByAxis(bandWords, 'cx', imgW * 0.07) : clusterByAxis(bandWords, 'cy', Math.max(16, imgH * 0.03));

    const uniqueTimes = [];
    for (const grp of timeGroups) {
      const joined = grp.items.sort((a, b) => (Math.abs(a.cy - b.cy) < 12 ? a.x0 - b.x0 : a.y0 - b.y0)).map((w) => w.text).join(' ');
      const tr = extractTimeRangeFromText(joined);
      if (tr) uniqueTimes.push({ start: tr.start, end: tr.end, pos: grp.pos });
    }
    if (uniqueTimes.length < 2) return [];

    const dayHeaderEdge = daysAreRows ? Math.max(...headerDays.map((d) => d.x1)) : Math.max(...headerDays.map((d) => d.y1));
    const timeHeaderEdge = daysAreRows ? Math.max(...timeBand.items.map((x) => x.y1)) : Math.max(...timeBand.items.map((x) => x.x1));
    const dayIntervals = buildIntervals(uniqueDays, timeHeaderEdge, daysAreRows ? tableBottomY : imgW);
    const timeIntervals = buildIntervals(uniqueTimes, dayHeaderEdge, daysAreRows ? imgW : tableBottomY);

    const buckets = new Map();
    const headerSet = new Set([...headerDays, ...bandWords]);
    for (const w of activeWords) {
      if (headerSet.has(w)) continue;
      if (daysAreRows && (w.cx < dayHeaderEdge - 4 || w.cy < timeHeaderEdge - 4)) continue;
      if (!daysAreRows && (w.cy < dayHeaderEdge - 4 || w.cx < timeHeaderEdge - 4)) continue;
      const dB = findBucket(daysAreRows ? w.cy : w.cx, dayIntervals);
      const tB = findBucket(daysAreRows ? w.cx : w.cy, timeIntervals);
      if (!dB || !tB) continue;
      const key = `${dB.day}__${tB.start}__${tB.end}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(w);
    }

    const slots = [];
    let idx = 0;
    for (const [key, bWords] of buckets.entries()) {
      const [day, start, end] = key.split('__');
      bWords.sort((a, b) => (Math.abs(a.cy - b.cy) < 14 ? a.x0 - b.x0 : a.y0 - b.y0));
      const slot = cleanCellIntoSlot(bWords.map((w) => w.text).join(' '), day, start, end, idx++, opts);
      if (slot) slots.push(slot);
    }
    return canonicalizeSlots(slots, opts);
  }

  function parseOcrTextToSlots(rawText, opts) {
    const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length >= 3);
    const dayRegex = /\b(Mon|Tue|Wed|Thu|Fri|Sat)(?:day|sday|nesday|rsday|urday)?\b/i;
    let currentDay = 'Mon';
    const slots = [];
    for (const line of lines) {
      if (FOOTER_STOP_REGEX.test(line)) break;
      const dm = line.match(dayRegex);
      if (dm) {
        const d = normalizeDayToken(dm[0]);
        if (d) currentDay = d;
      }
      const tr = extractTimeRangeFromText(line);
      if (tr) {
        const stripped = line
          .replace(dayRegex, '')
          .replace(/(\d{1,2}\s*[:.;,]\s*\d{2}(?:\s*[ap]m)?)\s*(?:[-–—~]|to)+\s*(\d{1,2}\s*[:.;,]\s*\d{2}(?:\s*[ap]m)?)/i, '')
          .replace(/\b\d{1,2}[:.;,]\d{2}(?:\s*[ap]m)?\b/gi, '')
          .trim();
        const slot = cleanCellIntoSlot(stripped, currentDay, tr.start, tr.end, slots.length, opts);
        if (slot) slots.push(slot);
      }
    }
    return canonicalizeSlots(slots, opts);
  }

  /* ---- v3.9.0: Shortlist-Guided Offline Fuzzy Matcher & Timing/Lunch Guide ---- */
  function levenshtein(a, b) {
    const s = String(a || '');
    const t = String(b || '');
    const m = s.length, n = t.length;
    if (!m) return n;
    if (!n) return m;
    const dp = new Array(n + 1);
    for (let j = 0; j <= n; j++) dp[j] = j;
    for (let i = 1; i <= m; i++) {
      let prev = dp[0];
      dp[0] = i;
      for (let j = 1; j <= n; j++) {
        const tmp = dp[j];
        dp[j] = s[i - 1] === t[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
        prev = tmp;
      }
    }
    return dp[n];
  }

  function normalizeFuzzyKey(s) {
    return String(s || '')
      .toUpperCase()
      .replace(/0/g, 'O')
      .replace(/5/g, 'S')
      .replace(/[1L]/g, 'I')
      .replace(/8/g, 'B')
      .replace(/M/g, 'N')
      .replace(/V/g, 'U')
      .replace(/[^A-Z0-9]/g, '');
  }

  function matchShortlistedSubject(rawText, shortlist) {
    const list = Array.isArray(shortlist) ? shortlist : [];
    const rawStr = String(rawText || '').trim();
    if (!rawStr || !list.length) return { matched: false, entry: null, score: 0 };
    const rawUpper = rawStr.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
    const rawKey = normalizeFuzzyKey(rawStr);
    const rawTokens = rawUpper.split(/\s+/).filter(Boolean);
    let best = { matched: false, entry: null, score: 0 };

    for (const item of list) {
      const entry = typeof item === 'string'
        ? { name: item.trim(), type: 'theory', optional: false }
        : { name: String(item && item.name || '').trim(), type: (item && item.type === 'lab') ? 'lab' : 'theory', optional: Boolean(item && item.optional) };
      if (!entry.name) continue;
      const eUpper = entry.name.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();
      const eKey = normalizeFuzzyKey(entry.name);
      if (!eKey) continue;

      let score = 0;
      if (rawUpper === eUpper) {
        score = 1.0;
      } else if (rawKey === eKey) {
        score = 0.96;
      } else if (eKey.length >= 2 && (rawKey.includes(eKey) || eKey.includes(rawKey))) {
        const ratio = Math.min(rawKey.length, eKey.length) / Math.max(rawKey.length, eKey.length);
        score = 0.80 + ratio * 0.14;
      } else {
        const maxLen = Math.max(rawKey.length, eKey.length);
        const fullSim = maxLen ? 1 - (levenshtein(rawKey, eKey) / maxLen) : 0;
        let tokBest = 0;
        for (const tok of rawTokens) {
          const tk = normalizeFuzzyKey(tok);
          if (tk.length < 2) continue;
          const ml = Math.max(tk.length, eKey.length);
          const sim = 1 - (levenshtein(tk, eKey) / ml);
          if (sim > tokBest) tokBest = sim;
        }
        score = Math.max(fullSim, tokBest * 0.95);
      }

      if (score > best.score) {
        best = { matched: score >= 0.62, entry, score };
      }
    }
    return best.matched ? best : { matched: false, entry: null, score: best.score };
  }

  function applyGuideToSlots(slots, guideOpts) {
    const opts = guideOpts || {};
    const shortlist = Array.isArray(opts.shortlist) ? opts.shortlist.filter((x) => x && (typeof x === 'string' ? x.trim() : String(x.name || '').trim())) : [];
    const cStart = opts.collegeStart && /^([01]?\d|2[0-3]):[0-5]\d$/.test(opts.collegeStart) ? toMinsSafe(opts.collegeStart) : null;
    const cEnd = opts.collegeEnd && /^([01]?\d|2[0-3]):[0-5]\d$/.test(opts.collegeEnd) ? toMinsSafe(opts.collegeEnd) : null;
    const hasWindow = cStart !== null && cEnd !== null && cEnd > cStart;

    const out = [];
    for (const raw of (Array.isArray(slots) ? slots : [])) {
      if (!raw || !raw.day || !raw.start || !raw.end) continue;
      const isBrk = raw.type === 'break' || isBreakSubject(raw.subjectId) || isBreakSubject(raw.subjectName);
      if (isBrk) {
        out.push(Object.assign({}, raw, { subjectId: 'LUNCH', subjectName: 'Lunch Break', type: 'break' }));
        continue;
      }
      if (hasWindow) {
        const sM = toMinsSafe(raw.start);
        const eM = toMinsSafe(raw.end);
        if (eM < cStart - 30 || sM > cEnd + 30) continue;
      }
      const sl = Object.assign({}, raw);
      if (shortlist.length) {
        const m1 = matchShortlistedSubject(sl.subjectId, shortlist);
        const m2 = matchShortlistedSubject(`${sl.subjectId || ''} ${sl.subjectName || ''}`, shortlist);
        const best = m1.score >= m2.score ? m1 : m2;
        if (best.matched && best.entry) {
          sl.subjectId = best.entry.name;
          sl.subjectName = best.entry.name;
          if (best.entry.optional) {
            sl.type = 'optional';
            sl._origType = best.entry.type === 'lab' ? 'lab' : 'theory';
          } else if (best.entry.type === 'lab') {
            sl.type = 'lab';
            if (sl._origType === 'optional') delete sl._origType;
          } else if (sl.type !== 'lab') {
            sl.type = 'theory';
          }
        }
      }
      out.push(sl);
    }

    const lStart = opts.lunchStart && /^([01]?\d|2[0-3]):[0-5]\d$/.test(opts.lunchStart) ? opts.lunchStart : '';
    const lEnd = opts.lunchEnd && /^([01]?\d|2[0-3]):[0-5]\d$/.test(opts.lunchEnd) ? opts.lunchEnd : '';
    if (lStart && lEnd && toMinsSafe(lEnd) > toMinsSafe(lStart)) {
      const lsM = toMinsSafe(lStart);
      const leM = toMinsSafe(lEnd);
      const activeDays = Array.from(new Set(out.map((s) => s.day)));
      for (const day of activeDays) {
        const hasLunch = out.some((s) => s.day === day && s.type === 'break' && toMinsSafe(s.start) < leM && toMinsSafe(s.end) > lsM);
        if (!hasLunch) {
          out.push({
            slotId: `lunch_${day}_${lStart.replace(':', '')}`,
            day,
            start: lStart,
            end: lEnd,
            subjectId: 'LUNCH',
            subjectName: 'Lunch Break',
            room: '',
            faculty: '',
            type: 'break'
          });
        }
      }
    }

    const dayOrder = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
    out.sort((a, b) => {
      const d = (dayOrder[a.day] ?? 9) - (dayOrder[b.day] ?? 9);
      return d !== 0 ? d : toMinsSafe(a.start) - toMinsSafe(b.start);
    });
    return out;
  }

  /* ---- Main Public Entrypoint: Multi-Pass Universal Timetable OCR ---- */
  async function scanTimetablePhoto(file, onProgress, guideOpts) {
    const opts = Object.assign({ preserveBreaks: true }, guideOpts || {});
    const hasGuide = Boolean((opts.shortlist && opts.shortlist.length) || opts.collegeStart || opts.lunchStart);
    const finalize = (resObj) => {
      let slots = canonicalizeSlots(resObj.parsedSlots, opts);
      if (hasGuide) slots = applyGuideToSlots(slots, opts);
      return Object.assign({}, resObj, { parsedSlots: slots });
    };

    if (onProgress) onProgress('Enhancing table, colors & borders…', 10);
    const prep = await preprocessTimetableImage(file);

    if (onProgress) onProgress('Detecting table rows & columns…', 18);
    const grid = detectTableGrid(prep.gray, prep.width, prep.height);

    if (onProgress) onProgress('Loading offline OCR engine…', 24);
    const Tesseract = await ensureTesseract();

    const workerOpts = await tesseractWorkerOpts();

    if (typeof Tesseract.createWorker === 'function') {
      const worker = await Tesseract.createWorker('eng', 1, workerOpts);
      try {
        let best = { rawText: '', parsedSlots: [], method: 'fallback' };

        // Pass 1: Bordered Cell-by-Cell Grid OCR (Time×Day & Day×Time)
        if (grid) {
          const gridResult = await runBorderedGridOcr(worker, prep, grid, onProgress, opts);
          if (gridResult && gridResult.parsedSlots.filter((x) => x.type !== 'break').length >= 4) {
            return finalize(gridResult);
          }
          if (gridResult && gridResult.parsedSlots.length > best.parsedSlots.length) {
            best = gridResult;
          }
        }

        // Pass 2: Full-page 2D Bounding-Box Sparse Text OCR on preprocessed canvas
        if (onProgress) onProgress('Running 2D layout scan (pass 2)…', 58);
        await worker.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' });
        const res1 = await worker.recognize(prep.canvas, {}, { text: true, blocks: true });
        const data1 = (res1 && res1.data) || {};
        const words1 = extractWordsFromTesseract(data1);
        const slots1 = parseOcrWordsToSlots(words1, prep.width, prep.height, opts);
        if (slots1.length > best.parsedSlots.length) {
          best = { rawText: data1.text || '', parsedSlots: slots1, method: 'grid' };
        }

        // Pass 3: Soft Grayscale Full-Page Block OCR (catches faint/unusual colored timetables!)
        if (best.parsedSlots.filter((x) => x.type !== 'break').length < 4) {
          if (onProgress) onProgress('Trying soft-contrast deep scan (pass 3)…', 78);
          await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
          const res2 = await worker.recognize(prep.softCanvas, {}, { text: true, blocks: true });
          const data2 = (res2 && res2.data) || {};
          const words2 = extractWordsFromTesseract(data2);
          const slots2 = parseOcrWordsToSlots(words2, prep.width, prep.height, opts);
          if (slots2.length > best.parsedSlots.length) {
            best = { rawText: data2.text || '', parsedSlots: slots2, method: 'grid' };
          }
          // Line-by-line fallback across both passes
          const lineSlots = parseOcrTextToSlots((data1.text || '') + '\n' + (data2.text || ''), opts);
          if (lineSlots.length > best.parsedSlots.length) {
            best = { rawText: data2.text || data1.text || '', parsedSlots: lineSlots, method: 'fallback' };
          }
          if (!best.rawText) best.rawText = data2.text || data1.text || '';
        }

        return finalize(best);
      } finally {
        await worker.terminate();
      }
    }

    const res = await Tesseract.recognize(prep.canvas, 'eng', workerOpts);
    const data = (res && res.data) || {};
    const rawText = data.text || '';
    const parsedSlots = parseOcrTextToSlots(rawText, opts);
    return finalize({ rawText, parsedSlots, method: 'fallback' });
  }

  /* ---- Camera QR Scanner (Native BarcodeDetector + Offline jsQR Dual-Path) ---- */
  async function createQrDetector() {
    if (!('BarcodeDetector' in window)) return null;
    try {
      if (typeof window.BarcodeDetector.getSupportedFormats === 'function') {
        const fmts = await window.BarcodeDetector.getSupportedFormats();
        if (!fmts || !fmts.includes('qr_code')) return null;
      }
      return new window.BarcodeDetector({ formats: ['qr_code'] });
    } catch (_) {
      return null;
    }
  }

  function decodeCanvasWithJsQR(jsQR, canvas, ctx) {
    if (!jsQR || !canvas.width || !canvas.height) return null;
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
    return code && code.data ? code.data : null;
  }

  async function scanQrImageFile(file) {
    assertImageFile(file, { requireImageType: true });
    const [detector, jsQR] = await Promise.all([createQrDetector(), ensureJsQR()]);
    if (!detector && !jsQR) {
      throw new Error('QR reader not loaded. Reload the page and retry.');
    }
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = async () => {
        URL.revokeObjectURL(url);
        try {
          if (detector) {
            try {
              const codes = await detector.detect(img);
              if (codes && codes.length > 0 && codes[0].rawValue) {
                resolve(codes[0].rawValue);
                return;
              }
            } catch (_) {}
          }

          if (jsQR) {
            const natW = img.naturalWidth || img.width;
            const natH = img.naturalHeight || img.height;
            const targets = [Math.min(natW, 1400), 900, 600, 420].filter((w, i, arr) => w > 0 && arr.indexOf(w) === i);
            const c = document.createElement('canvas');
            const ctx = c.getContext('2d', { willReadFrequently: true });
            for (const tw of targets) {
              const scale = tw / Math.max(1, natW);
              const dw = Math.max(1, Math.round(natW * scale));
              const dh = Math.max(1, Math.round(natH * scale));
              const pad = Math.round(Math.min(dw, dh) * 0.06);
              c.width = dw + pad * 2;
              c.height = dh + pad * 2;
              ctx.fillStyle = '#FFFFFF';
              ctx.fillRect(0, 0, c.width, c.height);
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(img, pad, pad, dw, dh);
              const decoded = decodeCanvasWithJsQR(jsQR, c, ctx);
              if (decoded) {
                resolve(decoded);
                return;
              }
            }
          }

          reject(new Error('No QR found in image. Try a clearer, cropped screenshot.'));
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Could not open image. Try another file.'));
      };
      img.src = url;
    });
  }

  function cameraError(err) {
    const name = (err && err.name) || '';
    let msg;
    if (typeof window !== 'undefined' && window.isSecureContext === false) {
      msg = 'Camera requires HTTPS or localhost. Use "Upload QR Image" below.';
    } else if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
      msg = 'Camera permission denied. Allow camera access or upload a QR image.';
    } else if (name === 'NotFoundError' || name === 'OverconstrainedError' || name === 'DevicesNotFoundError') {
      msg = 'No camera found on this device. Upload a QR image.';
    } else if (name === 'NotReadableError' || name === 'AbortError' || name === 'TrackStartError') {
      msg = 'Camera is busy in another app. Close it or upload a QR image.';
    } else if (err && /camera unavailable|getUserMedia|mediaDevices/i.test(err.message || '')) {
      msg = 'Camera unavailable here. Use "Upload QR Image" below.';
    } else {
      msg = (err && err.message) || 'Could not start camera. Upload a QR image.';
    }
    const out = new Error(msg);
    out.name = name || 'CameraError';
    out.cause = err;
    return out;
  }

  // Contract (unchanged for app.js): startQrCamera(videoEl, onDecoded, onError)
  // stops the camera, then calls onDecoded(text); start failures go to onError.
  // Optional 4th arg onInvalid(err, text): if given, onDecoded is awaited and
  // a throw / `return false` reports via onInvalid and RESUMES scanning
  // (same code ignored for 2.5s) instead of permanently killing the scanner.
  async function startQrCamera(videoEl, onDecoded, onError, onInvalid) {
    stopQrCamera();
    const gen = ++cameraGen;
    const stale = () => gen !== cameraGen;
    try {
      if (typeof window !== 'undefined' && window.isSecureContext === false) {
        throw cameraError(Object.assign(new Error('insecure context'), { name: 'SecurityError' }));
      }
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw cameraError(new Error('Camera unavailable here'));
      }
      videoEl.muted = true;
      videoEl.autoplay = true;
      videoEl.playsInline = true;
      videoEl.setAttribute('muted', '');
      videoEl.setAttribute('autoplay', '');
      videoEl.setAttribute('playsinline', '');

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false
      });
      if (stale()) { stream.getTracks().forEach((t) => t.stop()); return; } // closed while pending
      activeStream = stream;
      activeVideoEl = videoEl;
      videoEl.srcObject = stream;
      await videoEl.play();
      if (stale()) { stopQrCamera(); return; }

      // Native BarcodeDetector when it works; jsQR only as fallback.
      const detector = await createQrDetector();
      const jsQR = detector ? null : await ensureJsQR();
      if (stale()) { stopQrCamera(); return; }
      if (!detector && !jsQR) {
        throw new Error('QR reader not loaded. Upload a QR image or reload.');
      }

      if (typeof document !== 'undefined' && document.addEventListener) {
        cameraVisHandler = () => { if (document.hidden) stopQrCamera(); };
        document.addEventListener('visibilitychange', cameraVisHandler);
      }

      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      let frameBusy = false;
      let lastDetectAt = 0;
      let ignoreValue = null;
      let ignoreUntil = 0;

      const handleValue = async (val) => {
        if (!val || stale()) return false;
        if (val === ignoreValue && Date.now() < ignoreUntil) return false;
        if (typeof onInvalid !== 'function') {
          stopQrCamera();
          onDecoded(val);
          return true;
        }
        try {
          const r = await onDecoded(val);
          if (r === false) throw new Error('Invalid QR');
          if (!stale()) stopQrCamera();
          return true;
        } catch (err) {
          ignoreValue = val;
          ignoreUntil = Date.now() + 2500;
          try { onInvalid(err, val); } catch (_) {}
          return false; // keep scanning
        }
      };

      const tick = async () => {
        if (stale() || !activeStream) return;
        const now = Date.now();
        // Throttle detection to ~10fps (battery + CPU).
        if (!frameBusy && now - lastDetectAt >= 100 &&
            videoEl.readyState >= videoEl.HAVE_CURRENT_DATA && videoEl.videoWidth > 0) {
          frameBusy = true;
          lastDetectAt = now;
          try {
            let val = null;
            if (detector) {
              try {
                const codes = await detector.detect(videoEl);
                if (codes && codes.length > 0 && codes[0].rawValue) val = codes[0].rawValue;
              } catch (_) {}
            } else if (jsQR) {
              const maxW = 720;
              const vw = videoEl.videoWidth;
              const vh = videoEl.videoHeight;
              const scale = vw > maxW ? (maxW / vw) : 1;
              canvas.width = Math.round(vw * scale);
              canvas.height = Math.round(vh * scale);
              ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
              val = decodeCanvasWithJsQR(jsQR, canvas, ctx);
            }
            if (val && await handleValue(val)) { frameBusy = false; return; }
          } catch (_) {}
          frameBusy = false;
        }
        if (!stale() && activeStream) scanRafId = requestAnimationFrame(tick);
      };
      scanRafId = requestAnimationFrame(tick);
    } catch (err) {
      if (stale()) return; // user already closed; stay silent
      stopQrCamera();
      if (onError) onError(cameraError(err));
    }
  }

  function stopQrCamera() {
    cameraGen++; // invalidate any pending getUserMedia / tick
    if (scanRafId) {
      cancelAnimationFrame(scanRafId);
      scanRafId = null;
    }
    if (cameraVisHandler && typeof document !== 'undefined' && document.removeEventListener) {
      document.removeEventListener('visibilitychange', cameraVisHandler);
      cameraVisHandler = null;
    }
    if (activeStream) {
      activeStream.getTracks().forEach((t) => t.stop());
      activeStream = null;
    }
    if (activeVideoEl) {
      try { activeVideoEl.srcObject = null; } catch (_) {}
      activeVideoEl = null;
    }
  }

  /* ---- Exam Timetable Screenshot OCR Date Extractor ---- */
  // rangeCap: max days a textual range expands to (31 public, 60 holidays).
  function extractDatesInternal(rawText, rangeCap) {
    const cap = rangeCap || 31;
    // OCR confusables in date contexts: l2 Jan -> 12 Jan, 12-O1-2027 -> 12-01-2027
    const text = String(rawText || '')
      .replace(/(?<![A-Za-z])[lI|](?=\d)/g, '1')
      .replace(/(?<=\d)[lI|](?=[\s\/\-.])/g, '1')
      .replace(/(?<=[\s\/\-.]|^)[Oo](?=\d)/g, '0')
      .replace(/(?<=\d)[Oo](?=[\s\/\-.])/g, '0');
    const found = new Set();
    const months = {
      jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
      may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
      sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
    };
    const MON = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
    const now = new Date();
    const todayUTC = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());

    const valid = (y, m, d) => {
      if (y < 100) y += 2000;
      if (y < 2020 || y > 2035 || m < 1 || m > 12 || d < 1 || d > 31) return null;
      const dt = new Date(Date.UTC(y, m - 1, d));
      return (dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d)
        ? { y, m, d, utc: dt.getTime() } : null;
    };
    const fmt = (v) => `${v.y}-${String(v.m).padStart(2, '0')}-${String(v.d).padStart(2, '0')}`;
    // No explicit year: current year, rolled forward if >60 days in the past.
    const resolveYear = (y, m, d) => {
      if (y) return valid(Number(y), m, d);
      let v = valid(now.getFullYear(), m, d);
      if (v && todayUTC - v.utc > 60 * 86400000) v = valid(now.getFullYear() + 1, m, d);
      return v;
    };
    const add = (y, m, d) => { const v = resolveYear(y, m, d); if (v) found.add(fmt(v)); return v; };
    const addRange = (a, b) => {
      if (!a || !b) return;
      let [lo, hi] = a.utc <= b.utc ? [a, b] : [b, a];
      const days = Math.round((hi.utc - lo.utc) / 86400000) + 1;
      const n = Math.min(days, cap);
      for (let i = 0; i < n; i++) {
        const dt = new Date(lo.utc + i * 86400000);
        found.add(fmt({ y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() }));
      }
    };

    const consumed = []; // spans already handled as ranges; singles inside are skipped
    const inConsumed = (m) => consumed.some(([a, b]) => m.index < b && m.index + m[0].length > a);
    // Ranges first (they also cover their endpoints):
    // 12 to 15 Jan 2027 | 12-15 Jan 2027 | Jan 12 to 15, 2027
    for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:to|[-–—])\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*[-\\s]?${MON}\\.?(?:[,\\s]+(\\d{2,4}))?\\b`, 'gi'))) {
      const mon = months[m[3].toLowerCase()];
      if (mon) addRange(resolveYear(m[4], mon, Number(m[1])), resolveYear(m[4], mon, Number(m[2])));
      consumed.push([m.index, m.index + m[0].length]);
    }
    for (const m of text.matchAll(new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:to|[-–—])\\s*(\\d{1,2})(?:st|nd|rd|th)?(?:[,\\s]+(\\d{2,4}))?\\b`, 'gi'))) {
      const mon = months[m[1].toLowerCase()];
      if (mon) addRange(resolveYear(m[4], mon, Number(m[2])), resolveYear(m[4], mon, Number(m[3])));
      consumed.push([m.index, m.index + m[0].length]);
    }
    // Cross-month: 12 Jan to 15 Feb 2027 | 20 Dec 2026 to 2 Jan 2027
    for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*[-\\s]?${MON}\\.?(?:[,\\s]+(\\d{2,4}))?\\s*(?:to|[-–—])\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*[-\\s]?${MON}\\.?(?:[,\\s]+(\\d{2,4}))?\\b`, 'gi'))) {
      const m1 = months[m[2].toLowerCase()];
      const m2 = months[m[5].toLowerCase()];
      if (m1 && m2) addRange(resolveYear(m[3] || m[6], m1, Number(m[1])), resolveYear(m[6] || m[3], m2, Number(m[4])));
      consumed.push([m.index, m.index + m[0].length]);
    }
    // Numeric range: 12/01/2027 to 15/01/2027
    for (const m of text.matchAll(/\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\s*(?:to|[-–—])\s*(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b/g)) {
      addRange(valid(Number(m[3]), Number(m[2]), Number(m[1])), valid(Number(m[6]), Number(m[5]), Number(m[4])));
      consumed.push([m.index, m.index + m[0].length]);
    }
    // Day lists sharing month/year: 12, 13, 14 Jan 2027 (also "12, 13 and 14 Jan")
    for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2}(?:st|nd|rd|th)?(?:\\s*,\\s*\\d{1,2}(?:st|nd|rd|th)?)+)(?:\\s*,?\\s*(?:and|&)\\s*(\\d{1,2})(?:st|nd|rd|th)?)?\\s*[-\\s]?${MON}\\.?(?:[,\\s]+(\\d{2,4}))?\\b`, 'gi'))) {
      if (inConsumed(m)) continue;
      const mon = months[m[3].toLowerCase()];
      if (!mon) continue;
      const days = m[1].match(/\d{1,2}/g) || [];
      if (m[2]) days.push(m[2]);
      for (const d of days) add(m[4], mon, Number(d));
    }
    // Numeric DMY with year, ISO YMD, and DMY without year (25/12)
    for (const m of text.matchAll(/\b(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{2,4})\b/g)) {
      if (inConsumed(m)) continue;
      add(m[3], Number(m[2]), Number(m[1]));
    }
    for (const m of text.matchAll(/\b(20\d{2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\b/g)) {
      if (inConsumed(m)) continue;
      add(m[1], Number(m[2]), Number(m[3]));
    }
    for (const m of text.matchAll(/(?<![\d\/\-.])(\d{1,2})[\/](\d{1,2})(?![\d\/\-.])/g)) {
      if (inConsumed(m)) continue;
      add(null, Number(m[2]), Number(m[1]));
    }
    // Month-name singles: 12 Jan | 15 August | 1st Jan | 12-Jan-27 | Jan 12, 2027
    for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*[-\\s]${MON}\\.?(?:\\s*[-,]?\\s*(\\d{2,4}))?\\b`, 'gi'))) {
      if (inConsumed(m)) continue;
      const mon = months[m[2].toLowerCase()];
      if (mon) add(m[3], mon, Number(m[1]));
    }
    for (const m of text.matchAll(new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:[,\\s]+(\\d{2,4}))?\\b`, 'gi'))) {
      if (inConsumed(m)) continue;
      const mon = months[m[1].toLowerCase()];
      if (mon) add(m[3], mon, Number(m[2]));
    }
    return Array.from(found).sort();
  }

  function extractDatesFromText(rawText) {
    return extractDatesInternal(rawText, 31);
  }

  async function scanExamTimetablePhoto(file, onProgress) {
    if (onProgress) onProgress('Reading exam timetable screenshot…', 15);
    const prep = await preprocessTimetableImage(file);
    if (onProgress) onProgress('Loading offline OCR engine…', 35);
    const Tesseract = await ensureTesseract();
    const workerOpts = await tesseractWorkerOpts();

    let rawText = '';
    if (typeof Tesseract.createWorker === 'function') {
      const worker = await Tesseract.createWorker('eng', 1, workerOpts);
      try {
        await worker.setParameters({ tessedit_pageseg_mode: '6' });
        if (onProgress) onProgress('Extracting exam dates…', 65);
        const res = await worker.recognize(prep.canvas);
        rawText = (res && res.data && res.data.text) || '';
      } finally {
        await worker.terminate();
      }
    } else {
      const res = await Tesseract.recognize(prep.canvas, 'eng', workerOpts);
      rawText = (res && res.data && res.data.text) || '';
    }
    const dates = extractDatesFromText(rawText);
    return { dates, rawText };
  }

  /* ---- Academic Calendar OCR (Holidays + Semester Start/End Extractor) ---- */
  async function scanAcademicCalendarPhoto(file, onProgress) {
    if (onProgress) onProgress('Reading Academic Calendar image…', 18);
    const prep = await preprocessTimetableImage(file);
    if (onProgress) onProgress('Loading offline OCR engine…', 38);
    const Tesseract = await ensureTesseract();
    const workerOpts = await tesseractWorkerOpts();

    let rawText = '';
    if (typeof Tesseract.createWorker === 'function') {
      const worker = await Tesseract.createWorker('eng', 1, workerOpts);
      try {
        await worker.setParameters({ tessedit_pageseg_mode: '6' });
        if (onProgress) onProgress('Extracting holidays & semester dates…', 68);
        const res = await worker.recognize(prep.canvas);
        rawText = (res && res.data && res.data.text) || '';
      } finally {
        await worker.terminate();
      }
    } else {
      const res = await Tesseract.recognize(prep.canvas, 'eng', workerOpts);
      rawText = (res && res.data && res.data.text) || '';
    }

    const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const holidayRe = /\b(holiday|jayanti|diwali|holi|eid|id-ul|republic|independence|gandhi|christmas|shivratri|gudi|gudhi|padwa|mahavir|good\s*friday|ambedkar|bakri|muharram|ganesh|dussehra|makar|sankranti|pongal|ram\s*navami|buddha|purnima|maharashtra\s*day|labour\s*day|may\s*day|break|vacation|closed|off)\b/i;
    const startRe = /\b(commencement|classes\s*start|start\s*of\s*term|term\s*start|reopening|instruction\s*begins|semester\s*start)\b/i;
    const endRe = /\b(last\s*working|end\s*of\s*teaching|conclusion\s*of\s*teaching|instruction\s*ends|term\s*end|semester\s*end)\b/i;

    const holidays = new Set();
    let semesterStart = null;
    let semesterEnd = null;

    for (const line of lines) {
      const isHolidayLine = holidayRe.test(line);
      // Holiday ranges expand day-by-day (cap 60); other lines cap at 31.
      const lineDates = extractDatesInternal(line, isHolidayLine ? 60 : 31);
      if (!lineDates.length) continue;
      if (startRe.test(line) && !semesterStart) {
        semesterStart = lineDates[0];
      } else if (endRe.test(line) && !semesterEnd) {
        semesterEnd = lineDates[lineDates.length - 1];
      } else if (isHolidayLine) {
        for (const d of lineDates) holidays.add(d);
      }
    }

    const allDates = extractDatesFromText(rawText);
    // Holidays come ONLY from keyword lines — never guess every date is one.
    // allDates is still returned so the UI picker can offer them.
    const finalHolidays = Array.from(holidays).sort();

    return {
      holidays: finalHolidays,
      semesterStart,
      semesterEnd,
      allDates,
      rawText
    };
  }


  /* =========================================================================
   * v3.2.0: Extreme-Accuracy Offline PDF Reader (Zero External Dependencies)
   * - Native browser DecompressionStream('deflate') for /FlateDecode streams
   * - Color-Grid + Coordinate Academic Calendar extractor (ADYPU & general PDFs)
   * - Mixed Multi-Department / Year / Division Syllabus auto-filter & mapper
   * ========================================================================= */
  const DEPT_ALIASES = {
    AIDS: ['ai&ds', 'aids', 'ai & ds', 'artificial intelligence and data science', 'artificial intelligence & data science'],
    CSE: ['cse', 'computer science', 'computer engineering', 'cs&e', 'b.tech cse', 'comp'],
    ECE: ['ece', 'electronics', 'e&tc', 'entc', 'electronics and communication', 'electronics & telecommunication'],
    IT: ['it', 'information technology', 'b.tech it'],
    AIML: ['aiml', 'ai&ml', 'ai & ml', 'artificial intelligence and machine learning', 'machine learning'],
    DS: ['data science', 'b.sc ds', 'ds'],
    MECH: ['mech', 'mechanical', 'mechanical engineering'],
    CIVIL: ['civil', 'civil engineering'],
    CYBER: ['cyber', 'cyber security', 'cybersecurity', 'cse cyber', 'cse-cyber'],
    MBA: ['mba', 'bba', 'management', 'som', 'sohm']
  };

  function normDeptCode(raw) {
    const s = String(raw || '').toLowerCase().trim();
    if (!s) return '';
    // Check specific multi-word / compound codes first so AIDS/AIML/CYBER don't match CSE
    const order = ['AIDS', 'AIML', 'CYBER', 'ECE', 'MECH', 'CIVIL', 'MBA', 'IT', 'DS', 'CSE'];
    for (const code of order) {
      for (const alias of DEPT_ALIASES[code]) {
        const re = new RegExp(`(?:^|[^a-z0-9])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^a-z0-9])`, 'i');
        if (re.test(s)) return code;
      }
    }
    return s.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  }

  function normYearCode(raw) {
    const s = String(raw || '').toLowerCase().trim();
    if (!s) return '';
    if (/(^|\b)(fe|fy|first\s*year|1st\s*year|sem\s*[12]|semester\s*[12])(\b|$)/i.test(s)) return 'FE';
    if (/(^|\b)(se|sy|second\s*year|2nd\s*year|sem\s*[34]|semester\s*[34])(\b|$)/i.test(s)) return 'SE';
    if (/(^|\b)(te|ty|third\s*year|3rd\s*year|sem\s*[56]|semester\s*[56])(\b|$)/i.test(s)) return 'TE';
    if (/(^|\b)(be|final\s*year|4th\s*year|fourth\s*year|sem\s*[78]|semester\s*[78])(\b|$)/i.test(s)) return 'BE';
    return '';
  }

  function normDivCode(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/(?:div(?:ision)?\s*[-:]?\s*)?([A-Za-z])\b/i);
    return m ? m[1].toUpperCase() : s.toUpperCase().slice(0, 4);
  }

  function decodePdfTextOperators(blk) {
    const out = [];
    const re = /\[([\s\S]*?)\]\s*TJ|\(([^()]*(?:\\.[^()]*)*)\)\s*Tj|<([0-9A-Fa-f\s]+)>\s*Tj/g;
    let m;
    while ((m = re.exec(blk)) !== null) {
      if (m[1] !== undefined) {
        const inner = /\(([^()]*(?:\\.[^()]*)*)\)/g;
        let p;
        while ((p = inner.exec(m[1])) !== null) out.push(p[1]);
      } else if (m[2] !== undefined) {
        out.push(m[2]);
      } else if (m[3] !== undefined) {
        const hex = m[3].replace(/\s+/g, '');
        let s = '';
        for (let i = 0; i + 1 < hex.length; i += 2) {
          const code = parseInt(hex.slice(i, i + 2), 16);
          if (code >= 32 && code < 127) s += String.fromCharCode(code);
        }
        out.push(s);
      }
    }
    return out.join('')
      .replace(/\\\(/g, '(')
      .replace(/\\\)/g, ')')
      .replace(/\\\\/g, '\\')
      .replace(/\\n/g, ' ')
      .replace(/\\r/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function inflateZlibBytes(u8) {
    if (typeof DecompressionStream !== 'function') return null;
    for (const fmt of ['deflate', 'deflate-raw']) {
      try {
        const ds = new DecompressionStream(fmt);
        const writer = ds.writable.getWriter();
        writer.write(u8);
        writer.close();
        const reader = ds.readable.getReader();
        const chunks = [];
        let total = 0;
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          chunks.push(value);
          total += value.length;
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) { merged.set(c, offset); offset += c.length; }
        return merged;
      } catch (_) {}
    }
    return null;
  }

  async function decompressPdfStreams(arrayBuffer) {
    const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
    let bin = '';
    const CHUNK = 32768;
    for (let i = 0; i < bytes.length; i += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + CHUNK, bytes.length)));
    }
    const streams = [];
    let pos = 0;
    while (pos < bin.length) {
      const sIdx = bin.indexOf('stream', pos);
      if (sIdx < 0) break;
      let start = sIdx + 6;
      if (bin[start] === '\r' && bin[start + 1] === '\n') start += 2;
      else if (bin[start] === '\n') start += 1;
      else { pos = start; continue; }
      const eIdx = bin.indexOf('endstream', start);
      if (eIdx < 0) break;
      let end = eIdx;
      while (end > start && (bin[end - 1] === '\n' || bin[end - 1] === '\r')) end--;
      const rawSlice = bytes.subarray(start, end);
      let decodedStr = null;
      // Try zlib inflate first (0x78 header)
      if (rawSlice.length > 2 && rawSlice[0] === 0x78) {
        const dec = await inflateZlibBytes(rawSlice);
        if (dec && dec.length) {
          let s = '';
          for (let j = 0; j < dec.length; j += CHUNK) {
            s += String.fromCharCode.apply(null, dec.subarray(j, Math.min(j + CHUNK, dec.length)));
          }
          decodedStr = s;
        }
      }
      if (!decodedStr) {
        const plain = bin.slice(start, end);
        if (plain.includes('BT') && (plain.includes('Tj') || plain.includes('TJ'))) decodedStr = plain;
      }
      if (decodedStr && (decodedStr.includes('Tj') || decodedStr.includes('TJ'))) {
        streams.push(decodedStr);
      }
      pos = eIdx + 9;
    }
    return streams;
  }

  function extractPdfPagesLayout(decompressedStreams) {
    const pages = [];
    for (const content of (decompressedStreams || [])) {
      const rects = [];
      let curRgb = [1, 1, 1];
      const opRe = /([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+rg|([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+([\d.-]+)\s+re\s*[\r\n\s]*f\*?/g;
      let m;
      while ((m = opRe.exec(content)) !== null) {
        if (m[1] !== undefined) {
          curRgb = [parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])];
        } else {
          const x = parseFloat(m[4]), y = parseFloat(m[5]), w = parseFloat(m[6]), h = parseFloat(m[7]);
          if (w > 5 && h > 5 && w < 580 && !(curRgb[0] > 0.95 && curRgb[1] > 0.95 && curRgb[2] > 0.95)) {
            rects.push({ x, y, w, h, rgb: [curRgb[0], curRgb[1], curRgb[2]] });
          }
        }
      }
      const texts = [];
      const btRe = /BT([\s\S]*?)ET/g;
      let bt;
      while ((bt = btRe.exec(content)) !== null) {
        const blk = bt[1];
        const tm = blk.match(/[\d.-]+\s+[\d.-]+\s+[\d.-]+\s+[\d.-]+\s+([\d.-]+)\s+([\d.-]+)\s+Tm/);
        const td = !tm ? blk.match(/([\d.-]+)\s+([\d.-]+)\s+Td/) : null;
        const tx = tm ? parseFloat(tm[1]) : (td ? parseFloat(td[1]) : 0);
        const ty = tm ? parseFloat(tm[2]) : (td ? parseFloat(td[2]) : 0);
        const s = decodePdfTextOperators(blk);
        if (s) texts.push({ x: tx, y: ty, text: s });
      }
      if (texts.length) pages.push({ rects, texts });
    }
    return pages;
  }

  function rgbDist(a, b) {
    return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
  }

  function parseAcademicCalendarFromPages(pages, opts = {}) {
    const MONTHS = {
      january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
      july: 7, august: 8, september: 9, october: 10, november: 11, december: 12
    };
    const holidayKwRe = /(holiday|jayanti|diwali|holi|dasara|dussehra|ganesh\s*chaturthi|anant\s*chaturdashi|republic\s*day|independence\s*day|gandhi\s*jayanti|christmas|shivratri|gudi\s*padwa|mahavir|good\s*friday|ambedkar|eid|muharram|vacation|maharashtra\s*day)/i;
    const targetTerm = (opts && opts.term) || 'even'; // 'even' | 'odd' | 'all'

    // Infer academic year span from header text (e.g. "2026 - 2027")
    const fullText = (pages || []).map((p) => p.texts.map((t) => t.text).join(' ')).join('\n');
    const yrSpan = fullText.match(/20(\d{2})\s*[-–—/]\s*(?:20)?(\d{2})/);
    const startYr = yrSpan ? Number('20' + yrSpan[1]) : 2026;
    const endYr = yrSpan ? Number('20' + yrSpan[2]) : (startYr + 1);

    const holidaysMap = new Map(); // iso -> name
    const examDatesOdd = new Set();
    const examDatesEven = new Set();
    const practicalEven = new Set();
    const practicalOdd = new Set();
    let oddStart = null, evenStart = null, summerStart = null;

    let gridMatches = 0;

    for (const page of (pages || [])) {
      const monthAnchors = [];
      for (const t of page.texts) {
        const mm = t.text.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+(20\d{2}))?\b/i);
        if (mm && t.x < 220) {
          const mNum = MONTHS[mm[1].toLowerCase()];
          const yr = mm[2] ? Number(mm[2]) : (mNum >= 7 ? startYr : endYr);
          monthAnchors.push({ y: t.y, month: mNum, year: yr, label: mm[1] });
        }
      }
      if (!monthAnchors.length) continue;

      // Activity cells (wide colored rects on the right side x > 300)
      const actCells = [];
      for (const r of page.rects) {
        if (r.x > 290 && r.w > 120 && r.h >= 8) {
          const actTxt = page.texts
            .filter((t) => t.x >= r.x - 4 && t.x <= r.x + r.w + 4 && t.y >= r.y - 3 && t.y <= r.y + r.h + 3)
            .map((t) => t.text).join(' ').trim();
          if (actTxt) actCells.push({ ...r, text: actTxt });
        }
      }

      // Deduplicate day cells by (x_round, y_round)
      const seenDay = new Set();
      for (const r of page.rects) {
        if (r.w < 10 || r.w > 38 || r.h < 8 || r.h > 42 || r.x > 315) continue;
        const inside = page.texts.find(
          (t) => t.x >= r.x - 2 && t.x <= r.x + r.w + 2 && t.y >= r.y - 2 && t.y <= r.y + r.h + 2 && /^\d{1,2}$/.test(t.text)
        );
        if (!inside) continue;
        const dayNum = Number(inside.text);
        if (dayNum < 1 || dayNum > 31) continue;
        const cellKey = `${Math.round(r.x / 4)}_${Math.round(r.y / 4)}_${dayNum}`;
        if (seenDay.has(cellKey)) continue;
        seenDay.add(cellKey);

        // Find nearest month anchor vertically
        const cy = r.y + r.h / 2;
        let bestM = monthAnchors[0];
        let bestD = Infinity;
        for (const ma of monthAnchors) {
          const d = Math.abs(ma.y - cy);
          if (d < bestD) { bestD = d; bestM = ma; }
        }
        const iso = `${bestM.year}-${String(bestM.month).padStart(2, '0')}-${String(dayNum).padStart(2, '0')}`;

        // Match activity text on same row OR same color nearby
        const rowActs = page.texts
          .filter((t) => t.x > 315 && t.y >= r.y - 4 && t.y <= r.y + r.h + 6)
          .map((t) => t.text).join(' ').trim();
        const colorAct = actCells.find((ac) => rgbDist(ac.rgb, r.rgb) < 0.14 && Math.abs((ac.y + ac.h / 2) - cy) < 42);
        const actLabel = (colorAct && colorAct.text) || rowActs || '';

        gridMatches++;
        const [cr, cg, cb] = r.rgb;
        const isCoralHoliday = (cr > 0.75 && cg < 0.52 && cb < 0.52 && !(cr > 0.96 && cg < 0.05 && cb < 0.05));
        const isCyanExam = (cr < 0.15 && cg > 0.82 && cb > 0.82);
        const isBlueTermStart = (cr > 0.30 && cr < 0.55 && cg > 0.50 && cg < 0.75 && cb > 0.82);
        const isGreenPractical = (cr > 0.45 && cr < 0.70 && cg > 0.65 && cg < 0.88 && cb > 0.35 && cb < 0.60);

        if (isCoralHoliday || (holidayKwRe.test(actLabel) && isCoralHoliday)) {
          holidaysMap.set(iso, (actLabel || 'College Holiday').replace(/\\$/g, ')').replace(/\\([()])/g, '$1').trim());
        } else if (isBlueTermStart || /even\s*term\s*start|odd\s*term\s*start/i.test(actLabel)) {
          if ((/even\s*term\s*start/i.test(actLabel) && (bestM.month === 1 || bestM.month === 2)) || (isBlueTermStart && bestM.month === 1)) {
            if (!evenStart || iso < evenStart) evenStart = iso;
          } else if ((/odd\s*term\s*start/i.test(actLabel) && (bestM.month === 7 || bestM.month === 8)) || (isBlueTermStart && bestM.month === 7)) {
            if (!oddStart || iso < oddStart) oddStart = iso;
          }
        } else if (isCyanExam) {
          if (/summer\s*term/i.test(actLabel) || bestM.month === 6) {
            if (!summerStart || iso < summerStart) summerStart = iso;
          } else if (bestM.month === 12) {
            examDatesOdd.add(iso);
          } else if (bestM.month === 5) {
            examDatesEven.add(iso);
          }
        } else if (isGreenPractical && /internal|oral|practical/i.test(actLabel)) {
          if (bestM.month === 4) practicalEven.add(iso);
          else if (bestM.month === 11) practicalOdd.add(iso);
        }
      }
    }

    // Fallback to plain text extraction if not a colored grid PDF
    if (gridMatches < 5) {
      const lines = fullText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      const holSet = new Set();
      let sStart = null, sEnd = null;
      const startRe = /\b(commencement|classes\s*start|start\s*of\s*term|term\s*start|even\s*term\s*start|semester\s*start)\b/i;
      const endRe = /\b(last\s*working|end\s*of\s*teaching|term\s*end|semester\s*end)\b/i;
      for (const line of lines) {
        const ds = extractDatesInternal(line, 45);
        if (!ds.length) continue;
        if (startRe.test(line) && !sStart) sStart = ds[0];
        else if (endRe.test(line) && !sEnd) sEnd = ds[ds.length - 1];
        else if (holidayKwRe.test(line)) ds.forEach((d) => holSet.add(d));
      }
      return {
        mode: 'text',
        semesterStart: sStart,
        semesterEnd: sEnd,
        holidays: Array.from(holSet).sort(),
        holidayDetails: Array.from(holSet).sort().map((d) => ({ date: d, name: 'College Holiday' })),
        examSchedules: [],
        rawText: fullText
      };
    }

    // Filter to requested term (Even Term = Jan..May, Odd Term = Jul..Dec)
    const allHolidays = Array.from(holidaysMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    const termHolidays = allHolidays.filter(([iso]) => {
      if (targetTerm === 'all') return true;
      const m = Number(iso.slice(5, 7));
      return targetTerm === 'even' ? (m >= 1 && m <= 5) : (m >= 7 && m <= 12);
    });

    const examSchedules = [];
    const expandRange = (sortedArr) => {
      if (!sortedArr.length) return [];
      const out = [];
      const d1 = new Date(sortedArr[0] + 'T00:00:00');
      const d2 = new Date(sortedArr[sortedArr.length - 1] + 'T00:00:00');
      for (let d = new Date(d1); d <= d2; d.setDate(d.getDate() + 1)) {
        out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
      }
      return out;
    };

    const evenExSorted = Array.from(examDatesEven).sort();
    const oddExSorted = Array.from(examDatesOdd).sort();
    const pracEvenSorted = Array.from(practicalEven).sort();

    if (targetTerm !== 'odd' && pracEvenSorted.length) {
      examSchedules.push({
        id: 'cal_prac_even',
        type: 'PRACTICAL',
        name: 'Internal / Oral / Practical Exams',
        dates: expandRange(pracEvenSorted)
      });
    }
    if (targetTerm !== 'odd' && evenExSorted.length) {
      examSchedules.push({
        id: 'cal_end_even',
        type: 'END',
        name: 'Even Term End Examination',
        dates: expandRange(evenExSorted)
      });
    }
    if (targetTerm !== 'even' && oddExSorted.length) {
      examSchedules.push({
        id: 'cal_end_odd',
        type: 'END',
        name: 'Odd Term End Examination',
        dates: expandRange(oddExSorted)
      });
    }

    let semesterStart = targetTerm === 'odd' ? (oddStart || `${startYr}-07-15`) : (evenStart || `${endYr}-01-04`);
    let semesterEnd = targetTerm === 'odd' ? `${startYr}-12-02` : `${endYr}-04-30`;
    if (targetTerm !== 'odd' && evenExSorted.length) {
      // Last teaching day is the day before Even Term End Exam starts (or Apr 30)
      const exStart = new Date(evenExSorted[0] + 'T00:00:00');
      exStart.setDate(exStart.getDate() - 1);
      const calcEnd = `${exStart.getFullYear()}-${String(exStart.getMonth() + 1).padStart(2, '0')}-${String(exStart.getDate()).padStart(2, '0')}`;
      if (calcEnd >= `${endYr}-04-25` && calcEnd <= `${endYr}-05-10`) semesterEnd = `${endYr}-04-30`;
    }

    return {
      mode: 'color-grid',
      semesterStart,
      semesterEnd,
      holidays: termHolidays.map(([d]) => d),
      holidayDetails: termHolidays.map(([date, name]) => ({ date, name })),
      allYearHolidays: allHolidays.map(([date, name]) => ({ date, name })),
      examSchedules,
      rawText: fullText
    };
  }

  async function scanAcademicCalendarPDF(file, opts = {}) {
    const ab = await file.arrayBuffer();
    const streams = await decompressPdfStreams(ab);
    const pages = extractPdfPagesLayout(streams);
    return parseAcademicCalendarFromPages(pages, opts);
  }

  function getVerifiedAdypuCalendar(term = 'even') {
    if (term === 'odd') {
      return {
        semesterStart: '2026-07-15',
        semesterEnd: '2026-12-02',
        holidays: ['2026-08-15', '2026-09-14', '2026-10-02', '2026-10-12', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'],
        examSchedules: [
          { id: 'adypu_odd_end', type: 'END', name: 'Odd Term End Examination', dates: ['2026-12-03', '2026-12-23'] }
        ]
      };
    }
    return {
      semesterStart: '2027-01-04',
      semesterEnd: '2027-04-30',
      holidays: ['2027-01-26', '2027-02-19', '2027-03-04', '2027-04-14'],
      holidayDetails: [
        { date: '2027-01-26', name: 'Republic Day' },
        { date: '2027-02-19', name: 'Shivaji Maharaj Jayanti' },
        { date: '2027-03-04', name: 'Holi' },
        { date: '2027-04-14', name: 'Dr. Babasaheb Ambedkar Jayanti' }
      ],
      examSchedules: [
        { id: 'adypu_even_prac', type: 'PRACTICAL', name: 'Internal / Oral / Practical Exams', dates: ['2027-04-19', '2027-04-20', '2027-04-21', '2027-04-22'] },
        { id: 'adypu_even_end', type: 'END', name: 'Even Term End Examination', dates: [
          '2027-05-04','2027-05-05','2027-05-06','2027-05-07','2027-05-08','2027-05-09','2027-05-10',
          '2027-05-11','2027-05-12','2027-05-13','2027-05-14','2027-05-15','2027-05-16','2027-05-17',
          '2027-05-18','2027-05-19','2027-05-20','2027-05-21','2027-05-22','2027-05-23','2027-05-24','2027-05-25'
        ] }
      ]
    };
  }

  /* ---- v3.2.0: Mixed Multi-Department / Year / Division Syllabus Parser ---- */
  function parseMixedSyllabusForProfile(rawText, profile = {}, routineSubjects = []) {
    const targetDept = normDeptCode(profile.department || profile.className || '');
    const targetYear = normYearCode(profile.year || profile.className || '');
    const targetDiv = normDivCode(profile.division || '');
    const lines = String(rawText || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

    const sectionHeaderRe = /^(?:===\s*)?(?:DEPARTMENT(?:\s+OF)?|DEPT(?:\s+OF)?|BRANCH|PROGRAM|SCHOOL|STREAM)\s*(?:[:\-]|\s+)\s*(.+)$/i;
    const subjectHeaderRe = /^(?:SUBJECT|COURSE)\s*(?:CODE|NAME)?\s*[:\-]\s*([A-Za-z0-9 &\-_./()]+?)(?:\s*[|\-–—]\s*(.+))?$/i;
    const unitHeaderRe = /^(?:UNIT|MODULE|CHAPTER)\s*[-–—:#]?\s*(\d+|[IVX]+)\s*[:\-–—.]?\s*(.*)$/i;

    const sections = [];
    let curSec = { header: 'COMMON', dept: '', year: '', div: '', subjects: [] };
    let curSub = null;
    let curUnit = null;

    const pushSec = () => {
      if (curSec.subjects.length) sections.push(curSec);
    };

    for (const line of lines) {
      const sm = line.match(sectionHeaderRe);
      if (sm) {
        pushSec();
        const hdr = sm[1].replace(/=+$/, '').trim();
        const divMatch = hdr.match(/\bDIV(?:ISION)?\s*[:\-]?\s*([A-D])\b/i);
        curSec = {
          header: hdr,
          dept: normDeptCode(hdr),
          year: normYearCode(hdr),
          div: divMatch ? divMatch[1].toUpperCase() : '',
          subjects: []
        };
        curSub = null;
        curUnit = null;
        continue;
      }
      const subM = line.match(subjectHeaderRe);
      if (subM) {
        const rawCode = (subM[1] || '').trim();
        const rawName = (subM[2] || rawCode).trim();
        const sid = rawCode.length <= 16 ? rawCode.toUpperCase().replace(/[^A-Z0-9 _-]/g, '').trim() : rawCode.slice(0, 14).toUpperCase();
        curSub = { subjectId: sid, subjectName: rawName, units: [], syllabusText: '' };
        curSec.subjects.push(curSub);
        curUnit = null;
        continue;
      }
      const uM = line.match(unitHeaderRe);
      if (uM && curSub) {
        const romanMap = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8 };
        const num = /^\d+$/.test(uM[1]) ? Number(uM[1]) : (romanMap[uM[1].toUpperCase()] || (curSub.units.length + 1));
        curUnit = { num, title: (uM[2] || `Unit ${num}`).trim(), topics: [] };
        curSub.units.push(curUnit);
        continue;
      }
      if (curUnit) {
        const cleanTopics = line.replace(/^[-•*]\s*/, '').split(/[,;]/).map((x) => x.trim()).filter((x) => x.length >= 2);
        for (const t of cleanTopics) {
          curUnit.topics.push({ title: t, collegeDone: false, selfDone: false });
        }
        curSub.syllabusText = (curSub.syllabusText ? curSub.syllabusText + '\n' : '') + line;
      }
    }
    pushSec();

    const matchedSubjects = [];
    const skippedSections = [];
    const routineSet = new Set((routineSubjects || []).map((s) => String(s).toUpperCase()));

    for (const sec of sections) {
      const deptOk = !targetDept || !sec.dept || sec.dept === targetDept;
      const yearOk = !targetYear || !sec.year || sec.year === targetYear;
      const divOk = !targetDiv || !sec.div || sec.div === targetDiv;
      if (deptOk && yearOk && divOk) {
        for (const sub of sec.subjects) {
          matchedSubjects.push({ ...sub, _fromSection: sec.header, _inRoutine: routineSet.has(sub.subjectId) });
        }
      } else {
        skippedSections.push(sec.header);
      }
    }

    const totalUnits = matchedSubjects.reduce((a, s) => a + (s.units ? s.units.length : 0), 0);
    const totalTopics = matchedSubjects.reduce((a, s) => a + (s.units || []).reduce((b, u) => b + (u.topics ? u.topics.length : 0), 0), 0);
    return {
      department: targetDept,
      year: targetYear,
      division: targetDiv,
      matchedSubjects,
      subjects: matchedSubjects,
      skippedSections,
      totalUnits,
      totalTopics
    };
  }

  async function scanMixedSyllabusPDF(file, profile = {}, routineSubjects = []) {
    const ab = await file.arrayBuffer();
    const streams = await decompressPdfStreams(ab);
    const pages = extractPdfPagesLayout(streams);
    const rawText = pages.map((p) => {
      // Sort spans top-to-bottom (descending y), then left-to-right (ascending x)
      const sorted = [...p.texts].sort((a, b) => (Math.abs(b.y - a.y) > 4 ? b.y - a.y : a.x - b.x));
      const lines = [];
      let curY = null, buf = [];
      for (const sp of sorted) {
        if (curY === null || Math.abs(sp.y - curY) > 5) {
          if (buf.length) lines.push(buf.join(' '));
          buf = [sp.text];
          curY = sp.y;
        } else {
          buf.push(sp.text);
        }
      }
      if (buf.length) lines.push(buf.join(' '));
      return lines.join('\n');
    }).join('\n');
    return { ...parseMixedSyllabusForProfile(rawText, profile, routineSubjects), rawText };
  }


  /* =========================================================================
   * UNIVERSAL INTELLIGENT ACADEMIC SCANNER (v3.5.0 — 9-STAGE PIPELINE)
   * ========================================================================= */

  // Stage 01: Input Classification (PDF / Screenshot / Camera / Calendar / Invalid)
  function classifyScanInput(file, headerBytes) {
    if (!file || typeof file !== 'object') {
      return { valid: false, inputClass: 'invalid', reason: 'No file provided', route: 'reject' };
    }
    const name = String(file.name || '').toLowerCase();
    const mime = String(file.type || '').toLowerCase();
    const size = Number(file.size || 0);
    if (size === 0 && !headerBytes) {
      return { valid: false, inputClass: 'invalid', reason: 'Empty file (0 bytes)', route: 'reject' };
    }
    if (size > MAX_IMAGE_BYTES) {
      return { valid: false, inputClass: 'invalid', reason: 'File exceeds 15 MB limit', route: 'reject' };
    }
    // Check magic bytes if provided
    let magic = 'unknown';
    if (headerBytes && headerBytes.length >= 4) {
      const b0 = headerBytes[0], b1 = headerBytes[1], b2 = headerBytes[2], b3 = headerBytes[3];
      if (b0 === 0x25 && b1 === 0x50 && b2 === 0x44 && b3 === 0x46) magic = 'pdf';
      else if (b0 === 0x89 && b1 === 0x50 && b2 === 0x4E && b3 === 0x47) magic = 'png';
      else if (b0 === 0xFF && b1 === 0xD8 && b2 === 0xFF) magic = 'jpeg';
      else if (b0 === 0x52 && b1 === 0x49 && b2 === 0x46 && b3 === 0x46) magic = 'webp';
      else if (b0 === 0x3C && b1 === 0x73 && b2 === 0x76) magic = 'svg';
      else magic = 'corrupted';
    }
    const isPdf = magic === 'pdf' || mime === 'application/pdf' || name.endsWith('.pdf');
    const isImg = ['png', 'jpeg', 'webp'].includes(magic) || /^image\/(png|jpeg|jpg|webp)$/i.test(mime) || /\.(png|jpe?g|webp)$/i.test(name);
    if (magic === 'corrupted' || (!isPdf && !isImg)) {
      return { valid: false, inputClass: 'invalid', reason: 'Unsupported or corrupted file signature', route: 'reject' };
    }
    if (isPdf) {
      const isCal = /calendar|holiday|academic[-_\s]?cal/i.test(name);
      const isSyl = /syllabus|curriculum|course[-_\s]?struct/i.test(name);
      const hasDigitalText = file._hasDigitalText !== false;
      const inputClass = isCal ? 'academic-calendar-pdf' : (isSyl ? 'syllabus-pdf' : (hasDigitalText ? 'digital-pdf' : 'scanned-pdf'));
      return {
        valid: true,
        inputClass,
        magic: 'pdf',
        route: hasDigitalText ? 'native-pdf' : 'rendered-pdf-ocr',
        fallback: 'region-ocr'
      };
    }
    const isScreenshot = magic === 'png' || /screenshot|screen\s*shot|capture/i.test(name);
    return {
      valid: true,
      inputClass: isScreenshot ? 'screenshot' : 'camera-photo',
      magic: magic !== 'unknown' ? magic : (mime.split('/')[1] || 'image'),
      route: isScreenshot ? 'layout-ocr' : 'adaptive-ocr',
      fallback: 'extreme-or-recapture'
    };
  }

  // Stage 02: Pixel-Level Image Quality Analysis (Blur, Contrast, Shadows, Color, Skew, Text Height)
  function analyzeImageQuality(rgbaOrGray, width, height) {
    const w = Math.max(1, Number(width) || 0);
    const h = Math.max(1, Number(height) || 0);
    if (!rgbaOrGray || !rgbaOrGray.length || w < 16 || h < 16) {
      return {
        valid: false, width: w, height: h, qualityBand: 'poor',
        issues: ['invalid-dimensions'], recommendedOps: ['recapture'],
        shouldWarnRecapture: true, preserveColor: false
      };
    }
    const isRgba = rgbaOrGray.length >= w * h * 4;
    const stride = isRgba ? 4 : 1;
    const step = Math.max(1, Math.floor(Math.min(w, h) / 160));

    let sumL = 0, sumL2 = 0, n = 0;
    let colorfulPx = 0;
    const quadSum = [0, 0, 0, 0], quadN = [0, 0, 0, 0];
    const halfW = w >> 1, halfH = h >> 1;

    // Grayscale sample + color richness + quadrant shadow variance
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const idx = (y * w + x) * stride;
        let lum;
        if (isRgba) {
          const r = rgbaOrGray[idx], g = rgbaOrGray[idx + 1], b = rgbaOrGray[idx + 2];
          lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
          if (mx - mn > 38 && mx > 50) colorfulPx++;
        } else {
          lum = rgbaOrGray[idx];
        }
        sumL += lum;
        sumL2 += lum * lum;
        n++;
        const q = (y >= halfH ? 2 : 0) + (x >= halfW ? 1 : 0);
        quadSum[q] += lum;
        quadN[q]++;
      }
    }

    const brightness = n ? sumL / n : 0;
    const variance = n ? Math.max(0, (sumL2 / n) - brightness * brightness) : 0;
    const contrast = Math.sqrt(variance);
    const colorRatio = n ? colorfulPx / n : 0;
    const qMeans = quadSum.map((s, i) => quadN[i] ? s / quadN[i] : brightness);
    const shadowSpread = Math.max(...qMeans) - Math.min(...qMeans);

    // Laplacian variance for blur estimation (sampled interior)
    let lapSum = 0, lapSum2 = 0, lapN = 0;
    const lStep = Math.max(1, step);
    const getL = (x, y) => {
      const idx = (y * w + x) * stride;
      if (!isRgba) return rgbaOrGray[idx];
      return 0.299 * rgbaOrGray[idx] + 0.587 * rgbaOrGray[idx + 1] + 0.114 * rgbaOrGray[idx + 2];
    };
    for (let y = lStep; y < h - lStep; y += lStep) {
      for (let x = lStep; x < w - lStep; x += lStep) {
        const lap = -4 * getL(x, y) + getL(x - lStep, y) + getL(x + lStep, y) + getL(x, y - lStep) + getL(x, y + lStep);
        lapSum += lap;
        lapSum2 += lap * lap;
        lapN++;
      }
    }
    const lapMean = lapN ? lapSum / lapN : 0;
    const blurScore = lapN ? Math.max(0, (lapSum2 / lapN) - lapMean * lapMean) : 0;
    const estTextHeightPx = Math.round(Math.min(w, h) / 48);

    const issues = [];
    const recommendedOps = [];
    if (w < 640 || h < 420 || estTextHeightPx < 11) { issues.push('low-resolution'); recommendedOps.push('upscale_2x'); }
    if (blurScore < 35) { issues.push('severe-blur'); }
    else if (blurScore < 120) { issues.push('moderate-blur'); recommendedOps.push('contrast_clahe'); }
    if (brightness < 65) { issues.push('dark-image'); recommendedOps.push('contrast_clahe'); }
    else if (brightness > 235 && contrast < 18) { issues.push('overexposed'); recommendedOps.push('contrast_clahe'); }
    if (contrast < 28) { issues.push('low-contrast'); recommendedOps.push('contrast_clahe'); }
    if (shadowSpread > 35) { issues.push('uneven-shadows'); recommendedOps.push('adaptive_threshold'); }
    if (colorRatio > 0.12) { recommendedOps.unshift('preserve_color_first'); }
    if (!recommendedOps.length) recommendedOps.push('original');

    const shouldWarnRecapture = issues.includes('severe-blur') || (w < 320 || h < 220) || (contrast < 10);
    const qualityBand = shouldWarnRecapture ? 'poor' : (issues.length >= 2 ? 'degraded' : 'good');
    return {
      valid: true,
      width: w,
      height: h,
      brightness: Number(brightness.toFixed(1)),
      contrast: Number(contrast.toFixed(1)),
      blurScore: Number(blurScore.toFixed(1)),
      shadowSpread: Number(shadowSpread.toFixed(1)),
      colorRatio: Number(colorRatio.toFixed(3)),
      estTextHeightPx,
      preserveColor: colorRatio > 0.12,
      issues,
      recommendedOps: Array.from(new Set(recommendedOps)),
      qualityBand,
      shouldWarnRecapture
    };
  }

  // Stage 03: Adaptive Canvas Preprocessing + Explicit Memory Disposal
  function releaseCanvas(canvas) {
    if (!canvas) return;
    try { canvas.width = 0; canvas.height = 0; } catch (_) {}
  }

  function preprocessImageAdaptive(srcCanvas, quality, variant = 'original') {
    if (!srcCanvas || typeof document === 'undefined') {
      return { canvas: srcCanvas, variant, appliedOps: [variant], released: false };
    }
    const w = srcCanvas.width || 1, h = srcCanvas.height || 1;
    const scale = (variant === 'upscale_2x' || (quality && quality.issues && quality.issues.includes('low-resolution') && variant !== 'original')) ? 2 : 1;
    const rotateDeg = variant === 'rotate_90' ? 90 : (variant === 'rotate_180' ? 180 : (variant === 'rotate_270' ? 270 : 0));

    const out = document.createElement('canvas');
    const outW = (rotateDeg === 90 || rotateDeg === 270) ? h * scale : w * scale;
    const outH = (rotateDeg === 90 || rotateDeg === 270) ? w * scale : h * scale;
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;

    if (rotateDeg) {
      ctx.save();
      ctx.translate(outW / 2, outH / 2);
      ctx.rotate((rotateDeg * Math.PI) / 180);
      ctx.drawImage(srcCanvas, -(w * scale) / 2, -(h * scale) / 2, w * scale, h * scale);
      ctx.restore();
    } else {
      ctx.drawImage(srcCanvas, 0, 0, outW, outH);
    }

    if (variant === 'original' || rotateDeg) {
      return { canvas: out, variant, appliedOps: [variant] };
    }

    const img = ctx.getImageData(0, 0, outW, outH);
    const d = img.data;
    const nPx = outW * outH;
    const gray = new Uint8Array(nPx);
    let minG = 255, maxG = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      gray[p] = g;
      if (g < minG) minG = g;
      if (g > maxG) maxG = g;
    }

    if (variant === 'contrast_clahe') {
      const span = Math.max(1, maxG - minG);
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        const v = Math.max(0, Math.min(255, Math.round(((gray[p] - minG) / span) * 255)));
        d[i] = d[i + 1] = d[i + 2] = v;
      }
    } else if (variant === 'adaptive_threshold') {
      // Integral-image local mean thresholding (handles uneven shadows)
      const integral = new Float64Array((outW + 1) * (outH + 1));
      for (let y = 1; y <= outH; y++) {
        let rowSum = 0;
        for (let x = 1; x <= outW; x++) {
          rowSum += gray[(y - 1) * outW + (x - 1)];
          integral[y * (outW + 1) + x] = integral[(y - 1) * (outW + 1) + x] + rowSum;
        }
      }
      const rad = Math.max(8, Math.min(24, Math.floor(Math.min(outW, outH) / 30)));
      for (let y = 0; y < outH; y++) {
        const y0 = Math.max(0, y - rad), y1 = Math.min(outH - 1, y + rad);
        for (let x = 0; x < outW; x++) {
          const x0 = Math.max(0, x - rad), x1 = Math.min(outW - 1, x + rad);
          const area = (x1 - x0 + 1) * (y1 - y0 + 1);
          const sum = integral[(y1 + 1) * (outW + 1) + (x1 + 1)]
            - integral[y0 * (outW + 1) + (x1 + 1)]
            - integral[(y1 + 1) * (outW + 1) + x0]
            + integral[y0 * (outW + 1) + x0];
          const mean = sum / area;
          const v = gray[y * outW + x] < mean - 10 ? 0 : 255;
          const idx = (y * outW + x) * 4;
          d[idx] = d[idx + 1] = d[idx + 2] = v;
        }
      }
    } else if (variant === 'denoise_median') {
      const win = new Uint8Array(9);
      for (let y = 1; y < outH - 1; y++) {
        for (let x = 1; x < outW - 1; x++) {
          let k = 0;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) win[k++] = gray[(y + dy) * outW + (x + dx)];
          }
          win.sort();
          const v = win[4];
          const idx = (y * outW + x) * 4;
          d[idx] = d[idx + 1] = d[idx + 2] = v;
        }
      }
    } else {
      for (let i = 0, p = 0; i < d.length; i += 4, p++) {
        d[i] = d[i + 1] = d[i + 2] = gray[p];
      }
    }

    ctx.putImageData(img, 0, 0);
    return { canvas: out, variant, appliedOps: [variant] };
  }

  // Stage 05: Candidate Ranking (OCR confidence + subject vocabulary + geometry + cross-pass agreement)
  function rankOcrCandidates(candidates, context = {}) {
    if (!Array.isArray(candidates) || !candidates.length) return { best: null, ranked: [], agreed: false };
    const known = new Set((context.knownSubjects || []).map((x) => String(x || '').toUpperCase().trim()).filter(Boolean));
    const counts = new Map();
    for (const c of candidates) {
      const norm = String(c.text || '').trim().toUpperCase();
      if (norm) counts.set(norm, (counts.get(norm) || 0) + 1);
    }
    const scored = candidates.map((c) => {
      const raw = String(c.text || '').trim();
      const norm = raw.toUpperCase();
      const ocrScore = Math.max(0, Math.min(100, Number(c.score ?? c.confidence ?? 0)));
      const vocabBonus = known.has(norm) ? 18 : 0;
      const agreeCount = counts.get(norm) || 1;
      const agreeBonus = Math.min(15, (agreeCount - 1) * 7.5);
      const geomBonus = c.geometryOk === false ? -20 : 5;
      const total = Number((ocrScore * 0.72 + vocabBonus + agreeBonus + geomBonus).toFixed(2));
      return { ...c, normalized: raw, agreement: agreeCount, compositeScore: total };
    }).sort((a, b) => b.compositeScore - a.compositeScore);

    const top = scored[0];
    const agreed = top && top.agreement >= 2 && top.compositeScore >= 75;
    return { best: top, ranked: scored, agreed };
  }

  // Stage 06: Academic Context Correction & Normalization (Spec Page 7 Guards)
  const ACADEMIC_CONFUSABLES = {
    'D8MS': 'DBMS', 'DBM5': 'DBMS', 'DBMs': 'DBMS',
    'D5A': 'DSA', 'DS4': 'DSA', '0SA': 'DSA',
    '0S': 'OS', 'O0S': 'OS', '00S': 'OS',
    'C0A': 'COA', 'C0N': 'CN', 'CN1': 'CN',
    'M0NDAY': 'MONDAY', 'TUE5DAY': 'TUESDAY', 'LUNCHH': 'LUNCH',
    '5ATURDAY': 'SATURDAY', '5UNDAY': 'SUNDAY'
  };

  function normalizeAcademicTime(raw) {
    if (!raw) return '';
    let s = String(raw).trim()
      .replace(/[Oo]/g, '0')
      .replace(/[Il|]/g, '1')
      .replace(/[Ss](?=\d)/g, '5')
      .replace(/(\d{1,2})\.(\d{2})/g, '$1:$2');
    const m = s.match(/\b(\d{1,2}):(\d{2})\s*(am|pm)?\b/i);
    if (!m) return '';
    let hh = parseInt(m[1], 10);
    const mm = parseInt(m[2], 10);
    const ap = (m[3] || '').toLowerCase();
    if (mm > 59 || hh > 23) return '';
    if (ap === 'pm' && hh < 12) hh += 12;
    if (ap === 'am' && hh === 12) hh = 0;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }

  function normalizeAcademicDate(raw) {
    if (!raw) return '';
    const cleaned = String(raw).trim().replace(/[Oo]/g, '0').replace(/[Il]/g, '1');
    // DD-MM-YYYY or DD/MM/YYYY
    const m1 = cleaned.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})$/);
    if (m1) {
      const dd = parseInt(m1[1], 10), mm = parseInt(m1[2], 10), yy = parseInt(m1[3], 10);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
    }
    // YYYY-MM-DD
    const m2 = cleaned.match(/^(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m2) {
      const yy = parseInt(m2[1], 10), mm = parseInt(m2[2], 10), dd = parseInt(m2[3], 10);
      if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
        return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
      }
    }
    return '';
  }

  function applyAcademicCorrections(rawText, context = {}) {
    let text = String(rawText || '').trim();
    const applied = [];
    if (!text) return { text: '', applied, unknownPreserved: false };

    // 1. Scoped local alias lookup (exact match within scope — zero cross-dept leakage)
    if (context.scopeKey) {
      const aliased = resolveScopedAlias(text, context.scopeKey);
      if (aliased && aliased !== text) {
        applied.push({ rule: 'scoped-alias', from: text, to: aliased });
        text = aliased;
      }
    }

    // 2. Hindi / confusable day normalization
    const dayKey = text.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, '');
    if (DAY_MAP[dayKey]) {
      const mapped = DAY_MAP[dayKey];
      if (mapped !== text) applied.push({ rule: 'day-map', from: text, to: mapped });
      return { text: mapped, applied, kind: 'day', unknownPreserved: false };
    }

    // 3. Roman numeral guard (Mini Project-11 -> Mini Project-II, Mathematics-1 -> Mathematics-I)
    const romanFixed = text.replace(/\b(Mini\s*Project|Project|Mathematics|Maths|Physics|Chemistry|Graphics|Mechanics|Workshop|Lab)\s*[-–]?\s*(111|11|1)\b/gi, (m, base, num) => {
      const rep = num === '111' ? 'III' : (num === '11' ? 'II' : 'I');
      applied.push({ rule: 'roman-numeral', from: m, to: `${base}-${rep}` });
      return `${base}-${rep}`;
    });
    text = romanFixed;

    // 4. Known confusable token table (guarded by knownSubjects or break/day role)
    const upper = text.toUpperCase();
    const knownSet = new Set((context.knownSubjects || []).map((k) => String(k || '').toUpperCase()));
    if (ACADEMIC_CONFUSABLES[upper]) {
      const cand = ACADEMIC_CONFUSABLES[upper];
      const isRole = ['MONDAY', 'TUESDAY', 'SATURDAY', 'SUNDAY', 'LUNCH'].includes(cand);
      if (isRole || !knownSet.size || knownSet.has(cand)) {
        applied.push({ rule: 'confusable-guard', from: text, to: cand });
        text = cand;
      }
    }

    // 5. Dot-separated / O-confusable time guard
    if (/[\dOoIl][.:][0-5OoIl][\dOoIl]/i.test(text) && text.length <= 20) {
      const parts = text.split(/(?:\s*[-–]\s*|\s+to\s+)/i);
      if (parts.length === 2) {
        const t1 = normalizeAcademicTime(parts[0]);
        const t2 = normalizeAcademicTime(parts[1]);
        if (t1 && t2) {
          applied.push({ rule: 'time-range', from: text, to: `${t1}-${t2}` });
          text = `${t1}-${t2}`;
        }
      } else {
        const t1 = normalizeAcademicTime(text);
        if (t1) {
          applied.push({ rule: 'time-single', from: text, to: t1 });
          text = t1;
        }
      }
    }

    // 6. Date confusable guard (12-O1-2027 -> 2027-01-12)
    if (/^\d{1,2}[-/.][0-9OoIl]{1,2}[-/.]20\d{2}$/.test(text)) {
      const iso = normalizeAcademicDate(text);
      if (iso) {
        applied.push({ rule: 'date-guard', from: text, to: iso });
        text = iso;
      }
    }

    // 7. Unknown unfamiliar subject preservation: NEVER silently replace an unfamiliar course
    const unknownPreserved = knownSet.size > 0 && !knownSet.has(text.toUpperCase()) && applied.length === 0;
    return { text, applied, unknownPreserved };
  }

  // Stage 04+: Complex & Transposed Table Matrix Parser (days as rows OR columns, merged labs, split batches, Week A/B)
  function parseTransposedOrComplexGrid(matrix, opts = {}) {
    if (!Array.isArray(matrix) || matrix.length < 2) return { slots: [], orientation: 'unknown', mergedCount: 0, splitBatchCount: 0 };
    const headerRow = matrix[0] || [];
    const firstCol = matrix.map((r) => (r && r[0]) || '');
    const isDayStr = (s) => {
      const k = String(s || '').trim().toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, '');
      return Boolean(DAY_MAP[k]);
    };
    const normDay = (s) => {
      const k = String(s || '').trim().toLowerCase().replace(/[^a-z0-9\u0900-\u097F]/g, '');
      return DAY_MAP[k] || '';
    };
    const parseTimeCell = (s) => {
      const parts = String(s || '').split(/(?:\s*[-–]\s*|\s+to\s+)/i);
      if (parts.length >= 2) {
        const st = normalizeAcademicTime(parts[0]);
        const en = normalizeAcademicTime(parts[1]);
        if (st && en) return { start: st, end: en };
      }
      return null;
    };

    const daysInRow0 = headerRow.filter(isDayStr).length;
    const daysInCol0 = firstCol.filter(isDayStr).length;
    const orientation = daysInRow0 > daysInCol0 ? 'transposed-days-as-columns' : 'standard-days-as-rows';

    const rawSlots = [];
    let splitBatchCount = 0;

    const emitCell = (day, start, end, cellText, rIdx, cIdx) => {
      const raw = String(cellText || '').trim();
      if (!raw || IGNORE_CELL_REGEX.test(raw)) return;
      // Split-batch detection: e.g. "B1: DSA Lab / B2: DBMS Lab"
      const batchParts = raw.split(/\s*[\/;|]\s*(?=B[1-4]\s*[:\-])/i);
      const segments = batchParts.length > 1 ? batchParts : [raw];
      if (segments.length > 1) splitBatchCount += segments.length;

      for (const seg of segments) {
        const bm = seg.match(/^(B[1-4])\s*[:\-]\s*(.+)$/i);
        const batch = bm ? bm[1].toUpperCase() : '';
        const body = bm ? bm[2].trim() : seg;
        const wkM = body.match(/\bWeek\s*([AB])\b/i);
        const weekParity = wkM ? wkM[1].toUpperCase() : 'all';
        const cleanBody = body.replace(/\bWeek\s*[AB]\b/ig, '').trim();
        const corr = applyAcademicCorrections(cleanBody, opts);
        const isLab = LAB_REGEX.test(corr.text) || Boolean(batch);
        rawSlots.push({
          slotId: `grid_${day}_${start.replace(':', '')}_${batch || 'all'}_${rIdx}_${cIdx}`,
          day,
          start,
          end,
          subjectId: corr.text,
          subjectName: corr.text,
          type: isBreakSubject(corr.text) ? 'break' : (isLab ? 'lab' : 'theory'),
          batch,
          weekParity,
          rawEvidence: raw,
          sourceCell: { row: rIdx, col: cIdx },
          confidence: opts.baseConfidence ?? 92
        });
      }
    };

    if (orientation === 'standard-days-as-rows') {
      const colTimes = headerRow.map(parseTimeCell);
      for (let r = 1; r < matrix.length; r++) {
        const day = normDay(matrix[r][0]);
        if (!day) continue;
        for (let c = 1; c < matrix[r].length; c++) {
          const tm = colTimes[c];
          if (!tm) continue;
          emitCell(day, tm.start, tm.end, matrix[r][c], r, c);
        }
      }
    } else {
      const colDays = headerRow.map(normDay);
      for (let r = 1; r < matrix.length; r++) {
        const tm = parseTimeCell(matrix[r][0]);
        if (!tm) continue;
        for (let c = 1; c < matrix[r].length; c++) {
          const day = colDays[c];
          if (!day) continue;
          emitCell(day, tm.start, tm.end, matrix[r][c], r, c);
        }
      }
    }

    // Merge consecutive identical lab slots on the same day + batch
    const merged = [];
    let mergedCount = 0;
    const byKey = [...rawSlots].sort((a, b) => (a.day + a.batch + a.start).localeCompare(b.day + b.batch + b.start));
    for (const sl of byKey) {
      const prev = merged[merged.length - 1];
      if (prev && prev.day === sl.day && prev.batch === sl.batch && prev.subjectId === sl.subjectId && prev.type === 'lab' && sl.type === 'lab' && prev.end === sl.start) {
        prev.end = sl.end;
        prev._mergedLab = true;
        mergedCount++;
      } else {
        merged.push(sl);
      }
    }
    return { slots: merged, orientation, mergedCount, splitBatchCount };
  }

  // Stage 07: Structural Validation, Confidence Banding & Routine Diff Preview (Import Contract)
  function validateScannerDraft(draftSlots, currentRoutine = [], context = {}) {
    const validated = [];
    const rejected = [];
    const conflicts = [];
    const seenKeys = new Set();

    for (const raw of (Array.isArray(draftSlots) ? draftSlots : [])) {
      const issues = [];
      const day = DAY_MAP[String(raw.day || '').toLowerCase()] || raw.day || '';
      const start = normalizeAcademicTime(raw.start) || raw.start || '';
      const end = normalizeAcademicTime(raw.end) || raw.end || '';
      const subjectId = String(raw.subjectId || raw.subjectName || '').trim();

      if (!DAY_LIST.includes(day)) issues.push('invalid-day');
      if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) issues.push('invalid-time');
      else if (toMinsSafe(end) <= toMinsSafe(start)) issues.push('reversed-time');
      if (!subjectId) issues.push('missing-subject');

      const dupKey = `${day}|${start}|${end}|${subjectId.toUpperCase()}|${raw.batch || ''}|${raw.weekParity || 'all'}`;
      if (seenKeys.has(dupKey)) issues.push('duplicate-slot');
      seenKeys.add(dupKey);

      // Overlap check against already validated regular slots (distinguishing split batches & Week A/B)
      if (!issues.length && raw.type !== 'break') {
        const sA = toMinsSafe(start), eA = toMinsSafe(end);
        for (const prev of validated) {
          if (prev.day !== day || prev.type === 'break') continue;
          if (raw.batch && prev.batch && raw.batch !== prev.batch) continue;
          if (raw.weekParity && prev.weekParity && raw.weekParity !== 'all' && prev.weekParity !== 'all' && raw.weekParity !== prev.weekParity) continue;
          const sB = toMinsSafe(prev.start), eB = toMinsSafe(prev.end);
          if (sA < eB && sB < eA) {
            issues.push(`overlap:${prev.subjectId}`);
            conflicts.push({ slot: subjectId, conflictsWith: prev.subjectId, day, start, end });
          }
        }
      }

      const rawConf = Math.max(0, Math.min(100, Number(raw.confidence ?? 85)));
      // Semantic & structural checks ALWAYS override raw OCR score (Spec Page 8)
      const effectiveConf = issues.length ? Math.min(rawConf, 55) : rawConf;
      const band = effectiveConf >= 90 ? 'high' : (effectiveConf >= 70 ? 'verify' : 'low');

      const entry = {
        ...raw,
        day, start, end, subjectId,
        subjectName: raw.subjectName || subjectId,
        confidence: effectiveConf,
        confidenceBand: band,
        issues,
        needsReview: band !== 'high' || issues.length > 0
      };

      if (issues.includes('invalid-day') || issues.includes('invalid-time') || issues.includes('reversed-time') || issues.includes('missing-subject') || issues.includes('duplicate-slot')) {
        rejected.push(entry);
      } else {
        validated.push(entry);
      }
    }

    const diff = diffRoutineDraft(validated, currentRoutine);
    return {
      ok: rejected.length === 0 && conflicts.length === 0 && validated.length > 0,
      validatedSlots: validated,
      rejectedSlots: rejected,
      conflicts,
      diff,
      confidenceSummary: {
        high: validated.filter((s) => s.confidenceBand === 'high').length,
        verify: validated.filter((s) => s.confidenceBand === 'verify').length,
        low: validated.filter((s) => s.confidenceBand === 'low').length + rejected.length
      },
      requiresConfirmation: true // Import contract: never auto-commit without explicit user confirmation
    };
  }

  function diffRoutineDraft(draftSlots, currentRoutine = []) {
    const cur = Array.isArray(currentRoutine) ? currentRoutine : [];
    const curBySig = new Map();
    for (const c of cur) {
      curBySig.set(`${c.day}|${c.start}|${c.end}`, c);
    }
    const added = [], modified = [], unchanged = [], preservedLectureIds = [];
    const matchedCurIds = new Set();

    for (const d of (Array.isArray(draftSlots) ? draftSlots : [])) {
      const sig = `${d.day}|${d.start}|${d.end}`;
      const match = curBySig.get(sig);
      if (match) {
        matchedCurIds.add(match.slotId);
        // Preserve stable lecture ID so historical attendance stays intact!
        d.slotId = match.slotId;
        preservedLectureIds.push(match.slotId);
        if (String(match.subjectId || '').toUpperCase() === String(d.subjectId || '').toUpperCase() && match.type === d.type) {
          unchanged.push(d);
        } else {
          modified.push({ before: match, after: d });
        }
      } else {
        added.push(d);
      }
    }
    const removed = cur.filter((c) => !matchedCurIds.has(c.slotId));
    return { added, modified, unchanged, removed, preservedLectureIds };
  }

  // Stage 08: Scoped Local Learning Loop (Aliases + Template Geometry — Zero Cross-Department Leakage)
  const SCOPED_ALIAS_KEY = 'bnkbud_scoped_aliases_v1';
  const SCOPED_TEMPLATE_KEY = 'bnkbud_scan_templates_v1';
  const memAliasStore = {};
  const memTemplateStore = {};

  function _readStore(key, memFallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        return raw ? JSON.parse(raw) : {};
      }
    } catch (_) {}
    return memFallback;
  }
  function _writeStore(key, obj, memFallback) {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(obj));
    } catch (_) {}
    Object.keys(memFallback).forEach((k) => delete memFallback[k]);
    Object.assign(memFallback, obj);
  }

  function makeScopeKey(profile = {}) {
    const dept = normDeptCode(profile.department || profile.dept || 'GEN') || 'GEN';
    const year = normYearCode(profile.year || 'ALL') || 'ALL';
    const div = normDivCode(profile.division || profile.div || 'ALL') || 'ALL';
    const sem = String(profile.semester || 'CUR').toUpperCase().replace(/[^A-Z0-9]/g, '') || 'CUR';
    return `${dept}|${year}|${div}|${sem}`;
  }

  function saveScopedAlias(rawText, confirmedSubject, scopeKey) {
    const sk = String(scopeKey || 'GEN|ALL|ALL|CUR');
    const rk = String(rawText || '').trim().toUpperCase();
    const val = String(confirmedSubject || '').trim();
    if (!rk || !val) return null;
    const all = _readStore(SCOPED_ALIAS_KEY, memAliasStore);
    if (!all[sk]) all[sk] = {};
    const prev = all[sk][rk];
    all[sk][rk] = {
      from: rk,
      to: val,
      confirmations: (prev ? prev.confirmations : 0) + 1,
      enabled: true,
      updatedAt: new Date().toISOString()
    };
    _writeStore(SCOPED_ALIAS_KEY, all, memAliasStore);
    return all[sk][rk];
  }

  function resolveScopedAlias(rawText, scopeKey) {
    if (!scopeKey) return null;
    const rk = String(rawText || '').trim().toUpperCase();
    const all = _readStore(SCOPED_ALIAS_KEY, memAliasStore);
    const hit = all[scopeKey] && all[scopeKey][rk];
    return (hit && hit.enabled !== false) ? hit.to : null;
  }

  function listScopedAliases(scopeKey) {
    const all = _readStore(SCOPED_ALIAS_KEY, memAliasStore);
    return Object.values((scopeKey && all[scopeKey]) || {});
  }

  function resetScopedAliases(scopeKey) {
    const all = _readStore(SCOPED_ALIAS_KEY, memAliasStore);
    if (scopeKey) delete all[scopeKey];
    else Object.keys(all).forEach((k) => delete all[k]);
    _writeStore(SCOPED_ALIAS_KEY, all, memAliasStore);
    return true;
  }

  function saveLearnedTemplate(scopeKey, templateMeta) {
    const sk = String(scopeKey || 'GEN|ALL|ALL|CUR');
    const all = _readStore(SCOPED_TEMPLATE_KEY, memTemplateStore);
    all[sk] = { ...templateMeta, scopeKey: sk, savedAt: new Date().toISOString() };
    _writeStore(SCOPED_TEMPLATE_KEY, all, memTemplateStore);
    return all[sk];
  }

  function getLearnedTemplate(scopeKey) {
    const all = _readStore(SCOPED_TEMPLATE_KEY, memTemplateStore);
    return (scopeKey && all[scopeKey]) || null;
  }

  // Stage 09: Unified Smart Scan Entry Point (9-Stage Traceable Pipeline)
  async function smartScanDocument(file, options = {}) {
    const t0 = Date.now();
    const myGen = ++activeScanGen;
    const mode = SCAN_MODES[options.mode] ? options.mode : 'smart';
    const docType = options.docType || 'auto';
    const stages = [];

    // Stage 01: Classify
    const cls = classifyScanInput(file, options.headerBytes);
    stages.push({ stage: '01_classify', ok: cls.valid, detail: cls });
    if (!cls.valid) {
      return {
        ok: false, cancelled: false, mode, inputClass: cls.inputClass,
        stages, warnings: [cls.reason], draftSlots: [], timingMs: Date.now() - t0
      };
    }

    // Check cancellation
    if (myGen !== activeScanGen) {
      return { ok: false, cancelled: true, mode, stages, warnings: ['Scan cancelled by user'], draftSlots: [], timingMs: Date.now() - t0 };
    }

    // Route digital academic calendar or mixed syllabus PDFs directly to native PDF parser
    if (docType === 'calendar' || cls.inputClass === 'academic-calendar-pdf') {
      const calRes = await scanAcademicCalendarPDF(file, options);
      stages.push({ stage: '05_native_pdf_calendar', ok: true, detail: { holidays: (calRes.holidays || []).length } });
      return { ok: true, cancelled: false, mode, inputClass: cls.inputClass, docType: 'calendar', stages, result: calRes, timingMs: Date.now() - t0 };
    }
    if (docType === 'syllabus' || cls.inputClass === 'syllabus-pdf') {
      const sylRes = await scanMixedSyllabusPDF(file, options.profile || {}, options.routineSubjects || []);
      stages.push({ stage: '05_native_pdf_syllabus', ok: true, detail: { subjects: (sylRes.subjects || []).length } });
      return { ok: true, cancelled: false, mode, inputClass: cls.inputClass, docType: 'syllabus', stages, result: sylRes, timingMs: Date.now() - t0 };
    }

    // Image / Timetable OCR path
    const ocrRes = await scanTimetablePhoto(file, options.onProgress);
    if (myGen !== activeScanGen) {
      return { ok: false, cancelled: true, mode, stages, warnings: ['Scan cancelled by user'], draftSlots: [], timingMs: Date.now() - t0 };
    }
    const rawSlots = (ocrRes && ocrRes.parsedSlots) || [];
    stages.push({ stage: '05_recognition', ok: rawSlots.length > 0, detail: { method: ocrRes && ocrRes.method, count: rawSlots.length } });

    const scopeKey = options.scopeKey || makeScopeKey(options.profile || {});
    const corrected = rawSlots.map((sl) => {
      const c = applyAcademicCorrections(sl.subjectId, { scopeKey, knownSubjects: options.knownSubjects || [] });
      return { ...sl, subjectId: c.text || sl.subjectId, subjectName: c.text || sl.subjectName, corrections: c.applied };
    });
    stages.push({ stage: '06_interpretation', ok: true, detail: { correctedCount: corrected.length } });

    const validation = validateScannerDraft(corrected, options.currentRoutine || [], { scopeKey });
    stages.push({ stage: '07_validation', ok: validation.ok, detail: validation.confidenceSummary });

    return {
      ok: validation.validatedSlots.length > 0,
      cancelled: false,
      mode,
      inputClass: cls.inputClass,
      docType: docType === 'auto' ? 'timetable' : docType,
      stages,
      rawText: (ocrRes && ocrRes.rawText) || '',
      draftSlots: validation.validatedSlots,
      rejectedSlots: validation.rejectedSlots,
      conflicts: validation.conflicts,
      diff: validation.diff,
      confidenceSummary: validation.confidenceSummary,
      requiresConfirmation: true,
      timingMs: Date.now() - t0
    };
  }


  /* =========================================================================
   * SMART COLLEGE NOTICE PARSER & WHATSAPP/PDF/PHOTO READER (v3.7.0)
   * ========================================================================= */
  function addDaysISO(baseISO, delta) {
    const dt = new Date((baseISO || new Date().toISOString().slice(0, 10)) + 'T00:00:00');
    if (Number.isNaN(dt.getTime())) return new Date().toISOString().slice(0, 10);
    dt.setDate(dt.getDate() + delta);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function nextWeekdayISO(baseISO, targetDow) {
    const dt = new Date((baseISO || new Date().toISOString().slice(0, 10)) + 'T00:00:00');
    if (Number.isNaN(dt.getTime())) return baseISO;
    const cur = dt.getDay();
    let diff = (targetDow - cur + 7) % 7;
    if (diff === 0) diff = 7;
    dt.setDate(dt.getDate() + diff);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function parseCollegeNotice(rawText, ctx = {}) {
    const text = String(rawText || '').replace(/\r/g, '').trim();
    const todayISO = ctx.todayISO || new Date().toISOString().slice(0, 10);
    const knownSubjects = Array.isArray(ctx.knownSubjects) ? ctx.knownSubjects.filter(Boolean) : [];
    const low = text.toLowerCase();

    // 1. Extract explicit + relative dates
    const dateSet = new Set();
    try {
      const parsedDates = extractDatesFromText(text) || [];
      parsedDates.forEach((d) => { if (/^\d{4}-\d{2}-\d{2}$/.test(d)) dateSet.add(d); });
    } catch (_) {}

    if (/\b(day after tomorrow|parso)\b/i.test(low)) dateSet.add(addDaysISO(todayISO, 2));
    else if (/\b(tomorrow|tmrw|kal)\b/i.test(low)) dateSet.add(addDaysISO(todayISO, 1));
    if (/\b(today|aaj|this morning|this afternoon)\b/i.test(low)) dateSet.add(todayISO);

    if (dateSet.size === 0) {
      const dowMap = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
      const wm = low.match(/\b(?:on|this|next)?\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i);
      if (wm) {
        const target = dowMap[wm[1].toLowerCase()];
        if (target !== undefined) dateSet.add(nextWeekdayISO(todayISO, target));
      }
    }

    const dates = Array.from(dateSet).sort();
    const primaryDate = dates[0] || todayISO;

    // 2. Match known subjects mentioned in the notice
    const matchedSubjects = [];
    knownSubjects.forEach((sub) => {
      const clean = String(sub).trim();
      if (!clean) return;
      const escSub = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp(`(^|[^a-z0-9])${escSub}($|[^a-z0-9])`, 'i');
      if (rx.test(text)) matchedSubjects.push(clean);
    });

    // 3. Extract optional time range
    let timeRange = null;
    try {
      const tr = extractTimeRangeFromText(text);
      if (tr && tr.start && tr.end) timeRange = tr;
    } catch (_) {}
    if (!timeRange) {
      const tm = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
      if (tm) {
        let hh = parseInt(tm[1], 10);
        const mm = parseInt(tm[2] || '0', 10);
        const ap = tm[3].toLowerCase();
        if (ap === 'pm' && hh < 12) hh += 12;
        if (ap === 'am' && hh === 12) hh = 0;
        const start = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        const endH = Math.min(23, hh + 1);
        const end = `${String(endH).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        timeRange = { start, end };
      }
    }

    // 4. Check if notice contains multi-row timetable update
    let parsedSlots = [];
    try {
      const slots = parseOcrTextToSlots(text) || [];
      if (slots.length >= 2) parsedSlots = slots;
    } catch (_) {}

    // 5. Classify notice category & build auto-schedule action
    const isExam = /\b(exam|examination|unit\s*test|ut[-\s]?[12]|mid\s*[-]?\s*term|mid\s*sem|end\s*[-]?\s*term|end\s*sem|practical\s*exam|oral|viva|ese|ise|cie)\b/i.test(low);
    const isClassOff = /\b(holiday|no\s+class|no\s+lecture|classes?\s+(?:is\s+|are\s+)?(?:off|suspended|cancelled|canceled|closed)|lectures?\s+(?:is\s+|are\s+)?(?:off|suspended|cancelled|canceled)|college\s+closed|declared\s+(?:a\s+)?holiday|rain\s+holiday|bandh|off\s+today|off\s+tomorrow|cancelled\s+today|cancelled\s+tomorrow)\b/i.test(low);
    const isTimetable = parsedSlots.length >= 2 || /\b(updated\s+time\s*table|revised\s+time\s*table|new\s+time\s*table|extra\s+(?:[a-z0-9&/+-]+\s+){0,2}(?:class|lecture|session|lab)|makeup\s+class|make-up\s+class|rescheduled|shifted\s+to|substitute)\b/i.test(low);
    const isWholeDayOff = /\b(holiday|college\s+closed|all\s+classes|all\s+lectures|no\s+regular\s+classes|rain\s+holiday|bandh|declared\s+off|classes\s+suspended)\b/i.test(low);

    // Clean short title (first meaningful line, max 64 chars)
    const firstLine = (text.split(/\n+/).map((l) => l.trim()).find((l) => l.length >= 4) || 'College Notice').replace(/^[*_~\s•-]+|[*_~\s]+$/g, '');
    const title = firstLine.length > 64 ? firstLine.slice(0, 61).trim() + '…' : firstLine;

    let category = 'general';
    let categoryLabel = 'Notice';
    let action = {
      kind: 'save_only',
      dates: dates.length ? dates : [primaryDate],
      summary: `Save to Notices on ${primaryDate}`
    };

    if (isTimetable && parsedSlots.length >= 2) {
      category = 'timetable_update';
      categoryLabel = 'Timetable';
      action = {
        kind: 'update_timetable',
        slots: parsedSlots,
        dates: dates.length ? dates : [primaryDate],
        summary: `Import ${parsedSlots.length} updated timetable slots`
      };
    } else if (isExam) {
      category = 'exam_dates';
      categoryLabel = 'Exam';
      let examType = 'Unit Test';
      if (/\b(end\s*[-]?\s*term|end\s*sem|ese|final\s+exam)\b/i.test(low)) examType = 'End Term';
      else if (/\b(mid\s*[-]?\s*term|mid\s*sem|ise)\b/i.test(low)) examType = 'Mid Term';
      else if (/\b(practical|viva|oral)\b/i.test(low)) examType = 'Custom';
      const examDates = dates.length ? dates : [primaryDate];
      action = {
        kind: 'add_exam_block',
        name: title,
        examType,
        dates: examDates,
        summary: `Add ${examType} exam block (${examDates.length} date${examDates.length === 1 ? '' : 's'}) & mark classes off`
      };
    } else if (isClassOff) {
      category = 'class_off';
      categoryLabel = 'Class Off';
      const offDates = dates.length ? dates : [primaryDate];
      if (matchedSubjects.length > 0 && !isWholeDayOff) {
        action = {
          kind: 'cancel_subjects',
          dates: offDates,
          subjects: matchedSubjects,
          summary: `Cancel ${matchedSubjects.join(', ')} on ${offDates.join(', ')}`
        };
      } else {
        action = {
          kind: 'add_holidays',
          dates: offDates,
          label: title,
          summary: `Mark ${offDates.join(', ')} as Holiday (classes off)`
        };
      }
    } else if (isTimetable) {
      category = 'timetable_update';
      categoryLabel = 'Timetable';
      const subId = matchedSubjects[0] || 'EXTRA';
      const st = (timeRange && timeRange.start) || '10:00';
      const en = (timeRange && timeRange.end) || '11:00';
      action = {
        kind: 'add_extra_class',
        date: primaryDate,
        subjectId: subId,
        start: st,
        end: en,
        summary: `Add extra/rescheduled ${subId} (${st}-${en}) on ${primaryDate}`
      };
    }

    return {
      id: 'ntc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      title,
      body: text,
      category,
      categoryLabel,
      dateISO: primaryDate,
      dates: dates.length ? dates : [primaryDate],
      matchedSubjects,
      timeRange,
      action,
      source: ctx.source || 'paste',
      fileName: ctx.fileName || '',
      createdAt: Date.now()
    };
  }

  async function extractNoticeTextFromFile(file, onProgress) {
    if (!file) throw new Error('No file provided.');
    const name = String(file.name || '').toLowerCase();
    const type = String(file.type || '').toLowerCase();
    if (type.startsWith('text/') || name.endsWith('.txt')) {
      return await file.text();
    }
    if (type === 'application/pdf' || name.endsWith('.pdf')) {
      if (onProgress) onProgress('Reading PDF notice…');
      const buf = await file.arrayBuffer();
      const streams = await decompressPdfStreams(buf);
      const pages = extractPdfPagesLayout(streams);
      const joined = (pages || []).map((p) => (p.lines || []).map((ln) => ln.text || '').join('\n')).join('\n\n').trim();
      if (joined) return joined;
      throw new Error('No readable text found in PDF (may be a scanned image PDF).');
    }
    if (type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(name)) {
      if (onProgress) onProgress('Running offline OCR on notice photo…');
      await loadTesseract();
      const res = await window.Tesseract.recognize(file, 'eng', {
        workerPath: './libs/worker.min.js',
        corePath: './libs',
        langPath: './libs'
      });
      return String((res && res.data && res.data.text) || '').trim();
    }
    throw new Error('Unsupported notice file. Use text, PDF, or image.');
  }

  return {
    canonicalizeSlots,
    preprocessTimetableImage,
    detectTableGrid,
    parseOcrWordsToSlots,
    parseOcrTextToSlots,
    scanTimetablePhoto,
    scanExamTimetablePhoto,
    scanAcademicCalendarPhoto,
    scanAcademicCalendarPDF,
    decompressPdfStreams,
    extractPdfPagesLayout,
    parseAcademicCalendarFromPages,
    getVerifiedAdypuCalendar,
    parseMixedSyllabusForProfile,
    scanMixedSyllabusPDF,
    normDeptCode,
    normYearCode,
    normDivCode,
    extractDatesFromText,
    scanQrImageFile,
    startQrCamera,
    stopQrCamera,
    LOCAL_OCR_ASSETS,
    SCAN_MODES,
    checkOfflineOcrReadiness,
    cancelActiveScan,
    classifyScanInput,
    analyzeImageQuality,
    preprocessImageAdaptive,
    releaseCanvas,
    rankOcrCandidates,
    normalizeAcademicTime,
    normalizeAcademicDate,
    applyAcademicCorrections,
    parseTransposedOrComplexGrid,
    validateScannerDraft,
    diffRoutineDraft,
    makeScopeKey,
    saveScopedAlias,
    resolveScopedAlias,
    listScopedAliases,
    resetScopedAliases,
    saveLearnedTemplate,
    getLearnedTemplate,
    smartScanDocument,
    parseCollegeNotice,
    extractNoticeTextFromFile,
    levenshtein,
    normalizeFuzzyKey,
    matchShortlistedSubject,
    applyGuideToSlots
  };
})();
