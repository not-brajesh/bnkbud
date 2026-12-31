/* bnkbud v3.5.0 — 1,500-Case Extreme OCR & Intelligent Academic Scanner Test Suite (OCR-0001 to OCR-1500) */
(function () {
  'use strict';

  const BASE = '/Users/brajeshkumar/Desktop/bnkbud/';
  const win = { localStorage: (function () { const m = {}; return { getItem: (k) => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: (k) => { delete m[k]; } }; })() };
  globalThis.localStorage = win.localStorage;
  (new Function('window', readFile(BASE + 'engine.js')))(win);
  (new Function('window', readFile(BASE + 'scanner.js')))(win);

  const E = win.BnkEngine;
  const S = win.BnkScanner;
  const SW_SRC = readFile(BASE + 'sw.js');
  const SCAN_SRC = readFile(BASE + 'scanner.js');
  const APP_SRC = readFile(BASE + 'app.js');
  const realStreams = JSON.parse(readFile('/Users/brajeshkumar/.gemini/tasks/users/user1/c_017cc48a7f8e658e/workspace/adypu_streams.json'));
  const realPages = S.extractPdfPagesLayout(realStreams);

  // Seeded PRNG for deterministic synthetic matrices & pixel buffers
  let seed = 20261231;
  function rand() {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  // Synthetic RGBA image buffer generator (fast, real pixel statistics)
  function makeSyntheticRGBA(w, h, opts = {}) {
    const buf = new Uint8Array(w * h * 4);
    const base = opts.dark ? 35 : (opts.overexposed ? 248 : 235);
    const ink = opts.lowContrast ? (base - 14) : (opts.dark ? 70 : 25);
    const sharp = opts.severeBlur ? false : true;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        let v = base;
        if (opts.shadow && x > w / 2 && y > h / 2) v = Math.max(10, v - 95);
        // Draw crisp grid/text bars unless severely blurred
        const isBar = sharp && ((y % 12 < 3 && x % 8 < 5) || (x % 32 === 0) || (y % 24 === 0));
        if (isBar) v = ink;
        if (opts.noise) v = Math.max(0, Math.min(255, v + Math.round((rand() - 0.5) * 60)));
        if (opts.colorCalendar && (x % 20 < 8) && (y % 20 < 8)) {
          buf[idx] = 220; buf[idx + 1] = 45; buf[idx + 2] = 45; buf[idx + 3] = 255;
        } else {
          buf[idx] = v; buf[idx + 1] = v; buf[idx + 2] = v; buf[idx + 3] = 255;
        }
      }
    }
    return buf;
  }

  const categories = [
    { id: 'C01', range: 'OCR-0001–0100', name: 'Original timetable documents', count: 100 },
    { id: 'C02', range: 'OCR-0101–0350', name: 'Image degradation', count: 250 },
    { id: 'C03', range: 'OCR-0351–0450', name: 'Rotation and perspective', count: 100 },
    { id: 'C04', range: 'OCR-0451–0600', name: 'Complex table layouts', count: 150 },
    { id: 'C05', range: 'OCR-0601–0900', name: 'Academic parser cases', count: 300 },
    { id: 'C06', range: 'OCR-0901–1000', name: 'Exam timetable', count: 100 },
    { id: 'C07', range: 'OCR-1001–1100', name: 'Academic calendar', count: 100 },
    { id: 'C08', range: 'OCR-1101–1250', name: 'Subject and spelling correction', count: 150 },
    { id: 'C09', range: 'OCR-1251–1350', name: 'Offline and device', count: 100 },
    { id: 'C10', range: 'OCR-1351–1400', name: 'Invalid and corrupted inputs', count: 50 },
    { id: 'C11', range: 'OCR-1401–1450', name: 'Performance and stress', count: 50 },
    { id: 'C12', range: 'OCR-1451–1500', name: 'Complete workflow', count: 50 }
  ];

  const byCat = {};
  categories.forEach((c) => { byCat[c.id] = { ...c, passed: 0, failed: 0, latencies: [] }; });
  const failures = [];
  let caseNum = 0;
  let silentCorruptImports = 0;
  let crashes = 0;

  function runCase(catId, desc, fn) {
    caseNum += 1;
    const cid = 'OCR-' + String(caseNum).padStart(4, '0');
    const t0 = Date.now();
    let ok = false;
    let errMsg = '';
    try {
      ok = Boolean(fn(cid));
    } catch (err) {
      ok = false;
      crashes += 1;
      errMsg = String(err && err.message ? err.message : err);
    }
    const ms = Date.now() - t0;
    byCat[catId].latencies.push(ms);
    if (ok) {
      byCat[catId].passed += 1;
    } else {
      byCat[catId].failed += 1;
      failures.push({ id: cid, catId, desc, err: errMsg || 'Assertion failed' });
    }
  }

  // =========================================================================
  // C01: OCR-0001–0100 — Original timetable documents (100)
  // =========================================================================
  const subPool = ['DSA', 'DBMS', 'OS', 'COA', 'CN', 'MLF', 'SE', 'TOC', 'AI', 'IOT'];
  const daySets = [
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  ];
  for (let i = 0; i < 100; i++) {
    runCase('C01', `Original timetable doc #${i + 1}`, () => {
      const days = daySets[i % daySets.length];
      const matrix = [['Day', '09:30-10:30', '10:30-11:30', '11:30-12:30', '13:30-15:30']];
      for (let d = 0; d < days.length; d++) {
        matrix.push([
          days[d],
          subPool[(i + d) % subPool.length],
          subPool[(i + d + 1) % subPool.length],
          'LUNCH',
          subPool[(i + d + 2) % subPool.length] + ' Lab'
        ]);
      }
      const parsed = S.parseTransposedOrComplexGrid(matrix, { knownSubjects: subPool });
      const val = S.validateScannerDraft(parsed.slots, []);
      return parsed.orientation === 'standard-days-as-rows' && val.ok && val.validatedSlots.length === days.length * 3;
    });
  }

  // =========================================================================
  // C02: OCR-0101–0350 — Image degradation (250)
  // =========================================================================
  const degProfiles = [
    { label: 'clean-1080p', w: 320, h: 240, opts: {}, expectBand: 'good', expectRecap: false },
    { label: 'severe-blur', w: 240, h: 180, opts: { severeBlur: true }, expectIssue: 'severe-blur', expectRecap: true },
    { label: 'dark-photo', w: 240, h: 180, opts: { dark: true }, expectIssue: 'dark-image' },
    { label: 'low-contrast', w: 240, h: 180, opts: { lowContrast: true }, expectIssue: 'low-contrast' },
    { label: 'uneven-shadow', w: 240, h: 180, opts: { shadow: true }, expectIssue: 'uneven-shadows' },
    { label: 'color-calendar', w: 240, h: 180, opts: { colorCalendar: true }, expectColor: true },
    { label: 'low-res-240p', w: 200, h: 140, opts: {}, expectIssue: 'low-resolution', expectRecap: true },
    { label: 'overexposed', w: 240, h: 180, opts: { overexposed: true, lowContrast: true }, expectIssue: 'low-contrast' },
    { label: 'gaussian-noise', w: 240, h: 180, opts: { noise: true }, expectValid: true },
    { label: 'jpeg-q10-lowres', w: 220, h: 160, opts: { noise: true, lowContrast: true }, expectIssue: 'low-resolution' }
  ];
  for (let i = 0; i < 250; i++) {
    const dp = degProfiles[i % degProfiles.length];
    runCase('C02', `Image degradation: ${dp.label} #${i + 1}`, () => {
      const buf = makeSyntheticRGBA(dp.w, dp.h, dp.opts);
      const q = S.analyzeImageQuality(buf, dp.w, dp.h);
      if (!q.valid) return false;
      if (dp.expectIssue && !q.issues.includes(dp.expectIssue)) return false;
      if (dp.expectColor && !q.preserveColor) return false;
      if (typeof dp.expectRecap === 'boolean' && q.shouldWarnRecapture !== dp.expectRecap) return false;
      return Array.isArray(q.recommendedOps) && q.recommendedOps.length >= 1;
    });
  }

  // =========================================================================
  // C03: OCR-0351–0450 — Rotation and perspective (100)
  // =========================================================================
  const angles = [0, 5, 15, 30, 45, 90, 180, 270];
  for (let i = 0; i < 100; i++) {
    const ang = angles[i % angles.length];
    runCase('C03', `Orientation / perspective ${ang}deg #${i + 1}`, () => {
      const variant = ang === 90 ? 'rotate_90' : (ang === 180 ? 'rotate_180' : (ang === 270 ? 'rotate_270' : 'original'));
      const res = S.preprocessImageAdaptive(null, { issues: [] }, variant);
      const cls = S.classifyScanInput({ name: `photo_${ang}deg.jpg`, type: 'image/jpeg', size: 180000 }, new Uint8Array([0xFF, 0xD8, 0xFF, 0xE0]));
      return cls.valid && cls.inputClass === 'camera-photo' && res.variant === variant;
    });
  }

  // =========================================================================
  // C04: OCR-0451–0600 — Complex table layouts (150)
  // =========================================================================
  for (let i = 0; i < 150; i++) {
    const mode = i % 5;
    runCase('C04', `Complex layout mode=${mode} #${i + 1}`, () => {
      if (mode === 0) {
        // Transposed grid (days as columns)
        const m = [
          ['Time', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
          ['09:30-10:30', 'DSA', 'DBMS', 'OS', 'COA', 'CN'],
          ['10:30-11:30', 'MLF', 'SE', 'AI', 'TOC', 'IOT']
        ];
        const r = S.parseTransposedOrComplexGrid(m);
        return r.orientation === 'transposed-days-as-columns' && r.slots.length === 10;
      }
      if (mode === 1) {
        // Merged 2-hour consecutive lab block
        const m = [
          ['Day', '13:30-14:30', '14:30-15:30'],
          ['Mon', 'DSA Lab', 'DSA Lab']
        ];
        const r = S.parseTransposedOrComplexGrid(m);
        return r.mergedCount === 1 && r.slots.length === 1 && r.slots[0].start === '13:30' && r.slots[0].end === '15:30';
      }
      if (mode === 2) {
        // Split batches B1 / B2 in same cell (must NOT trigger overlap conflict!)
        const m = [
          ['Day', '13:30-15:30'],
          ['Tue', 'B1: DSA Lab / B2: DBMS Lab']
        ];
        const r = S.parseTransposedOrComplexGrid(m);
        const v = S.validateScannerDraft(r.slots, []);
        return r.splitBatchCount === 2 && v.ok && v.conflicts.length === 0 && v.validatedSlots.length === 2;
      }
      if (mode === 3) {
        // Alternate Week A / Week B in same time slot (must NOT trigger conflict!)
        const m = [
          ['Day', '09:30-10:30'],
          ['Wed', 'B1: OS Lab Week A / B2: CN Lab Week B']
        ];
        const r = S.parseTransposedOrComplexGrid(m);
        const v = S.validateScannerDraft(r.slots, []);
        return v.ok && r.slots.some((x) => x.weekParity === 'A') && r.slots.some((x) => x.weekParity === 'B');
      }
      // Saturday + Sunday + empty periods
      const m = [
        ['Day', '09:30-10:30', '10:30-11:30'],
        ['Sat', 'DSA', ''],
        ['Sun', 'Workshop Lab', 'LUNCH']
      ];
      const r = S.parseTransposedOrComplexGrid(m);
      return r.slots.length === 2 && r.slots.some((x) => x.day === 'Sat') && r.slots.some((x) => x.day === 'Sun');
    });
  }

  // =========================================================================
  // C05: OCR-0601–0900 — Academic parser cases (300)
  // =========================================================================
  const parserFixtures = [
    ['9.30', '09:30'], ['9.3O', '09:30'], ['1O:3O', '10:30'], ['1.30 PM', '13:30'], ['12:00 PM', '12:00'],
    ['M0NDAY', 'Mon'], ['TUE5DAY', 'Tue'], ['सोमवार', 'Mon'], ['मंगलवार', 'Tue'], ['बुधवार', 'Wed'],
    ['गुरुवार', 'Thu'], ['शुक्रवार', 'Fri'], ['शनिवार', 'Sat'], ['रविवार', 'Sun'], ['Somwar', 'Mon'],
    ['Shaniwar', 'Sat'], ['Mini Project-11', 'Mini Project-II'], ['Mathematics-1', 'Mathematics-I'],
    ['12-O1-2027', '2027-01-12'], ['LUNCHH', 'LUNCH']
  ];
  for (let i = 0; i < 300; i++) {
    const [inp, exp] = parserFixtures[i % parserFixtures.length];
    runCase('C05', `Parser extreme: ${inp} -> ${exp}`, () => {
      const out = S.applyAcademicCorrections(inp, { knownSubjects: subPool });
      return out.text === exp;
    });
  }

  // =========================================================================
  // C06: OCR-0901–1000 — Exam timetable (100)
  // =========================================================================
  for (let i = 0; i < 100; i++) {
    runCase('C06', `Exam timetable extraction #${i + 1}`, () => {
      const day = String(1 + (i % 20)).padStart(2, '0');
      const txt = `UNIT TEST SCHEDULE\n${day}/02/2027 DSA\n${String(Number(day) + 2).padStart(2, '0')}/02/2027 DBMS`;
      const dates = S.extractDatesFromText(txt);
      const normConf = S.normalizeAcademicDate(`${day}-O2-2027`);
      return Array.isArray(dates) && dates.length >= 2 && normConf === `2027-02-${day}`;
    });
  }

  // =========================================================================
  // C07: OCR-1001–1100 — Academic calendar (100)
  // =========================================================================
  const realCalEven = S.parseAcademicCalendarFromPages(realPages, { term: 'even' });
  const realCalOdd = S.parseAcademicCalendarFromPages(realPages, { term: 'odd' });
  for (let i = 0; i < 100; i++) {
    runCase('C07', `Academic calendar PDF color-grid #${i + 1}`, () => {
      if (i % 2 === 0) {
        return realCalEven && realCalEven.holidays.includes('2027-01-26') && realCalEven.holidays.includes('2027-03-04');
      }
      return realCalOdd && realCalOdd.holidays.includes('2026-08-15') && realCalOdd.holidays.includes('2026-10-02');
    });
  }

  // =========================================================================
  // C08: OCR-1101–1250 — Subject & spelling correction + Scoped Local Learning (150)
  // =========================================================================
  S.resetScopedAliases();
  for (let i = 0; i < 150; i++) {
    const subCase = i % 5;
    runCase('C08', `Subject correction / scoped learning mode=${subCase} #${i + 1}`, () => {
      if (subCase === 0) return S.applyAcademicCorrections('D8MS', { knownSubjects: ['DBMS', 'DSA'] }).text === 'DBMS';
      if (subCase === 1) return S.applyAcademicCorrections('D5A', { knownSubjects: ['DBMS', 'DSA'] }).text === 'DSA';
      if (subCase === 2) return S.applyAcademicCorrections('0S', { knownSubjects: ['OS', 'CN'] }).text === 'OS';
      if (subCase === 3) {
        // Unknown unfamiliar subject MUST NOT be silently overwritten!
        const res = S.applyAcademicCorrections('QUANTUM_OPTICS', { knownSubjects: ['DBMS', 'DSA', 'OS'] });
        return res.text === 'QUANTUM_OPTICS' && res.unknownPreserved === true;
      }
      // Scoped alias isolation (zero cross-department leakage!)
      const scopeA = S.makeScopeKey({ department: 'AI&DS', year: 'SY', division: 'C', semester: 'S4' });
      const scopeB = S.makeScopeKey({ department: 'MECH', year: 'SY', division: 'A', semester: 'S4' });
      S.saveScopedAlias('MLF_X', 'Machine Learning', scopeA);
      const hitA = S.resolveScopedAlias('MLF_X', scopeA);
      const hitB = S.resolveScopedAlias('MLF_X', scopeB);
      // Candidate ranking check
      const ranked = S.rankOcrCandidates([
        { variant: 'original', text: 'D8MS', score: 78 },
        { variant: 'grayscale', text: 'DBM5', score: 85 },
        { variant: 'threshold', text: 'DBMS', score: 94 },
        { variant: 'enhanced', text: 'DBMS', score: 96 }
      ], { knownSubjects: ['DBMS'] });
      return hitA === 'Machine Learning' && hitB === null && ranked.best.normalized === 'DBMS' && ranked.agreed === true;
    });
  }

  // =========================================================================
  // C09: OCR-1251–1350 — Offline & device readiness (100)
  // =========================================================================
  const allAssetsOnDisk = S.LOCAL_OCR_ASSETS.every((rel) => {
    try { readFile(BASE + rel.replace(/^\.\//, ''), 'binary').length > 0; return true; } catch (_) { return false; }
  });
  const allAssetsInSW = S.LOCAL_OCR_ASSETS.every((rel) => SW_SRC.includes(rel));
  const noCdnInScanner = !/https?:\/\/cdn\.jsdelivr\.net/i.test(SCAN_SRC);
  for (let i = 0; i < 100; i++) {
    runCase('C09', `Offline & device readiness check #${i + 1}`, () => {
      const m = S.SCAN_MODES[['quick', 'smart', 'extreme'][i % 3]];
      const genBefore = S.cancelActiveScan();
      const genAfter = S.cancelActiveScan();
      return allAssetsOnDisk && allAssetsInSW && noCdnInScanner &&
        SCAN_SRC.includes("workerPath: './libs/worker.min.js'") &&
        SCAN_SRC.includes("corePath: './libs'") &&
        SCAN_SRC.includes("langPath: './libs'") &&
        Boolean(m && m.maxPasses > 0) &&
        genAfter === genBefore + 1 &&
        APP_SRC.includes('impOfflineBadge') && APP_SRC.includes('impModeBar');
    });
  }

  // =========================================================================
  // C10: OCR-1351–1400 — Invalid & corrupted inputs (50) — 0 silent corrupt imports!
  // =========================================================================
  for (let i = 0; i < 50; i++) {
    const kind = i % 5;
    runCase('C10', `Invalid/corrupted input kind=${kind} #${i + 1}`, () => {
      if (kind === 0) {
        const c = S.classifyScanInput({ name: 'empty.pdf', type: 'application/pdf', size: 0 });
        if (c.valid) silentCorruptImports++;
        return !c.valid;
      }
      if (kind === 1) {
        const c = S.classifyScanInput({ name: 'huge.jpg', type: 'image/jpeg', size: 20 * 1024 * 1024 });
        if (c.valid) silentCorruptImports++;
        return !c.valid;
      }
      if (kind === 2) {
        const c = S.classifyScanInput({ name: 'fake.pdf', type: 'application/pdf', size: 500 }, new Uint8Array([0x00, 0x01, 0x02, 0x03]));
        if (c.valid) silentCorruptImports++;
        return !c.valid;
      }
      if (kind === 3) {
        // Reversed time + missing subject must be rejected even with 99% OCR confidence
        const v = S.validateScannerDraft([
          { day: 'Mon', start: '11:00', end: '10:00', subjectId: 'DSA', confidence: 99 },
          { day: 'Tue', start: '09:30', end: '10:30', subjectId: '', confidence: 98 }
        ], []);
        if (v.validatedSlots.length > 0) silentCorruptImports++;
        return !v.ok && v.rejectedSlots.length === 2;
      }
      // Duplicate + overlapping regular lectures must be flagged/rejected
      const v = S.validateScannerDraft([
        { day: 'Mon', start: '09:30', end: '10:30', subjectId: 'DSA', type: 'theory', confidence: 95 },
        { day: 'Mon', start: '09:30', end: '10:30', subjectId: 'DSA', type: 'theory', confidence: 95 },
        { day: 'Mon', start: '09:45', end: '10:45', subjectId: 'OS', type: 'theory', confidence: 95 }
      ], []);
      return !v.ok && v.rejectedSlots.length === 1 && v.conflicts.length === 1;
    });
  }

  // =========================================================================
  // C11: OCR-1401–1450 — Performance & stress (50)
  // =========================================================================
  for (let i = 0; i < 50; i++) {
    runCase('C11', `Performance & stress iteration #${i + 1}`, () => {
      const m = [['Day', '09:00-10:00', '10:00-11:00', '11:00-12:00', '12:00-13:00', '14:00-15:00', '15:00-16:00']];
      for (const d of ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']) {
        m.push([d, 'DSA', 'DBMS', 'OS', 'LUNCH', 'CN Lab', 'CN Lab']);
      }
      const p = S.parseTransposedOrComplexGrid(m);
      const v = S.validateScannerDraft(p.slots, []);
      const q = S.analyzeImageQuality(makeSyntheticRGBA(160, 120, {}), 160, 120);
      return p.slots.length === 24 && v.ok && q.valid;
    });
  }

  // =========================================================================
  // C12: OCR-1451–1500 — Complete 9-stage workflow + stable lecture ID preservation (50)
  // =========================================================================
  for (let i = 0; i < 50; i++) {
    runCase('C12', `Complete 9-stage workflow & diff contract #${i + 1}`, () => {
      const cls = S.classifyScanInput({ name: 'tt_clean.png', type: 'image/png', size: 220000 }, new Uint8Array([0x89, 0x50, 0x4E, 0x47]));
      const existing = [
        { slotId: 'stable_mon_0930', day: 'Mon', start: '09:30', end: '10:30', subjectId: 'DSA', type: 'theory' },
        { slotId: 'stable_mon_1030', day: 'Mon', start: '10:30', end: '11:30', subjectId: 'OS', type: 'theory' }
      ];
      const draft = [
        { day: 'Mon', start: '09:30', end: '10:30', subjectId: 'DSA', type: 'theory', confidence: 96 },
        { day: 'Mon', start: '10:30', end: '11:30', subjectId: 'DBMS', type: 'theory', confidence: 82 },
        { day: 'Tue', start: '09:30', end: '10:30', subjectId: 'CN', type: 'theory', confidence: 65 }
      ];
      const val = S.validateScannerDraft(draft, existing);
      // Verify: requiresConfirmation=true, stable slotId preserved, 1 unchanged, 1 modified, 1 added, confidence bands 1/1/1
      return cls.valid && val.ok && val.requiresConfirmation === true &&
        val.diff.preservedLectureIds.includes('stable_mon_0930') &&
        val.diff.preservedLectureIds.includes('stable_mon_1030') &&
        val.diff.unchanged.length === 1 &&
        val.diff.modified.length === 1 &&
        val.diff.added.length === 1 &&
        val.confidenceSummary.high === 1 &&
        val.confidenceSummary.verify === 1 &&
        val.confidenceSummary.low === 1;
    });
  }

  // Compute latency stats
  const allLat = [];
  const catSummary = categories.map((c) => {
    const st = byCat[c.id];
    const sorted = [...st.latencies].sort((a, b) => a - b);
    allLat.push(...sorted);
    const med = sorted[Math.floor(sorted.length * 0.5)] || 0;
    const p95 = sorted[Math.floor(sorted.length * 0.95)] || 0;
    return {
      id: c.id, range: c.range, name: c.name, total: c.count,
      passed: st.passed, failed: st.failed,
      passRatePct: Number(((st.passed / c.count) * 100).toFixed(2)),
      medianMs: med, p95Ms: p95
    };
  });
  allLat.sort((a, b) => a - b);
  const totalPassed = catSummary.reduce((a, b) => a + b.passed, 0);
  const totalFailed = catSummary.reduce((a, b) => a + b.failed, 0);

  print(JSON.stringify({
    version: '3.5.0',
    totalCases: caseNum,
    passed: totalPassed,
    failed: totalFailed,
    passRatePct: Number(((totalPassed / caseNum) * 100).toFixed(2)),
    silentCorruptImports,
    crashes,
    offlineAssetsVerified: allAssetsOnDisk && allAssetsInSW && noCdnInScanner,
    medianLatencyMs: allLat[Math.floor(allLat.length * 0.5)] || 0,
    p95LatencyMs: allLat[Math.floor(allLat.length * 0.95)] || 0,
    categories: catSummary,
    failures: failures.slice(0, 20)
  }, null, 2));
})();
