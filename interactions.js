/* bnkbud Motion & Micro-Interactions Engine v3.6.0 (Zero-Build, Offline-First, Monochrome Paper/Chalk)
 * Implements all 10 tactile micro-interactions:
 *  1. Skeleton handoff (exact-shape card skeleton -> 200ms crossfade)
 *  2. Tab pill glide (300ms spring slide on 5-tab bottom nav)
 *  3. Liquid heart (bottom-up SVG liquid fill + bounce for pinned subjects)
 *  4. Shared element transition (FLIP photo zoom from card to full-screen viewer)
 *  5. Velocity tilt (pointer/touch speed 3D tilt + spring return)
 *  6. Haptic detents (snap micro-bounce + navigator.vibrate(10) tick)
 *  7. Number roll (per-digit diff roll — only changed digits roll)
 *  8. Stack recede (background appShell scales to 0.92 + dims when sheet opens)
 *  9. Hold to confirm (1000ms press-and-hold progress fill; early release cancels)
 * 10. Button to progress (button morphs into circular loader -> animated checkmark)
 */
window.BnkMotion = (function () {
  'use strict';

  const FAV_KEY = 'bnkbud_fav_subjects_v1';
  const prevNumbers = new Map();
  let lastTabName = null;
  let pillEl = null;

  function prefersReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {
      return false;
    }
  }

  /* =========================================================================
   * 1. SKELETON HANDOFF — Exact-shape card skeleton -> 200ms crossfade
   * ========================================================================= */
  function buildSkeletonHTML() {
    return `
      <div class="bnk-skeleton-wrap" aria-hidden="true">
        <div class="bnk-skel-card bnk-skel-hero">
          <div class="bnk-skel-line w-40"></div>
          <div class="bnk-skel-big"></div>
          <div class="bnk-skel-row">
            <div class="bnk-skel-pill"></div>
            <div class="bnk-skel-pill"></div>
            <div class="bnk-skel-pill"></div>
          </div>
        </div>
        <div class="bnk-skel-card">
          <div class="bnk-skel-line w-60"></div>
          <div class="bnk-skel-line w-85"></div>
        </div>
        <div class="bnk-skel-card">
          <div class="bnk-skel-line w-50"></div>
          <div class="bnk-skel-line w-75"></div>
        </div>
      </div>
    `;
  }

  function runSkeletonHandoff(container, renderFn, minMs = 110) {
    if (!container || typeof renderFn !== 'function') return;
    if (prefersReducedMotion()) {
      renderFn();
      return;
    }
    container.innerHTML = buildSkeletonHTML();
    container.classList.add('bnk-handoff-loading');
    setTimeout(() => {
      container.classList.add('bnk-handoff-fadeout');
      renderFn();
      container.classList.remove('bnk-handoff-loading', 'bnk-handoff-fadeout');
      container.classList.add('bnk-handoff-enter');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          container.classList.add('bnk-handoff-entered');
          setTimeout(() => {
            container.classList.remove('bnk-handoff-enter', 'bnk-handoff-entered');
          }, 220);
        });
      });
    }, minMs);
  }

  /* =========================================================================
   * 2. TAB PILL GLIDE — 300ms spring slide indicator on 5-tab bottom nav
   * ========================================================================= */
  function ensureTabPill() {
    const nav = document.getElementById('bottomNav');
    if (!nav) return null;
    if (!pillEl || !nav.contains(pillEl)) {
      pillEl = nav.querySelector('.nav-pill-glide');
      if (!pillEl) {
        pillEl = document.createElement('div');
        pillEl.className = 'nav-pill-glide';
        pillEl.setAttribute('aria-hidden', 'true');
        nav.insertBefore(pillEl, nav.firstChild);
      }
    }
    return pillEl;
  }

  function glideTabPill(tabName, instant = false) {
    const nav = document.getElementById('bottomNav');
    if (!nav || nav.classList.contains('hidden')) return;
    const pill = ensureTabPill();
    if (!pill) return;
    const activeBtn = nav.querySelector(`.nav-btn[data-tab="${tabName}"]`) || nav.querySelector('.nav-btn.active');
    if (!activeBtn) {
      pill.style.opacity = '0';
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const btnRect = activeBtn.getBoundingClientRect();
    if (!btnRect.width) return;
    const x = btnRect.left - navRect.left;
    const w = Math.max(28, btnRect.width);
    if (instant || prefersReducedMotion()) {
      pill.style.transition = 'none';
      pill.style.width = `${w}px`;
      pill.style.transform = `translate3d(${x}px, 0, 0)`;
      pill.style.opacity = '1';
      void pill.offsetWidth;
      pill.style.transition = '';
    } else {
      pill.style.opacity = '1';
      pill.style.width = `${w}px`;
      pill.style.transform = `translate3d(${x}px, 0, 0)`;
    }
    if (lastTabName && lastTabName !== tabName) {
      triggerHapticDetent(activeBtn, false);
    }
    lastTabName = tabName;
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('resize', () => {
      const active = document.querySelector('#bottomNav .nav-btn.active');
      if (active) glideTabPill(active.dataset.tab, true);
    });
  }

  /* =========================================================================
   * 3. LIQUID HEART — Bottom-up liquid SVG fill + spring bounce
   * ========================================================================= */
  function getFavSet() {
    try {
      const arr = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  }

  function toggleFavSubject(subjectId) {
    const key = String(subjectId || '').trim().toUpperCase();
    if (!key) return false;
    const set = getFavSet();
    let liked;
    if (set.has(key)) { set.delete(key); liked = false; }
    else { set.add(key); liked = true; }
    try { localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(set))); } catch (_) {}
    return liked;
  }

  let heartUid = 0;
  function createLiquidHeartButton(subjectId) {
    const key = String(subjectId || '').trim().toUpperCase();
    const liked = getFavSet().has(key);
    const clipId = `bnkHeartClip_${++heartUid}`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `liquid-heart-btn${liked ? ' is-liked' : ''}`;
    btn.setAttribute('aria-label', liked ? `Unpin ${subjectId}` : `Pin ${subjectId}`);
    btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
    btn.title = liked ? 'Pinned subject' : 'Pin subject';
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" class="liquid-heart-svg" aria-hidden="true">
        <defs>
          <clipPath id="${clipId}">
            <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
          </clipPath>
        </defs>
        <g clip-path="url(#${clipId})">
          <rect class="liquid-heart-fill" x="0" y="${liked ? 0 : 24}" width="24" height="24"/>
        </g>
        <path class="liquid-heart-outline" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/>
      </svg>
    `;
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const nowLiked = toggleFavSubject(key);
      btn.classList.toggle('is-liked', nowLiked);
      btn.setAttribute('aria-pressed', nowLiked ? 'true' : 'false');
      btn.setAttribute('aria-label', nowLiked ? `Unpin ${subjectId}` : `Pin ${subjectId}`);
      const rect = btn.querySelector('.liquid-heart-fill');
      if (rect) rect.setAttribute('y', nowLiked ? '0' : '24');
      btn.classList.remove('heart-bounce');
      void btn.offsetWidth;
      if (nowLiked) {
        btn.classList.add('heart-bounce');
        triggerHapticDetent(null, true);
      }
    });
    return btn;
  }

  /* =========================================================================
   * 4. SHARED ELEMENT TRANSITION — FLIP photo zoom to full-screen viewer
   * ========================================================================= */
  function openSharedPhoto(imgEl, caption = '') {
    if (!imgEl || !imgEl.src) return;
    const rect = imgEl.getBoundingClientRect();
    const overlay = document.createElement('div');
    overlay.className = 'bnk-shared-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');

    const clone = document.createElement('img');
    clone.src = imgEl.src;
    clone.alt = caption || imgEl.alt || 'Photo preview';
    clone.className = 'bnk-shared-clone';
    clone.style.left = `${rect.left}px`;
    clone.style.top = `${rect.top}px`;
    clone.style.width = `${rect.width}px`;
    clone.style.height = `${rect.height}px`;

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'bnk-shared-close';
    closeBtn.textContent = '✕';
    closeBtn.setAttribute('aria-label', 'Close photo');

    const capEl = document.createElement('div');
    capEl.className = 'bnk-shared-caption';
    capEl.textContent = caption || imgEl.alt || 'Drag photo to tilt • Tap outside to close';

    overlay.appendChild(clone);
    overlay.appendChild(closeBtn);
    overlay.appendChild(capEl);
    document.body.appendChild(overlay);
    imgEl.style.visibility = 'hidden';

    // Target centered hero rect
    const vw = window.innerWidth, vh = window.innerHeight;
    const natRatio = (imgEl.naturalWidth && imgEl.naturalHeight) ? (imgEl.naturalWidth / imgEl.naturalHeight) : (rect.width / Math.max(1, rect.height));
    let targetW = Math.min(vw * 0.92, 680);
    let targetH = targetW / natRatio;
    if (targetH > vh * 0.78) {
      targetH = vh * 0.78;
      targetW = targetH * natRatio;
    }
    const targetLeft = (vw - targetW) / 2;
    const targetTop = (vh - targetH) / 2;

    requestAnimationFrame(() => {
      overlay.classList.add('open');
      clone.style.left = `${targetLeft}px`;
      clone.style.top = `${targetTop}px`;
      clone.style.width = `${targetW}px`;
      clone.style.height = `${targetH}px`;
      clone.style.borderRadius = '12px';
    });

    // Attach #5 Velocity Tilt directly to the zoomed shared photo!
    attachVelocityTilt(clone);

    const close = () => {
      const backRect = imgEl.getBoundingClientRect();
      overlay.classList.remove('open');
      clone.style.transform = '';
      clone.style.left = `${backRect.left}px`;
      clone.style.top = `${backRect.top}px`;
      clone.style.width = `${backRect.width}px`;
      clone.style.height = `${backRect.height}px`;
      setTimeout(() => {
        imgEl.style.visibility = '';
        overlay.remove();
      }, prefersReducedMotion() ? 10 : 300);
    };

    closeBtn.onclick = close;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    const onEsc = (e) => { if (e.key === 'Escape') { document.removeEventListener('keydown', onEsc); close(); } };
    document.addEventListener('keydown', onEsc);
  }

  /* =========================================================================
   * 5. VELOCITY TILT — Pointer/finger speed 3D tilt + spring return
   * ========================================================================= */
  function attachVelocityTilt(el) {
    if (!el || el.dataset.tiltBound === '1' || prefersReducedMotion()) return;
    el.dataset.tiltBound = '1';
    let lastX = null, lastY = null, lastT = 0;
    let rafId = null;

    const reset = () => {
      lastX = null; lastY = null;
      el.style.transition = 'transform 420ms cubic-bezier(0.22, 1.45, 0.36, 1)';
      el.style.transform = 'perspective(720px) rotateX(0deg) rotateY(0deg)';
    };

    el.addEventListener('pointermove', (e) => {
      const now = performance.now();
      if (lastX !== null && now - lastT > 4) {
        const dt = Math.max(8, now - lastT);
        const vx = (e.clientX - lastX) / dt; // px/ms
        const vy = (e.clientY - lastY) / dt;
        const ry = Math.max(-12, Math.min(12, vx * 9));
        const rx = Math.max(-12, Math.min(12, -vy * 9));
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          el.style.transition = 'transform 80ms linear';
          el.style.transform = `perspective(720px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
        });
      }
      lastX = e.clientX;
      lastY = e.clientY;
      lastT = now;
    });

    el.addEventListener('pointerup', reset);
    el.addEventListener('pointerleave', reset);
    el.addEventListener('pointercancel', reset);
  }

  /* =========================================================================
   * 6. HAPTIC DETENTS — Snap micro-bounce + tactile vibration tick
   * ========================================================================= */
  function triggerHapticDetent(el, vibrateOnly = false) {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(10);
      }
    } catch (_) {}
    if (el && !vibrateOnly && !prefersReducedMotion()) {
      el.classList.remove('bnk-detent-snap');
      void el.offsetWidth;
      el.classList.add('bnk-detent-snap');
    }
  }

  /* =========================================================================
   * 7. NUMBER ROLL — Per-digit diff roll (only changed digits animate)
   * ========================================================================= */
  function rollNumber(el, nextValueStr, keyId) {
    if (!el) return;
    const nextStr = String(nextValueStr ?? '').trim();
    const k = keyId || el.id || el.dataset.rollKey || '';
    const prevStr = k ? (prevNumbers.get(k) ?? '') : (el.dataset.rollPrev || '');
    if (k) prevNumbers.set(k, nextStr);
    el.dataset.rollPrev = nextStr;

    if (!prevStr || prevStr === nextStr || prefersReducedMotion()) {
      el.textContent = nextStr;
      return;
    }

    const prevNum = parseFloat(prevStr.replace(/[^0-9.-]/g, ''));
    const nextNum = parseFloat(nextStr.replace(/[^0-9.-]/g, ''));
    const dirClass = (!Number.isNaN(prevNum) && !Number.isNaN(nextNum) && nextNum < prevNum) ? 'roll-down' : 'roll-up';

    // Align from right so digit positions match cleanly (e.g. 79.5% -> 80.0%)
    const maxLen = Math.max(prevStr.length, nextStr.length);
    const pPad = prevStr.padStart(maxLen, ' ');
    const nPad = nextStr.padStart(maxLen, ' ');

    el.innerHTML = '';
    for (let i = 0; i < maxLen; i++) {
      const ch = nPad[i];
      if (ch === ' ' && i < maxLen - nextStr.length) continue;
      const changed = ch !== pPad[i] && /\d/.test(ch);
      const span = document.createElement('span');
      span.className = changed ? `bnk-roll-digit ${dirClass}` : 'bnk-roll-static';
      span.textContent = ch;
      el.appendChild(span);
    }
  }

  /* =========================================================================
   * 8. STACK RECEDE — Scale background appShell to 0.92 + dim on sheet open
   * ========================================================================= */
  function setStackReceded(active) {
    const shell = document.getElementById('appShell');
    if (!shell) return;
    shell.classList.toggle('stack-receded', Boolean(active));
  }

  /* =========================================================================
   * 9. HOLD TO CONFIRM — 1000ms press-and-hold; early release cancels
   * ========================================================================= */
  function wireHoldToConfirm(btn, onConfirm, opts = {}) {
    if (!btn || typeof onConfirm !== 'function' || btn.dataset.holdBound === '1') return;
    btn.dataset.holdBound = '1';
    const durationMs = Math.max(300, Number(opts.durationMs) || 1000);
    const origText = opts.label || btn.textContent.trim();

    btn.classList.add('bnk-hold-btn');
    btn.innerHTML = `<span class="bnk-hold-fill"></span><span class="bnk-hold-label">${origText}</span>`;
    const fill = btn.querySelector('.bnk-hold-fill');
    const lbl = btn.querySelector('.bnk-hold-label');

    let timer = null;
    let holding = false;
    let confirmed = false;

    const cancelHold = (showHint) => {
      if (!holding) return;
      holding = false;
      if (timer) { clearTimeout(timer); timer = null; }
      fill.style.transition = 'width 180ms ease-out';
      fill.style.width = '0%';
      btn.classList.remove('is-holding');
      if (showHint && !confirmed) {
        lbl.textContent = 'Hold 1s to confirm';
        setTimeout(() => { if (!holding && !confirmed) lbl.textContent = origText; }, 900);
      }
    };

    const startHold = (e) => {
      if (e.type === 'pointerdown' && e.button && e.button !== 0) return;
      e.preventDefault();
      holding = true;
      confirmed = false;
      btn.classList.add('is-holding');
      lbl.textContent = 'Keep holding…';
      fill.style.transition = `width ${durationMs}ms linear`;
      requestAnimationFrame(() => { if (holding) fill.style.width = '100%'; });
      triggerHapticDetent(null, true);
      timer = setTimeout(async () => {
        holding = false;
        confirmed = true;
        btn.classList.remove('is-holding');
        triggerHapticDetent(btn, false);
        await morphButtonToProgress(btn, () => onConfirm());
        confirmed = false;
        fill.style.transition = 'none';
        fill.style.width = '0%';
        lbl.textContent = origText;
      }, durationMs);
    };

    btn.addEventListener('pointerdown', startHold);
    btn.addEventListener('pointerup', () => cancelHold(true));
    btn.addEventListener('pointerleave', () => cancelHold(true));
    btn.addEventListener('pointercancel', () => cancelHold(false));
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); });
  }

  /* =========================================================================
   * 10. BUTTON TO PROGRESS — Morph button into circular loader -> checkmark
   * ========================================================================= */
  async function morphButtonToProgress(btn, asyncTask) {
    if (!btn || typeof asyncTask !== 'function') return;
    if (btn.dataset.morphBusy === '1') return;
    btn.dataset.morphBusy = '1';
    const prevHtml = btn.innerHTML;
    const prevW = btn.offsetWidth;
    btn.style.minWidth = `${Math.max(44, prevW)}px`;
    btn.disabled = true;
    btn.classList.add('bnk-morph-btn', 'is-loading');
    btn.innerHTML = `<span class="bnk-morph-spinner" aria-label="Processing"></span>`;

    try {
      const result = await Promise.resolve(asyncTask());
      btn.classList.remove('is-loading');
      btn.classList.add('is-done');
      btn.innerHTML = `
        <svg class="bnk-morph-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-label="Done">
          <path d="M5 13l4 4L19 7"></path>
        </svg>
      `;
      triggerHapticDetent(btn, false);
      await new Promise((r) => setTimeout(r, 900));
      return result;
    } finally {
      btn.classList.remove('is-loading', 'is-done');
      btn.innerHTML = prevHtml;
      btn.style.minWidth = '';
      btn.disabled = false;
      btn.dataset.morphBusy = '0';
    }
  }

  /* =========================================================================
   * AUTO-ENHANCE CURRENT VIEW — Binds all applicable micro-interactions
   * ========================================================================= */
  function enhanceView(root, tabName) {
    if (!root) return;

    // 2. Glide tab pill
    if (tabName) glideTabPill(tabName);

    // 3. Inject Liquid Heart onto subject cards in Bunk & Syllabus tabs
    if (tabName === 'bunk' || tabName === 'syllabus') {
      root.querySelectorAll('.subject-card, .syl-sub-card, .bunk-sub-card').forEach((card) => {
        if (card.querySelector('.liquid-heart-btn')) return;
        const head = card.querySelector('.sub-card-head, .syl-card-head, h3, .card-title');
        const subId = card.dataset.subject || (head && head.textContent.trim().split(/\s+/)[0]);
        if (head && subId) {
          const heart = createLiquidHeartButton(subId);
          head.style.display = 'flex';
          head.style.alignItems = 'center';
          head.style.justifyContent = 'space-between';
          head.style.gap = '8px';
          head.appendChild(heart);
        }
      });
    }

    // 4 & 5. Shared Element Photo Zoom + Velocity Tilt on photos & hero card
    root.querySelectorAll('img').forEach((img) => {
      if (img.dataset.sharedBound === '1') return;
      img.dataset.sharedBound = '1';
      img.style.cursor = 'zoom-in';
      img.addEventListener('click', (e) => {
        e.stopPropagation();
        openSharedPhoto(img, img.alt || 'Saved photo');
      });
      attachVelocityTilt(img);
    });
    const heroCard = root.querySelector('.hero-card, .bunk-hero, .sketch-card');
    if (heroCard) attachVelocityTilt(heroCard);

    // 6. Haptic detents on discrete stepped selectors (days, targets, scan modes, status buttons)
    root.querySelectorAll('.day-pill, .chip-btn, .scan-mode-pill, .status-btn, .att-btn, .target-chip').forEach((el) => {
      if (el.dataset.detentBound === '1') return;
      el.dataset.detentBound = '1';
      el.addEventListener('click', () => triggerHapticDetent(el, false));
    });

    // 7. Number roll on hero attendance %, Safe Bunks, SGPA/CGPA counters
    root.querySelectorAll('.hero-pct, .kpi-val, .big-pct, .bunk-big-num, [data-roll-key]').forEach((el, idx) => {
      const val = el.textContent.trim();
      if (/\d/.test(val)) {
        const key = el.dataset.rollKey || `${tabName || 'view'}_num_${idx}`;
        rollNumber(el, val, key);
      }
    });
  }


  /* =========================================================================
   * 11. EDGE SWIPE BACK — Left-to-Right or Right-to-Left swipe to go back
   * ========================================================================= */
  function initEdgeSwipeBack(shellEl, onBack) {
    if (!shellEl || typeof onBack !== 'function') return;
    if (shellEl.dataset.edgeSwipeBound === '1') return;
    shellEl.dataset.edgeSwipeBound = '1';

    let leftPill = shellEl.querySelector('.edge-swipe-left');
    if (!leftPill) {
      leftPill = document.createElement('div');
      leftPill.className = 'edge-swipe-pill edge-swipe-left';
      leftPill.setAttribute('aria-hidden', 'true');
      leftPill.textContent = '‹';
      shellEl.appendChild(leftPill);
    }
    let rightPill = shellEl.querySelector('.edge-swipe-right');
    if (!rightPill) {
      rightPill = document.createElement('div');
      rightPill.className = 'edge-swipe-pill edge-swipe-right';
      rightPill.setAttribute('aria-hidden', 'true');
      rightPill.textContent = '›';
      shellEl.appendChild(rightPill);
    }

    const EDGE_ZONE = 42;
    const THRESHOLD = 64;
    let tracking = false;
    let startX = 0;
    let startY = 0;
    let edgeHint = null; // 'left' | 'right' | 'any'
    let activeSide = null;
    let locked = false;
    let readyFired = false;

    const isBlockedTarget = (el, inEdge) => {
      if (!el || !el.closest) return false;
      if (el.closest('input, textarea, select, [contenteditable="true"]')) return true;
      if (!inEdge && el.closest('[draggable="true"], .tt-grid-scroll, .cmp-week-wrap, .chip-row, .cmp-friends-bar')) return true;
      return false;
    };

    const resetPills = () => {
      leftPill.style.transition = '';
      rightPill.style.transition = '';
      leftPill.style.opacity = '0';
      rightPill.style.opacity = '0';
      leftPill.style.transform = 'translate3d(-44px, 0, 0)';
      rightPill.style.transform = 'translate3d(44px, 0, 0)';
      leftPill.classList.remove('is-ready');
      rightPill.classList.remove('is-ready');
    };

    const startTrack = (x, y, target) => {
      const rect = shellEl.getBoundingClientRect();
      const fromLeft = x - rect.left;
      const fromRight = rect.right - x;
      const inEdge = fromLeft <= EDGE_ZONE || fromRight <= EDGE_ZONE;
      if (isBlockedTarget(target, inEdge)) return;
      tracking = true;
      startX = x;
      startY = y;
      edgeHint = fromLeft <= EDGE_ZONE ? 'left' : (fromRight <= EDGE_ZONE ? 'right' : 'any');
      activeSide = null;
      locked = false;
      readyFired = false;
    };

    const moveTrack = (x, y) => {
      if (!tracking) return;
      const dx = x - startX;
      const dy = y - startY;
      const adx = Math.abs(dx);
      const ady = Math.abs(dy);

      if (!locked) {
        if (adx < 14 && ady < 14) return;
        if (ady > adx * 0.72) {
          tracking = false;
          resetPills();
          return;
        }
        if (edgeHint === 'left' && dx < 0) { tracking = false; return; }
        if (edgeHint === 'right' && dx > 0) { tracking = false; return; }
        locked = true;
        activeSide = dx > 0 ? 'left' : 'right';
      }

      const dist = activeSide === 'left' ? Math.max(0, dx) : Math.max(0, -dx);
      const progress = Math.min(1, dist / THRESHOLD);
      const pill = activeSide === 'left' ? leftPill : rightPill;
      const other = activeSide === 'left' ? rightPill : leftPill;
      other.style.opacity = '0';

      const shift = Math.round(progress * 44);
      pill.style.transition = 'none';
      pill.style.opacity = String(Math.min(1, progress * 1.25));
      pill.style.transform = activeSide === 'left'
        ? `translate3d(${shift - 44}px, 0, 0)`
        : `translate3d(${44 - shift}px, 0, 0)`;

      const isReady = dist >= THRESHOLD;
      pill.classList.toggle('is-ready', isReady);
      if (isReady && !readyFired) {
        readyFired = true;
        triggerHapticDetent(pill, false);
      } else if (!isReady) {
        readyFired = false;
      }
    };

    const endTrack = (x) => {
      if (!tracking) return;
      const dx = x - startX;
      const dist = activeSide === 'left' ? Math.max(0, dx) : (activeSide === 'right' ? Math.max(0, -dx) : 0);
      const triggered = locked && dist >= THRESHOLD;
      const side = activeSide;
      tracking = false;
      locked = false;
      activeSide = null;
      resetPills();
      if (triggered) {
        onBack(side);
      }
    };

    shellEl.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      startTrack(t.clientX, t.clientY, e.target);
    }, { passive: true });
    shellEl.addEventListener('touchmove', (e) => {
      if (!tracking || e.touches.length !== 1) return;
      const t = e.touches[0];
      moveTrack(t.clientX, t.clientY);
    }, { passive: true });
    shellEl.addEventListener('touchend', (e) => {
      if (!tracking) return;
      const t = (e.changedTouches && e.changedTouches[0]) || { clientX: startX };
      endTrack(t.clientX);
    }, { passive: true });
    shellEl.addEventListener('touchcancel', () => {
      tracking = false; locked = false; activeSide = null; resetPills();
    }, { passive: true });

    // Desktop mouse/trackpad drag from left/right edge
    shellEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch' || e.button !== 0) return;
      const rect = shellEl.getBoundingClientRect();
      const inEdge = (e.clientX - rect.left) <= EDGE_ZONE || (rect.right - e.clientX) <= EDGE_ZONE;
      if (!inEdge) return;
      startTrack(e.clientX, e.clientY, e.target);
    });
    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || !tracking) return;
      moveTrack(e.clientX, e.clientY);
    });
    window.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch' || !tracking) return;
      endTrack(e.clientX);
    });
  }

  return {
    initEdgeSwipeBack,
    runSkeletonHandoff,
    glideTabPill,
    createLiquidHeartButton,
    toggleFavSubject,
    getFavSet,
    openSharedPhoto,
    attachVelocityTilt,
    triggerHapticDetent,
    rollNumber,
    setStackReceded,
    wireHoldToConfirm,
    morphButtonToProgress,
    enhanceView
  };
})();
