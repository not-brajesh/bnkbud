/* bnkbud App v3.2.0 — Hand-Drawn Sketchbook UI + First-Time Profile & Timetable Photo Onboarding */
(function () {
  'use strict';

  const E = window.BnkEngine;
  const S = window.BnkScanner;

  const state = {
    tab: 'today',
    navHistory: [],
    _navPopping: false,
    noticeFilter: 'all',
    noticeDraft: null,
    onboardingStep: 1, // 1 = Profile, 2 = Upload Timetable Photo
    onboardingSubjectPhase: 'confirm', // 'confirm' | 'priority'
    onboardingDraft: {
      studentName: '',
      className: '',
      division: '',
      college: '',
      targetPct: 75,
      labWeightMode: 'hourly',
      semesterStart: '',
      semesterEnd: '',
      customExams: [],
      collegeStart: '09:00',
      collegeEnd: '16:30',
      slotDurationMins: 60,
      lunchStart: '12:30',
      lunchEnd: '13:30',
      shortlist: [],
      builderSlots: [],
      selectedBuilderChip: '',
      rawPhotoFile: null,
      photoBlob: null,
      photoPreviewUrl: null,
      ocrSlots: null
    },
    todayISO: E.formatDateISO(new Date()),
    planWeekAnchor: E.formatDateISO(new Date()),
    plannedWeekBunks: [],
    undoStack: [],
    redoStack: [],
    routineWeekAnchor: E.formatDateISO(new Date()),
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    calSelectedDate: E.formatDateISO(new Date()),
    calSubMode: 'month', // 'month' | 'academic'
    moveSource: null, // For mobile tap-to-move fallback in Grid
    routineDay: (() => {
      const d = E.getDayName(new Date());
      return E.DAYS.includes(d) ? d : 'Mon';
    })(),
    routineMode: 'mine', // 'mine' | 'grid' | 'calendar' | 'compare'
    routineGridFlip: false, // false = Time rows x Day cols, true = Day rows x Time cols
    compareView: 'day', // 'day' | 'week'
    activeFriendId: null,
    syllabusMode: 'units', // 'units' | 'files' | 'notes'
    syllabusSubId: null,
    examTab: '',
    routine: [],
    attendance: [],
    academics: [],
    files: [],
    settings: {
      onboardingComplete: false,
      theme: 'paper',
      studentName: '',
      className: '',
      division: '',
      college: '',
      targetPct: 75,
      labWeightMode: 'hourly',
      hideOptional: false,
      semesterStart: '',
      semesterEnd: '',
      holidays: [],
      reschedules: [], // [{ id, origDate, slotId, newDate, newStart, newEnd }]
      examSchedules: [], // [{ id, type: 'UT'|'MID'|'END', name, dates: ['YYYY-MM-DD', ...] }]
      exams: [],
      practicals: [],
      assignments: [],
      examPrep: {},
      commuteFriend: null,
      compareFriends: [] // [{ id, name, routine, addedAt }]
    },
    lastQuickStatus: null,
    profileSubjectFilter: '',
    syllabusFilter: '',
    examTabTouched: false,
    historyFilter: ''
  };

  /* ---- DOM References ---- */
  const mainView = document.getElementById('mainView');
  const bottomNav = document.getElementById('bottomNav');
  const modalBackdrop = document.getElementById('modalBackdrop');
  const modalSheet = document.getElementById('modalSheet');
  const toastEl = document.getElementById('toast');
  const hiddenPdfInput = document.getElementById('hiddenPdfInput');
  const hiddenPhotoInput = document.getElementById('hiddenPhotoInput');
  const hiddenJsonImport = document.getElementById('hiddenJsonImport');
  const hiddenOcrInput = document.getElementById('hiddenOcrInput');

  let toastTimer = null;
  let activeFileUploadSubId = null;
  let activeFileUploadKind = 'pdf';
  let acadPreviewUrl = null;

  /* ---- Helpers ---- */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toast(msg, ms = 2400) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
  }

  function applyTheme(theme) {
    const t = theme === 'chalk' ? 'chalk' : 'paper';
    document.documentElement.setAttribute('data-theme', t);
    const meta = document.getElementById('metaThemeColor');
    if (meta) meta.setAttribute('content', t === 'chalk' ? '#121212' : '#F7F6F1');
  }

  function getGreeting() {
    const h = new Date().getHours();
    if (h < 12) return 'Good Morning';
    if (h < 17) return 'Good Afternoon';
    return 'Good Evening';
  }

  function formatNiceDate(iso) {
    const d = E.parseDateISO(iso);
    return d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatShortDate(iso) {
    if (!iso) return '—';
    const d = E.parseDateISO(iso);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function getWeekNum(iso) {
    const start = E.parseDateISO(state.settings.semesterStart || state.todayISO);
    const cur = E.parseDateISO(iso);
    const diff = Math.floor((cur - start) / (1000 * 60 * 60 * 24));
    if (diff < 0) return 1;
    return Math.min(24, Math.floor(diff / 7) + 1);
  }

  function getProfileLabel() {
    const c = state.settings.className || 'Class';
    const d = state.settings.division || '';
    return d ? `${c} • ${d}` : c;
  }

  function getDaysUntil(targetISO) {
    const today = E.parseDateISO(E.formatDateISO(new Date()));
    const target = E.parseDateISO(targetISO);
    return Math.ceil((target - today) / (1000 * 60 * 60 * 24));
  }

  /* ================= v3.1.0 helpers (defensive vs engine/scanner contract) ================= */
  const APP_VERSION = '3.9.0';
  let deferredInstallPrompt = null;
  let modalHistoryPushed = false;
  let suppressPopClose = false;
  let syllabusAutosaveTimer = null;

  function canonId(id) {
    const raw = String(id == null ? '' : id).trim();
    try {
      if (E && typeof E.canonicalSubjectId === 'function') return E.canonicalSubjectId(raw) || raw;
    } catch (_) {}
    return raw.toUpperCase().replace(/0/g, 'O').replace(/\s+/g, ' ');
  }
  function isBreakSub(slotOrId) {
    if (slotOrId && typeof slotOrId === 'object' && slotOrId.type === 'break') return true;
    const v = typeof slotOrId === 'string' ? slotOrId : ((slotOrId && (slotOrId.subjectId || slotOrId.subjectName)) || '');
    try {
      if (E && typeof E.isBreakSubject === 'function') return !!E.isBreakSubject(v);
    } catch (_) {}
    return /^(break|lunch|recess|interval|free period|off)$/i.test(String(v).trim()) || /\b(lunch break|break)\b/i.test(String(v));
  }
  function isValidISODateStr(v) {
    try {
      if (E && typeof E.isValidISODate === 'function') return !!E.isValidISODate(v);
    } catch (_) {}
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v || ''))) return false;
    const d = E.parseDateISO(v);
    return !isNaN(d.getTime()) && E.formatDateISO(d) === v;
  }
  function validateSlotLocal(slot) {
    try {
      if (E && typeof E.validateSlot === 'function') {
        const r = E.validateSlot(slot);
        if (r === true) return '';
        if (typeof r === 'string') return r;
        if (r && r.ok === false) return r.error || r.message || 'Invalid slot';
        if (r && Array.isArray(r.errors) && r.errors.length) return r.errors.join(', ');
        if (r && r.ok) return '';
      }
    } catch (_) {}
    if (!slot || !String(slot.subjectId || '').trim()) return 'Enter subject code';
    if (!slot.start || !slot.end || E.toMins(slot.end) <= E.toMins(slot.start)) return 'End time must be after start time';
    return '';
  }
  function hasExistingData() {
    return !!((state.routine || []).length || (state.attendance || []).length || (state.academics || []).length || state.settings.onboardingComplete);
  }
  function downloadBlobFile(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  async function markBackupExported() {
    try {
      state.settings.lastBackupAt = new Date().toISOString();
      await E.setSetting('lastBackupAt', state.settings.lastBackupAt);
    } catch (_) {}
  }
  async function exportBackupDownload() {
    const json = await E.exportBackupJSON();
    downloadBlobFile(new Blob([json], { type: 'application/json' }), `bnkbud-backup-${state.todayISO}.json`);
    await markBackupExported();
    toast('Backup JSON exported ✓');
  }
  function backupAgeText() {
    const at = state.settings.lastBackupAt;
    if (!at) return 'No backup yet — export Backup JSON now.';
    const days = Math.floor((Date.now() - new Date(at).getTime()) / 86400000);
    if (isNaN(days)) return 'Last backup: ' + at;
    if (days <= 0) return 'Last backup: today ✓';
    if (days > 7) return `Last backup ${days}d ago — export a fresh backup.`;
    return `Last backup ${days}d ago`;
  }
  function confirmResetWithBackup() {
    if (!confirm('Reset all data? Timetable, attendance, notes, syllabus, exams, and files will be deleted.\n\nExport Backup JSON first (Profile/Settings → Backup JSON), then press OK.')) return false;
    return confirm('Final confirmation: reset everything? This cannot be undone.');
  }
  function targetPctValid(el) {
    const v = Number(el && el.value);
    if (!el || el.value === '' || isNaN(v) || v < 50 || v > 95) {
      toast('Target attendance must be between 50% and 95%');
      if (el) el.focus();
      return null;
    }
    return Math.round(v);
  }
  async function validatePdfFile(file) {
    if (!file) return false;
    if (file.size > 25 * 1024 * 1024) { toast('PDF too large (max 25 MB)'); return false; }
    try {
      const head = await file.slice(0, 5).arrayBuffer();
      const magic = String.fromCharCode(...new Uint8Array(head));
      if (magic !== '%PDF-') { toast('Invalid PDF file (%PDF header missing)'); return false; }
    } catch (_) { toast('Could not read PDF'); return false; }
    return true;
  }
  function validatePhotoFile(file) {
    if (!file) return false;
    if (file.size > 15 * 1024 * 1024) { toast('Photo too large (max 15 MB). Try a smaller image.'); return false; }
    return true;
  }
  function pdfBlobOf(rec) {
    const b = rec && rec.blob;
    if (!b) return b;
    if (b.type === 'application/pdf') return b;
    try { return new Blob([b], { type: 'application/pdf' }); } catch (_) { return b; }
  }
  function subjectGroups() {
    const map = new Map();
    for (const sl of (state.routine || [])) {
      const key = sl.subjectId || sl.subjectName || 'Unknown';
      if (!map.has(key)) map.set(key, { subjectId: key, slots: [], isOptional: true, hasRegular: false, hasOptional: false, isBreak: false });
      const e = map.get(key);
      e.slots.push(sl);
      if (sl.type === 'optional') e.hasOptional = true; else { e.hasRegular = true; e.isOptional = false; }
      if (isBreakSub(sl)) e.isBreak = true;
    }
    const list = [...map.values()].sort((a, b) => a.subjectId.localeCompare(b.subjectId));
    for (const e of list) e.kind = e.isBreak ? 'break' : (e.hasRegular && e.hasOptional ? 'mixed' : (e.hasOptional ? 'optional' : 'regular'));
    return list;
  }
  function duplicateCanonicalGroups() {
    const byCanon = new Map();
    for (const g of subjectGroups()) {
      if (g.isBreak) continue;
      const c = canonId(g.subjectId).toUpperCase();
      if (!byCanon.has(c)) byCanon.set(c, []);
      byCanon.get(c).push(g.subjectId);
    }
    return [...byCanon.entries()].filter(([, ids]) => ids.length > 1).map(([canon, ids]) => ({ canon, ids }));
  }
  function getNextSlotInfo() {
    try {
      if (E && typeof E.getNextSlot === 'function') {
        const r = E.getNextSlot(state.routine, state.settings, new Date());
        if (r && r.slot) return r;
        if (r) return { slot: null, dateISO: r.dateISO || state.todayISO, state: r.state || 'none' };
      }
    } catch (_) {}
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    const todaySlots = E.getSlotsForDate(state.routine, state.todayISO, state.settings)
      .filter((x) => x.type !== 'optional' && !isBreakSub(x))
      .sort((a, b) => E.toMins(a.start) - E.toMins(b.start));
    const live = todaySlots.find((x) => E.toMins(x.start) <= nowMins && E.toMins(x.end) > nowMins);
    if (live) return { slot: live, dateISO: state.todayISO, state: 'live' };
    const next = todaySlots.find((x) => E.toMins(x.start) > nowMins);
    if (next) return { slot: next, dateISO: state.todayISO, state: 'next' };
    for (let i = 1; i <= 7; i++) {
      const d = new Date(now); d.setDate(d.getDate() + i);
      const iso = E.formatDateISO(d);
      const slots = E.getSlotsForDate(state.routine, iso, state.settings)
        .filter((x) => x.type !== 'optional' && !isBreakSub(x))
        .sort((a, b) => E.toMins(a.start) - E.toMins(b.start));
      if (slots.length) return { slot: slots[0], dateISO: iso, state: i === 1 ? 'tomorrow' : 'next' };
    }
    return { slot: null, dateISO: state.todayISO, state: 'none' };
  }
  function upcomingExamsList() {
    try {
      if (E && typeof E.getUpcomingExams === 'function') {
        const r = E.getUpcomingExams(state.settings, state.todayISO);
        if (Array.isArray(r) && r.length) return r;
      }
    } catch (_) {}
    const out = [];
    for (const e of (state.settings.exams || [])) {
      if (e.date && isValidISODateStr(e.date)) out.push({ name: e.name, date: e.date, type: e.preset || '', id: e.id });
    }
    for (const b of (state.settings.examSchedules || [])) {
      for (const d of (b.dates || [])) if (isValidISODateStr(d)) out.push({ name: b.name || b.type, date: d, type: b.type, id: b.id });
    }
    const seen = new Set();
    return out.filter((x) => x.date >= state.todayISO)
      .sort((a, b) => a.date.localeCompare(b.date))
      .filter((x) => { const k = x.name + '|' + x.date; if (seen.has(k)) return false; seen.add(k); return true; });
  }
  function normStatus(st) { return st === 'bunk' ? 'absent' : (st || ''); }
  function attendanceCSVLocal(logs) {
    try {
      if (E && typeof E.attendanceCSV === 'function') return E.attendanceCSV(logs);
    } catch (_) {}
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['date', 'subjectId', 'subjectName', 'slotId', 'type', 'status', 'weight'].join(',')];
    for (const a of logs) rows.push([a.date, a.subjectId, a.subjectName || '', a.slotId, a.type || '', a.status, a.weight == null ? '' : a.weight].map(q).join(','));
    return rows.join('\n');
  }
  async function deleteAttendanceLog(slotId, dateISO) {
    const id = `${dateISO}_${slotId}`;
    try { await E.deleteItem('attendance', id); } catch (_) {}
    state.attendance = state.attendance.filter((a) => a.id !== id);
  }
  // Cycle: (none)->present->bunk->cancelled->duty->clear. Returns via rerender callback.
  function cycleAttendance(slot, dateISO, rerender) {
    if (dateISO > state.todayISO && !confirm(`${formatShortDate(dateISO)} is in the future. Mark attendance anyway?`)) return;
    const existing = state.attendance.find((a) => a.id === `${dateISO}_${slot.slotId}`);
    const order = ['present', 'absent', 'cancelled', 'duty_approved', ''];
    const cur = existing ? normStatus(existing.status) : '';
    const next = order[(order.indexOf(cur) + 1) % order.length];
    const apply = async () => {
      if (!next) {
        await deleteAttendanceLog(slot.slotId, dateISO);
        toast('Mark cleared ✓');
      } else {
        await logAttendance(slot, next, dateISO);
        if (next === 'cancelled') toast(`1 class cancelled (${formatShortDate(dateISO)}) — semester total −1`);
      }
      if (rerender) rerender();
    };
    if (next === 'absent') { confirmBunkIfRisky(slot, dateISO, apply); return; }
    apply();
  }
  function icsEscape(t) { return String(t || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\n/g, '\\n'); }
  function downloadICS() {
    const stamp = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//bnkbud//v3.1.0//EN'];
    const pushEvent = (uid, dateISO, start, end, title) => {
      const d = dateISO.replace(/-/g, '');
      const t = (hhmm) => (hhmm || '09:00').replace(':', '') + '00';
      lines.push('BEGIN:VEVENT', `UID:${uid}@bnkbud`, `DTSTAMP:${stamp}`,
        `DTSTART:${d}T${t(start)}`, `DTEND:${d}T${t(end || start)}`,
        `SUMMARY:${icsEscape(title)}`,
        'BEGIN:VALARM', 'TRIGGER:-PT15M', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(title)}`, 'END:VALARM', 'END:VEVENT');
    };
    const tm = new Date(); tm.setDate(tm.getDate() + 1);
    const tmISO = E.formatDateISO(tm);
    for (const sl of E.getSlotsForDate(state.routine, tmISO, state.settings).filter((x) => x.type !== 'optional')) {
      pushEvent(`cls_${tmISO}_${sl.slotId}`, tmISO, sl.start, sl.end, `${sl.subjectId} class${sl.room ? ' — ' + sl.room : ''}`);
    }
    for (const ex of upcomingExamsList().slice(0, 20)) {
      pushEvent(`exam_${ex.date}_${String(ex.name).replace(/\W+/g, '')}`, ex.date, '09:00', '12:00', `Exam: ${ex.name}`);
    }
    lines.push('END:VCALENDAR');
    downloadBlobFile(new Blob([lines.join('\r\n')], { type: 'text/calendar' }), 'bnkbud-reminders.ics');
    toast('Calendar file (.ics) downloaded — import into your phone calendar ✓');
  }
  function openRemindersModal() {
    const info = getNextSlotInfo();
    const exams = upcomingExamsList().slice(0, 5);
    const pending = (state.settings.assignments || []).filter((a) => !a.done);
    let unmarked = 0;
    try {
      const sum = E.calcAttendanceSummary(state.routine, state.attendance, state.settings);
      unmarked = (sum.unmarked && sum.unmarked.count) || 0;
    } catch (_) {}
    const nextText = info.slot
      ? `${esc(info.slot.subjectId)} • ${info.state === 'live' ? 'Live now' : formatShortDate(info.dateISO)} ${E.format12h(info.slot.start)}${info.slot.room ? ' • ' + esc(info.slot.room) : ''}`
      : 'No upcoming classes found';
    openModal(`
      <div class="modal-header"><h3 class="modal-title" id="modalTitle">Reminders</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button></div>
      <div class="sketch-card sketch-card-tight" style="display:flex;flex-direction:column;gap:6px">
        <div><b>Next class:</b> ${nextText}</div>
        <div><b>Upcoming exams:</b> ${exams.length ? exams.map((e) => `${esc(e.name)} (${formatShortDate(e.date)})`).join(' • ') : 'No exam dates set'}</div>
        <div><b>Pending assignments:</b> ${pending.length}${pending.length ? ' — ' + pending.slice(0, 3).map((a) => esc(a.title)).join(', ') : ''}</div>
        <div><b>Unmarked purani classes:</b> ${unmarked}</div>
      </div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="remIcsBtn" type="button">Download .ics (Tomorrow's classes + Exams)</button>
      <button class="sketch-btn btn-block" id="remNotifBtn" type="button">Enable notifications</button>
      <div class="sub-caption">Browser notifications work only while the app is open. Import the .ics file for reliable reminders.</div>
      ${unmarked > 0 ? '<button class="sketch-btn btn-block" id="remHistoryBtn" type="button">View unmarked classes (History)</button>' : ''}
    `);
    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('remIcsBtn').onclick = downloadICS;
    const hb = document.getElementById('remHistoryBtn');
    if (hb) hb.onclick = () => openHistoryModal('');
    document.getElementById('remNotifBtn').onclick = async () => {
      if (!('Notification' in window)) { toast('Notifications not supported in this browser'); return; }
      try {
        const perm = await Notification.requestPermission();
        if (perm === 'granted') {
          toast('Notifications enabled ✓ (works while app is open)');
          try { new Notification('bnkbud reminders on ✓', { body: nextText.replace(/<[^>]+>/g, '') }); } catch (_) {}
        } else toast('Notification permission denied');
      } catch (_) { toast('Notification permission denied'); }
    };
  }
  function openHistoryModal(filterSub) {
    state.historyFilter = filterSub || '';
    const subjects = [...new Set((state.attendance || []).map((a) => a.subjectId).filter(Boolean))].sort();
    const draw = () => {
      const logs = [...(state.attendance || [])]
        .filter((a) => !state.historyFilter || a.subjectId === state.historyFilter)
        .sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(a.slotId).localeCompare(String(b.slotId)));
      const byDate = new Map();
      for (const a of logs) { if (!byDate.has(a.date)) byDate.set(a.date, []); byDate.get(a.date).push(a); }
      const label = { present: '✓ Present', absent: '✕ Bunk', bunk: '✕ Bunk', cancelled: '⊘ Cancelled', duty_approved: 'Duty' };
      openModal(`
        <div class="modal-header"><h3 class="modal-title" id="modalTitle">Attendance History</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button></div>
        <div class="form-row">
          <select class="select" id="histFilter" aria-label="Subject filter">
            <option value="">All subjects</option>
            ${subjects.map((sId) => `<option value="${esc(sId)}" ${state.historyFilter === sId ? 'selected' : ''}>${esc(sId)}</option>`).join('')}
          </select>
          <button class="sketch-btn sketch-btn-sm" id="histCsvBtn" type="button">Export CSV</button>
        </div>
        <div class="sub-caption">Tap a row to cycle status (Present → Bunk → Cancelled → Duty → Clear).</div>
        <div style="max-height:55vh;overflow-y:auto;display:flex;flex-direction:column;gap:8px">
          ${logs.length === 0 ? '<div class="sub-caption">No attendance marked yet. Mark classes from the Today tab.</div>' :
            [...byDate.entries()].map(([date, items]) => `
              <div><div style="font-weight:800;font-size:13px">${formatShortDate(date)}</div>
              ${items.map((a) => `
                <div class="check-row" data-hist-log="${esc(a.id)}" role="button" aria-label="${esc(a.subjectId)} ${esc(a.status)}">
                  <div><b>${esc(a.subjectId)}</b> <span class="sub-caption">${esc(a.type || '')}</span></div>
                  <span class="room-pill">${label[a.status] || esc(a.status)}</span>
                </div>`).join('')}
              </div>`).join('')}
        </div>
      `);
      document.getElementById('mClose').onclick = closeModal;
      document.getElementById('histFilter').onchange = (e) => { state.historyFilter = e.target.value; draw(); };
      document.getElementById('histCsvBtn').onclick = () => {
        downloadBlobFile(new Blob([attendanceCSVLocal(logs)], { type: 'text/csv' }), `bnkbud-attendance-${state.todayISO}.csv`);
        toast('Attendance CSV downloaded ✓');
      };
      modalSheet.querySelectorAll('[data-hist-log]').forEach((row) => {
        row.onclick = () => {
          const a = state.attendance.find((x) => x.id === row.dataset.histLog);
          if (!a) return;
          const slot = state.routine.find((x) => x.slotId === a.slotId) ||
            { slotId: a.slotId, subjectId: a.subjectId, subjectName: a.subjectName, type: a.type || 'theory' };
          cycleAttendance(slot, a.date, draw);
        };
      });
    };
    draw();
  }
  function openGlobalSearchModal() {
    openModal(`
      <div class="modal-header"><h3 class="modal-title" id="modalTitle">Search</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button></div>
      <input class="input" id="gsInput" placeholder="Subject, room, faculty, exam, assignment…" aria-label="Search" />
      <div id="gsResults" style="display:flex;flex-direction:column;gap:6px;margin-top:8px;max-height:55vh;overflow-y:auto"></div>
    `);
    document.getElementById('mClose').onclick = closeModal;
    const inp = document.getElementById('gsInput');
    const res = document.getElementById('gsResults');
    const draw = () => {
      const q = inp.value.trim().toLowerCase();
      if (!q) { res.innerHTML = '<div class="sub-caption">Type to search subjects, classes, and exams.</div>'; return; }
      const hits = [];
      for (const g of subjectGroups()) if (g.subjectId.toLowerCase().includes(q)) hits.push({ label: `Subject: ${g.subjectId} (${g.slots.length}/wk)`, act: 'syllabus', sub: g.subjectId });
      for (const sl of (state.routine || [])) {
        if ([sl.subjectId, sl.room, sl.faculty].join(' ').toLowerCase().includes(q)) hits.push({ label: `${sl.day} ${sl.start} ${sl.subjectId}${sl.room ? ' • ' + sl.room : ''}${sl.faculty ? ' • ' + sl.faculty : ''}`, act: 'routine' });
      }
      for (const e of (state.settings.exams || [])) if (String(e.name).toLowerCase().includes(q)) hits.push({ label: `Exam: ${e.name} — ${formatShortDate(e.date)}`, act: 'exams' });
      for (const a of [...(state.settings.assignments || []), ...(state.settings.practicals || [])]) if (String(a.title || '').toLowerCase().includes(q)) hits.push({ label: `${a.title} (${a.subjectId || ''})`, act: 'exams' });
      res.innerHTML = hits.length ? hits.slice(0, 30).map((h, i) => `<button class="sketch-btn sketch-btn-sm btn-block" data-gs="${i}" type="button" style="text-align:left">${esc(h.label)}</button>`).join('')
        : '<div class="sub-caption">No results found.</div>';
      res.querySelectorAll('[data-gs]').forEach((b) => {
        b.onclick = () => {
          const h = hits[Number(b.dataset.gs)];
          closeModal();
          if (h.act === 'syllabus' && h.sub) state.syllabusSubId = h.sub;
          state.tab = h.act; render();
        };
      });
    };
    inp.oninput = draw;
    draw();
    setTimeout(() => inp.focus(), 50);
  }

  /* ---- Hand-Drawn SVG Icons ---- */
  const SVG = {
    sparks: `<svg class="spark-svg" viewBox="0 0 24 24" stroke-linecap="round"><path d="M5 10l7-4M6 15h8M5 20l6-2"/></svg>`,
    bell: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>`,
    moon: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`,
    sun: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`,
    cal: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    book: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 5.5c2.5-1 6-1 10 1.5 4-2.5 7.5-2.5 10-1.5v13c-2.5-1-6-1-10 1.5-4-2.5-7.5-2.5-10-1.5z"/><path d="M12 7v13"/></svg>`,
    flask: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6.5L4.5 19a2 2 0 0 0 1.7 3h11.6a2 2 0 0 0 1.7-3L14 9.5V3"/><path d="M7.5 14h9"/></svg>`,
    check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>`,
    cross: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6L6 18M6 6l12 12"/></svg>`,
    ban: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M5.7 5.7l12.6 12.6"/></svg>`,
    briefcase: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M3 13h18"/></svg>`,
    compare: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="7" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14a4 4 0 0 1 4 4v2"/></svg>`,
    upload: `<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0l-4 4m4-4l4 4"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>`,
    camera: `<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>`,
    qr: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><path d="M14 14h3v3h-3zM20 14v3M14 20h7"/></svg>`,
    info: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>`,
    plus: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`,
    pdf: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/></svg>`,
    img: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>`,
    clipboard: `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="M9 12h6M9 16h4"/></svg>`,
    target: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/></svg>`,
    layers: `<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5M2 12l10 5 10-5"/></svg>`,
    warn: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/></svg>`,
    campus: `<svg class="campus-svg" viewBox="0 0 140 85" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <path d="M5 78h130"/>
      <path d="M28 78V45l42-14 42 14v33"/>
      <path d="M55 78V32h30v46"/>
      <path d="M62 32V18l8-11 8 11v14"/>
      <circle cx="70" cy="22" r="4"/>
      <path d="M70 19v3l2 1"/>
      <rect x="64" y="54" width="12" height="24" rx="5"/>
      <rect x="36" y="52" width="10" height="12"/><rect x="94" y="52" width="10" height="12"/>
      <rect x="60" y="38" width="7" height="9"/><rect x="73" y="38" width="7" height="9"/>
      <path d="M14 78c-3-8 2-15 6-14s6 7 2 14"/>
      <path d="M123 78c-4-9 1-16 6-15s6 8 2 15"/>
      <path d="M16 20c4-4 10-4 14 0M108 16c5-4 11-4 16 0" stroke-width="1.2"/>
    </svg>`
  };

  /* ---- Data Loading ---- */
  async function loadAllData() {
    await E.openDB();
    if (typeof E.migrateSchema === "function") { try { await E.migrateSchema(); } catch (_) {} }
    const [routine, attendance, academics, files, settingsRaw] = await Promise.all([
      E.getAll('routine'),
      E.getAll('attendance'),
      E.getAll('academics'),
      E.getAll('files'),
      E.getAll('settings')
    ]);

    state.routine = routine || [];
    state.attendance = attendance || [];
    state.academics = academics || [];
    state.files = files || [];

    const sMap = {};
    for (const item of settingsRaw || []) sMap[item.key] = item.value;

    // Backwards compatibility: if user had initialized v1 preset without onboardingComplete flag
    state.settings = Object.assign({}, state.settings, sMap);
    if (sMap.onboardingComplete === undefined) {
      state.settings.onboardingComplete = false;
    }

    if (!state.syllabusSubId && state.academics.length > 0) {
      state.syllabusSubId = state.academics[0].subjectId;
    }
    if (Array.isArray(state.settings.exams) && state.settings.exams.length > 0) {
      if (!state.settings.exams.some((e) => e.id === state.examTab)) {
        state.examTab = state.settings.exams[0].id;
      }
    }

    window.__bnkIncludeSunday = !!state.settings.includeSunday;
    try {
      localStorage.setItem('bnkbud_ocr_aliases', JSON.stringify(state.settings.ocrAliases || {}));
    } catch (_) {}
    applyTheme(state.settings.theme);
  }

  /* ---- Ensure Academics Exists From Routine ---- */
  async function syncAcademicsFromRoutine() {
    const existingIds = new Set(state.academics.map((a) => a.subjectId));
    const coreSubs = [];
    const seen = new Set();
    for (const s of state.routine) {
      if (isBreakSub(s)) continue;
      if (!seen.has(s.subjectId)) {
        seen.add(s.subjectId);
        coreSubs.push(s);
      }
    }
    for (const s of coreSubs) {
      if (!existingIds.has(s.subjectId)) {
        const ac = {
          subjectId: s.subjectId,
          name: s.subjectName || s.subjectId,
          shortCode: s.subjectId.slice(0, 6),
          units: []
        };
        await E.putItem('academics', ac);
        state.academics.push(ac);
      }
    }
    if (!state.syllabusSubId && state.academics.length) {
      state.syllabusSubId = state.academics[0].subjectId;
    }
  }

  async function ensureDefaultExams() {
    // Zero preset exams: exams appear only when user adds/uploads them or imports via QR / classmate link.
    if (!Array.isArray(state.settings.exams)) {
      state.settings.exams = [];
    }
  }

  /* ---- Render Dispatcher ---- */
  function getInitials(name) {
    const parts = String(name || 'S').trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return 'S';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function updateTopbar() {
    const bar = document.getElementById('appTopbar');
    if (!bar) return;
    if (!state.settings.onboardingComplete) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const av = document.getElementById('topbarAvatar');
    const divEl = document.getElementById('topbarDivLabel');
    const pBtn = document.getElementById('globalProfileBtn');
    const nBtn = document.getElementById('globalNoticesBtn');
    const nBadge = document.getElementById('topbarNoticeBadge');
    const hBtn = document.getElementById('topbarHomeBtn');
    if (av) av.textContent = getInitials(state.settings.studentName);
    if (divEl) divEl.textContent = `${state.settings.className || ''}${state.settings.division ? ' • ' + state.settings.division : ''}`.trim();
    if (nBtn) {
      const upCnt = (Array.isArray(state.settings.notices) ? state.settings.notices : []).filter((n) => (n.dateISO || '') >= state.todayISO).length;
      if (nBadge) {
        nBadge.textContent = String(upCnt);
        nBadge.classList.toggle('hidden', upCnt === 0);
      }
      nBtn.classList.toggle('active', state.tab === 'notices');
      nBtn.onclick = () => {
        openNoticesPage();
        if (mainView) mainView.scrollTo({ top: 0, behavior: 'smooth' });
      };
    }
    if (pBtn) {
      pBtn.setAttribute('aria-label', 'Profile');
      pBtn.classList.toggle('active', state.tab === 'profile');
      pBtn.onclick = () => {
        state.tab = 'profile';
        render();
        if (mainView) mainView.scrollTo({ top: 0, behavior: 'smooth' });
      };
    }
    if (hBtn) {
      hBtn.setAttribute('aria-label', 'Today (home)');
      hBtn.onclick = () => {
        state.tab = 'today';
        render();
        if (mainView) mainView.scrollTo({ top: 0, behavior: 'smooth' });
      };
    }
  }

  let _lastRenderedTab = null;

  function render() {
    updateTopbar();
    if (!state.settings.onboardingComplete) {
      bottomNav.classList.add('hidden');
      mainView.classList.add('is-onboarding');
      renderOnboarding();
      return;
    }

    bottomNav.classList.remove('hidden');
    mainView.classList.remove('is-onboarding');

    document.querySelectorAll('.nav-btn').forEach((btn) => {
      const active = btn.dataset.tab === state.tab;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    });
    if (window.BnkMotion) window.BnkMotion.glideTabPill(state.tab);
    try {
      const wantHash = '#' + state.tab;
      if (location.hash !== wantHash && !location.hash.includes('#share=')) {
        history.replaceState(null, '', location.pathname + location.search + wantHash);
      }
    } catch (_) {}

    const doRenderTab = () => {
      switch (state.tab) {
        case 'today': renderToday(); break;
        case 'routine': renderRoutine(); break;
        case 'bunk': renderBunk(); break;
        case 'syllabus': renderSyllabus(); break;
        case 'exams': renderExams(); break;
        case 'profile': renderProfile(); break;
        case 'notices': renderNotices(); break;
        default: renderToday();
      }
      if (mainView) mainView.scrollTop = 0;
      if (window.BnkMotion) window.BnkMotion.enhanceView(mainView, state.tab);
    };

    const tabChanged = _lastRenderedTab !== null && _lastRenderedTab !== state.tab;
    if (tabChanged && !state._navPopping) {
      if (!Array.isArray(state.navHistory)) state.navHistory = [];
      if (state.navHistory[state.navHistory.length - 1] !== _lastRenderedTab) {
        state.navHistory.push(_lastRenderedTab);
        if (state.navHistory.length > 30) state.navHistory.shift();
      }
    }
    state._navPopping = false;
    _lastRenderedTab = state.tab;
    if (window.BnkMotion && tabChanged) {
      window.BnkMotion.runSkeletonHandoff(mainView, doRenderTab, 110);
    } else {
      doRenderTab();
    }
  }

  function goBack() {
    if (modalBackdrop && modalBackdrop.classList.contains('open')) {
      closeModal();
      return true;
    }
    if (!state.settings.onboardingComplete) {
      if (state.onboardingStep > 1) {
        state.onboardingStep -= 1;
        renderOnboarding();
        return true;
      }
      return false;
    }
    if (Array.isArray(state.navHistory) && state.navHistory.length > 0) {
      const prev = state.navHistory.pop();
      if (prev && prev !== state.tab) {
        state._navPopping = true;
        state.tab = prev;
        render();
        if (mainView) mainView.scrollTo({ top: 0, behavior: 'smooth' });
        return true;
      }
    }
    if (state.tab === 'notices') {
      state._navPopping = true;
      state.tab = 'routine';
      render();
      if (mainView) mainView.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    }
    if (state.tab !== 'today') {
      state._navPopping = true;
      state.tab = 'today';
      render();
      if (mainView) mainView.scrollTo({ top: 0, behavior: 'smooth' });
      return true;
    }
    return false;
  }

  const DEPT_OPTIONS = ['AIDS', 'CSE', 'ECE', 'IT', 'AIML', 'DS', 'MECH', 'CIVIL', 'CYBER', 'MBA', 'OTHER'];
  const YEAR_OPTIONS = ['FE', 'SE', 'TE', 'BE'];
  const DIV_OPTIONS = ['A', 'B', 'C', 'D'];

  function inferProfileDeptYearDiv(src) {
    const s = src || {};
    const dept = S.normDeptCode(s.department || s.className || 'AIDS') || 'AIDS';
    const year = S.normYearCode(s.year || s.className || 'SE') || 'SE';
    const div = S.normDivCode(s.division || 'C') || 'C';
    return {
      department: DEPT_OPTIONS.includes(dept) ? dept : 'OTHER',
      year: YEAR_OPTIONS.includes(year) ? year : 'SE',
      division: DIV_OPTIONS.includes(div) ? div : 'A'
    };
  }

  async function applyMixedSyllabusText(rawText, profile) {
    if (!rawText || !S.parseMixedSyllabusForProfile) return { matched: 0, skipped: 0, subjects: [] };
    const routineIds = (state.routine || []).map((r) => r.subjectId).filter(Boolean);
    const parsed = S.parseMixedSyllabusForProfile(rawText, profile || state.settings, routineIds);
    let added = 0;
    for (const sub of (parsed.subjects || [])) {
      const existing = state.academics.find((a) => a.subjectId.toLowerCase() === sub.subjectId.toLowerCase());
      const mergedUnits = (sub.units || []).map((u, idx) => {
        const prevU = existing && Array.isArray(existing.units) ? existing.units.find((x) => (x.num || x.unit) === u.num) : null;
        const prevTopics = prevU && Array.isArray(prevU.topics) ? prevU.topics : [];
        return {
          num: u.num || (idx + 1),
          title: u.title || `Unit ${idx + 1}`,
          topics: (u.topics || []).map((t) => {
            const tLbl = (t.title || t.name || '').toLowerCase(); const pt = prevTopics.find((x) => (x.title || x.name || '').toLowerCase() === tLbl);
            return pt ? { ...t, collegeDone: Boolean(pt.collegeDone), selfDone: Boolean(pt.selfDone) } : t;
          })
        };
      });
      const rec = existing
        ? { ...existing, units: mergedUnits.length ? mergedUnits : existing.units, shortCode: existing.shortCode || sub.shortCode || sub.subjectId }
        : { subjectId: sub.subjectId, shortCode: sub.shortCode || sub.subjectId, units: mergedUnits, syllabusText: '', updatedAt: Date.now() };
      await E.putItem('academics', rec);
      const idx = state.academics.findIndex((a) => a.subjectId === rec.subjectId);
      if (idx >= 0) state.academics[idx] = rec; else state.academics.push(rec);
      added++;
    }
    return { matched: added, skipped: (parsed.skippedSections || []).length, subjects: parsed.subjects || [] };
  }

  function renderProfile() {
    const s = state.settings;
    const summary = E.calcAttendanceSummary(state.routine, state.attendance, s);
    const overall = summary.overall;
    const pctStr = (overall.C > 0 && overall.hasData !== false) ? overall.pct.toFixed(1) + '%' : '—';
    const pfGroups = subjectGroups();
    const subCount = pfGroups.length;
    const regCount = pfGroups.filter((g) => g.kind === 'regular').length;
    const mixedCount = pfGroups.filter((g) => g.kind === 'mixed').length;
    const optCount = pfGroups.filter((g) => g.kind === 'optional').length;
    const breakCount = pfGroups.filter((g) => g.kind === 'break').length;
    const dupGroups = duplicateCanonicalGroups();
    const sylCount = (state.academics || []).filter((a) => (a.syllabusText || '').trim() || (a.units || []).some((u) => u.syllabusText)).length;
    const fileCount = (state.files || []).length;
    const hasPhoto = (state.files || []).some((f) => f.fileId === 'timetable_photo');
    const examCount = (s.examSchedules || []).length;
    const holCount = (s.holidays || []).length;

    mainView.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:12px;padding-bottom:18px">
        <div class="subpage-back-row">
          <button class="icon-circle-btn" id="profileBackBtn" type="button" title="Back" aria-label="Back">←</button>
          <h1 class="screen-title" style="font-size:26px"><span class="screen-title-underline">Profile</span> ${SVG.sparks}</h1>
        </div>
        <!-- Hero Identity Card -->
        <div class="sketch-card dog-ear">
          <div class="profile-hero">
            <div class="profile-avatar-lg">${esc(getInitials(s.studentName))}</div>
            <div style="min-width:0;flex:1">
              <div style="font-family:var(--font-sketch);font-size:26px;font-weight:700;line-height:1.05;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.studentName || 'Student')}</div>
              <div class="sub-caption" style="margin-top:3px">${esc(s.className || 'Class')} • ${esc(s.division || 'Set division')}</div>
              <div style="font-size:11px;opacity:.65;margin-top:2px">${esc(s.college || 'ADYPU')} • Target ${esc(s.targetPct || 75)}%</div>
            </div>
            <div style="text-align:right;flex-shrink:0">
              <div class="safe-stamp" style="font-size:14px">${pctStr}</div>
              <div style="font-size:10px;opacity:.65;margin-top:3px">Attendance</div>
            </div>
          </div>
          <div class="profile-stat-grid">
            <div class="profile-stat-box"><div class="profile-stat-num">${(state.routine || []).length}</div><div class="profile-stat-lbl">Classes</div></div>
            <div class="profile-stat-box"><div class="profile-stat-num">${subCount}</div><div class="profile-stat-lbl">Subjects</div></div>
            <div class="profile-stat-box"><div class="profile-stat-num">${sylCount}</div><div class="profile-stat-lbl">Syllabus</div></div>
            <div class="profile-stat-box"><div class="profile-stat-num">${fileCount}</div><div class="profile-stat-lbl">Files</div></div>
          </div>
        </div>

        <!-- Search / Install / Storage / Theme -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div class="profile-section-title" style="margin-bottom:0">App v${APP_VERSION} • Tools</div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfSearchBtn" type="button">Search</button>
            <button class="sketch-btn sketch-btn-sm" id="pfHistoryBtn" type="button">Attendance History</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfInstallBtn" type="button">Install App</button>
            <button class="sketch-btn sketch-btn-sm" id="pfThemeBtn" type="button" aria-pressed="${s.theme === 'chalk'}">${s.theme === 'chalk' ? 'Paper Mode' : 'Chalk Mode'}</button>
          </div>
          <div class="sub-caption" id="pfInstallHint"></div>
          <div class="sub-caption" id="pfStorageStatus">Checking storage…</div>
          <div class="sub-caption">${esc(backupAgeText())}</div>
        </div>

        <!-- Share to Classmate -->
        <div class="sketch-card" style="background:#fff">
          <div class="profile-section-title">Same Division Share</div>
          <div style="font-size:12px;opacity:.8;margin-bottom:8px;line-height:1.4">
            Share with a classmate in your division — routine, syllabus, exams &amp; holidays come <b>prefilled</b>.
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="pfShareClassmateBtn" type="button">
            Share to Classmate (Pre-filled Link)
          </button>
        </div>

        <!-- Inline Subject Toggles (Important vs Optional) -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div class="profile-section-title" style="margin-bottom:0">Subjects (${regCount} Regular • ${mixedCount} Mixed • ${optCount} Optional${breakCount ? ` • ${breakCount} Break` : ''})</div>
          </div>
          <div style="font-size:11px;opacity:.7;line-height:1.35">
            Tap to switch between <b>Regular</b> (counted in Attendance &amp; Compare) and <b>Optional</b> (hidden in Compare &amp; Bunk). <b>Mixed</b> = some slots regular, some optional.
          </div>
          ${dupGroups.length ? `<div class="bunk-alert-banner"><div style="font-weight:800;font-size:13px">Possible duplicate subjects</div><div class="sub-caption">${dupGroups.map((d) => esc(d.ids.join(' / ')) + ' look like the same subject — use Merge below').join('<br/>')}</div></div>` : ''}
          <input class="input" id="pfSubFilter" placeholder="Search subjects…" value="${esc(state.profileSubjectFilter)}" aria-label="Subject search" />
          <div style="display:flex;flex-direction:column;gap:6px">
            ${(() => {
              const map = new Map();
              for (const sl of (state.routine || [])) {
                const key = sl.subjectId || sl.subjectName || 'Unknown';
                if (!map.has(key)) map.set(key, { subjectId: key, slots: [], isOptional: true });
                const entry = map.get(key);
                entry.slots.push(sl);
                if (sl.type !== 'optional') entry.isOptional = false;
              }
              const list = [...map.values()].sort((a, b) => a.subjectId.localeCompare(b.subjectId));
              if (!list.length) return '<div style="font-size:12px;opacity:.65">No subjects loaded yet.</div>';
              return list.map((it) => {
                const isLab = it.slots.some((x) => x.type === 'lab' || x._origType === 'lab');
                const grp = pfGroups.find((g) => g.subjectId === it.subjectId) || {};
                const label = grp.kind === 'break' ? 'Break' : grp.kind === 'mixed' ? 'Mixed' : it.isOptional ? 'Optional' : (isLab ? 'Lab (Regular)' : 'Regular');
                const style = it.isOptional
                  ? 'border:1.5px dashed #111;background:#fff;color:#111'
                  : 'border:1.5px solid #111;background:#111;color:#fff';
                return `
                  <div class="pf-sub-row" data-search="${esc(it.subjectId.toLowerCase())}" style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 9px;border:1.5px solid #111;border-radius:10px;background:#fff">
                    <div style="min-width:0">
                      <div style="font-weight:700;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.subjectId)}</div>
                      <div style="font-size:10px;opacity:.7">${it.slots.length}/wk • ${grp.kind === 'break' ? 'Break — excluded from attendance' : grp.kind === 'mixed' ? 'Mixed: regular & optional' : it.isOptional ? 'Hidden in Compare' : 'Shown in Compare'}</div>
                    </div>
                    <div style="display:flex;gap:4px;flex-shrink:0">
                      ${grp.kind === 'break'
                        ? `<button type="button" class="sketch-btn sketch-btn-sm pf-break-remove" data-sub="${esc(it.subjectId)}" style="font-size:11px;white-space:nowrap;border-color:#b91c1c;color:#b91c1c">Break — Remove</button>`
                        : `<button type="button" class="sketch-btn sketch-btn-sm pf-sub-merge" data-sub="${esc(it.subjectId)}" style="font-size:11px;white-space:nowrap">Merge</button>
                           <button type="button" class="sketch-btn sketch-btn-sm pf-sub-toggle" data-sub="${esc(it.subjectId)}" aria-pressed="${!it.isOptional}" style="font-size:11px;white-space:nowrap;${style}">${label}</button>`}
                    </div>
                  </div>
                `;
              }).join('');
            })()}
          </div>
        </div>

        <!-- Update Timetable (Same options as Setup Step 2) -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div class="profile-section-title" style="margin-bottom:0">Update Timetable</div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfUploadTtBtn" type="button">${hasPhoto ? 'Replace Photo' : 'Upload Photo'}</button>
            <button class="sketch-btn sketch-btn-sm" id="pfScanQrBtn" type="button">${SVG.qr} Scan QR</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfEditRoutineBtn" type="button">Edit Slots</button>
            ${hasPhoto ? `<button class="sketch-btn sketch-btn-sm" id="pfViewPhotoBtn" type="button">View Photo</button>` : `<button class="sketch-btn sketch-btn-sm" id="pfMyQrBtnInline" type="button">My QR Codes</button>`}
          </div>
        </div>

        <!-- Update Syllabus (Same options as Setup Step 4) -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <div class="profile-section-title" style="margin-bottom:0">Update Syllabus (${sylCount} Saved)</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px">
            ${(() => {
              const seen = new Set();
              const ordered = [];
              for (const sl of (state.routine || [])) {
                const id = sl.subjectId || sl.subjectName;
                if (!id || seen.has(id)) continue;
                seen.add(id);
                ordered.push({ subjectId: id, isOptional: sl.type === 'optional' });
              }
              ordered.sort((a, b) => (a.isOptional === b.isOptional ? a.subjectId.localeCompare(b.subjectId) : (a.isOptional ? 1 : -1)));
              if (!ordered.length) return '<div style="font-size:12px;opacity:.65">No subjects loaded yet.</div>';
              const acMap = new Map((state.academics || []).map((a) => [a.subjectId, a]));
              return ordered.map((it) => {
                const ac = acMap.get(it.subjectId) || {};
                const hasFile = (state.files || []).some((f) => f.subjectId === it.subjectId && f.kind === 'pdf');
                return `
                  <div style="border:1.5px solid #111;border-radius:10px;padding:7px 9px;background:#fff;display:flex;flex-direction:column;gap:5px">
                    <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                      <div style="font-weight:700;font-size:12px">${esc(it.subjectId)} ${it.isOptional ? '<span style="font-size:10px;opacity:.6">(Optional)</span>' : ''}</div>
                      <button type="button" class="sketch-btn sketch-btn-sm pf-syl-pdf" data-sub="${esc(it.subjectId)}" style="font-size:10px;padding:3px 7px">${hasFile ? 'PDF ✓' : '+ PDF'}</button>
                    </div>
                    <textarea class="input pf-syl-text" data-sub="${esc(it.subjectId)}" rows="2" placeholder="Paste syllabus topics / units..." style="font-size:11px;padding:5px 7px;resize:vertical">${esc(ac.syllabusText || '')}</textarea>
                  </div>
                `;
              }).join('');
            })()}
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="pfSaveSylBtn" type="button">Save Syllabus Changes</button>
        </div>

        <!-- Quick Tools -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div class="profile-section-title" style="margin-bottom:0">Routine &amp; Academics</div>
          <button class="sketch-btn sketch-btn-sm btn-block" id="pfOptionalBtn" type="button">Manage Friend &amp; My Optional Classes</button>
          <button class="sketch-btn sketch-btn-sm btn-block" id="pfAcadCalBtn" type="button">Academic Calendar (${holCount} Holidays • ${examCount} Exams)</button>
          <button class="sketch-btn sketch-btn-sm btn-block" id="pfMyQrBtn" type="button">${SVG.qr} My Individual QR Codes</button>
        </div>

        <!-- Backup & Restore -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div class="profile-section-title" style="margin-bottom:0">Backup &amp; Restore</div>
          <button class="sketch-btn sketch-btn-sm btn-block" id="pfBackupDocBtn" type="button">Backup Doc (.doc) — Notes, Syllabus &amp; Timetable</button>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfExportJsonBtn" type="button">Backup JSON</button>
            <button class="sketch-btn sketch-btn-sm" id="pfImportJsonBtn" type="button">Restore JSON</button>
          </div>
        </div>

        <!-- Edit Details -->
        ${(() => {
          const pd = inferProfileDeptYearDiv(s);
          return `
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:9px">
          <div class="profile-section-title" style="margin-bottom:0">Edit Profile Details (Dept &amp; Division)</div>
          <div class="field"><label for="pfName">Your Name</label><input class="input" id="pfName" value="${esc(s.studentName || '')}" /></div>
          <div style="display:grid;grid-template-columns:1.2fr 0.9fr 0.9fr;gap:8px">
            <div class="field">
              <label for="pfDept">Department</label>
              <select class="input" id="pfDept">${DEPT_OPTIONS.map((d) => `<option value="${d}" ${pd.department === d ? 'selected' : ''}>${d}</option>`).join('')}</select>
            </div>
            <div class="field">
              <label for="pfYear">Year</label>
              <select class="input" id="pfYear">${YEAR_OPTIONS.map((y) => `<option value="${y}" ${pd.year === y ? 'selected' : ''}>${y}</option>`).join('')}</select>
            </div>
            <div class="field">
              <label for="pfDiv">Division</label>
              <select class="input" id="pfDiv">${DIV_OPTIONS.map((dv) => `<option value="Div ${dv}" ${pd.division === dv ? 'selected' : ''}>Div ${dv}</option>`).join('')}</select>
            </div>
          </div>
          <div class="field"><label for="pfClass">Class Label (Auto-synced)</label><input class="input" id="pfClass" value="${esc(s.className || (pd.year + ' ' + pd.department))}" /></div>
          <div class="form-row">
            <div class="field"><label for="pfCollege">College</label><input class="input" id="pfCollege" value="${esc(s.college || 'ADYPU')}" /></div>
            <div class="field"><label for="pfTarget">Min Attendance %</label><input class="input num" id="pfTarget" type="number" min="50" max="95" value="${esc(s.targetPct || 75)}" /></div>
          </div>
          <div class="sub-caption" style="font-size:11px">Changing Department or Division auto-refilters your saved Mixed Syllabus — attendance stays safe.</div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="pfSaveBtn" type="button">Save Profile</button>
        </div>`;
        })()}

        <!-- v3.0 Power Tools -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div class="profile-section-title" style="margin-bottom:0">Power Tools &amp; Academics (v3.2)</div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfGpaBtn" type="button">CGPA &amp; Predict</button>
            <button class="sketch-btn sketch-btn-sm" id="pfPyqBtn" type="button">PYQ Vault</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfStudyBtn" type="button">Study Timer &amp; Plan</button>
            <button class="sketch-btn sketch-btn-sm" id="pfPoliciesBtn" type="button">Subject Targets</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfSemArchiveBtn" type="button">Semesters (${(s.semesterArchives || []).length})</button>
            <button class="sketch-btn sketch-btn-sm" id="pfDateOvBtn" type="button">Extra / Sub Class</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfSecureBackupBtn" type="button">Encrypted Backup</button>
            <button class="sketch-btn sketch-btn-sm" id="pfAcademicPdfBtn" type="button">PDF Report</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfTodayCustomBtn" type="button">Customise Today</button>
            <button class="sketch-btn sketch-btn-sm" id="pfUndoBtn" type="button">Undo (${(state.undoStack || []).length})</button>
            <button class="sketch-btn sketch-btn-sm" id="pfRedoBtn" type="button">Redo (${(state.redoStack || []).length})</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfAliasesBtn" type="button">OCR Aliases (${Object.keys(s.ocrAliases || {}).length})</button>
            <button class="sketch-btn sketch-btn-sm" id="pfAuditLogBtn" type="button">Audit Log</button>
          </div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="pfSundayToggleBtn" type="button">Sunday Batch: ${s.includeSunday ? 'ON' : 'OFF'}</button>
            <button class="sketch-btn sketch-btn-sm" id="pfPinLockBtn" type="button">PIN Lock: ${s.pinHash ? 'ON' : 'OFF'}</button>
          </div>
        </div>

        <!-- Setup & Reset -->
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div class="profile-section-title" style="margin-bottom:0">Setup &amp; Reset</div>
          <button class="sketch-btn sketch-btn-sm btn-block" id="pfRerunObBtn" type="button" style="border-style:dashed">
            ↺ Re-run Setup Wizard (Schedule → Subjects → Syllabus)
          </button>
          <button class="sketch-btn sketch-btn-sm btn-block" id="pfResetAppBtn" type="button" style="border-color:#b91c1c;color:#b91c1c">
            Reset App (Delete All Data &amp; Start Fresh)
          </button>
        </div>
      </div>
    `;

    const profileBackBtn = document.getElementById('profileBackBtn');
    if (profileBackBtn) profileBackBtn.onclick = () => goBack();
    document.getElementById('pfShareClassmateBtn').onclick = openShareClassmateModal;
    const pfGpaBtn = document.getElementById('pfGpaBtn');
    if (pfGpaBtn) pfGpaBtn.onclick = openGpaInternalsModal;
    const pfPyqBtn = document.getElementById('pfPyqBtn');
    if (pfPyqBtn) pfPyqBtn.onclick = openPyqModal;
    const pfStudyBtn = document.getElementById('pfStudyBtn');
    if (pfStudyBtn) pfStudyBtn.onclick = openStudyPlanModal;
    const pfPoliciesBtn = document.getElementById('pfPoliciesBtn');
    if (pfPoliciesBtn) pfPoliciesBtn.onclick = openPoliciesModal;
    const pfAliasesBtn = document.getElementById('pfAliasesBtn');
    if (pfAliasesBtn) pfAliasesBtn.onclick = openOcrAliasesModal;
    const pfSemArchiveBtn = document.getElementById('pfSemArchiveBtn');
    if (pfSemArchiveBtn) pfSemArchiveBtn.onclick = openSemesterArchiveModal;
    const pfSundayToggleBtn = document.getElementById('pfSundayToggleBtn');
    if (pfSundayToggleBtn) pfSundayToggleBtn.onclick = async () => {
      const next = !state.settings.includeSunday;
      state.settings.includeSunday = next;
      window.__bnkIncludeSunday = next;
      await E.setSetting('includeSunday', next);
      toast(next ? 'Sunday batch enabled' : 'Sunday batch disabled');
      renderProfile();
    };
    const pfPinLockBtn = document.getElementById('pfPinLockBtn');
    if (pfPinLockBtn) pfPinLockBtn.onclick = openPinLockModal;
    const pfDateOvBtn = document.getElementById('pfDateOvBtn');
    if (pfDateOvBtn) pfDateOvBtn.onclick = openDateOverrideModal;
    const pfSecureBackupBtn = document.getElementById('pfSecureBackupBtn');
    if (pfSecureBackupBtn) pfSecureBackupBtn.onclick = openSecureBackupModal;
    const pfAcademicPdfBtn = document.getElementById('pfAcademicPdfBtn');
    if (pfAcademicPdfBtn) pfAcademicPdfBtn.onclick = openAcademicPdfReport;
    const pfAuditLogBtn = document.getElementById('pfAuditLogBtn');
    if (pfAuditLogBtn) pfAuditLogBtn.onclick = openAuditLogModal;
    const pfTodayCustomBtn = document.getElementById('pfTodayCustomBtn');
    if (pfTodayCustomBtn) pfTodayCustomBtn.onclick = openTodayCustomiserModal;
    const pfUndoBtn = document.getElementById('pfUndoBtn');
    if (pfUndoBtn) pfUndoBtn.onclick = performUndo;
    const pfRedoBtn = document.getElementById('pfRedoBtn');
    if (pfRedoBtn) pfRedoBtn.onclick = performRedo;
    document.getElementById('pfSearchBtn').onclick = openGlobalSearchModal;
    document.getElementById('pfHistoryBtn').onclick = () => openHistoryModal('');
    document.getElementById('pfThemeBtn').onclick = async () => {
      const next = state.settings.theme === 'chalk' ? 'paper' : 'chalk';
      state.settings.theme = next; applyTheme(next);
      await E.setSetting('theme', next); renderProfile();
    };
    const pfInstallHint = document.getElementById('pfInstallHint');
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent || '');
    if (pfInstallHint) pfInstallHint.textContent = deferredInstallPrompt
      ? 'Install for full-screen offline access from your home screen.'
      : isIOS ? 'iPhone: Safari Share button → "Add to Home Screen" dabao.'
      : 'Use browser menu (⋮) → "Install app / Add to Home Screen".';
    document.getElementById('pfInstallBtn').onclick = async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        try { await deferredInstallPrompt.userChoice; } catch (_) {}
        deferredInstallPrompt = null;
      } else if (isIOS) toast('Safari Share → Add to Home Screen dabao');
      else toast('Browser menu (⋮) → Install app / Add to Home Screen');
    };
    (async () => {
      const el = document.getElementById('pfStorageStatus');
      if (!el) return;
      try {
        const st = (E && typeof E.checkStorageStatus === 'function') ? await E.checkStorageStatus() : null;
        if (st) el.textContent = `Storage: ${st.persisted ? 'Persistent ✓' : 'Not persistent — export regular backups'} • Usage ~${st.usageMB != null ? st.usageMB : '?'} MB${st.quotaMB ? ' / ' + st.quotaMB + ' MB' : ''}`;
        else el.textContent = 'Storage status unavailable in this browser.';
      } catch (_) { el.textContent = 'Could not check storage status.'; }
    })();
    const pfFilter = document.getElementById('pfSubFilter');
    if (pfFilter) {
      const applyFilter = () => {
        const q = pfFilter.value.trim().toLowerCase();
        state.profileSubjectFilter = pfFilter.value;
        document.querySelectorAll('.pf-sub-row').forEach((row) => {
          row.style.display = (!q || row.dataset.search.includes(q)) ? '' : 'none';
        });
      };
      pfFilter.oninput = applyFilter;
      if (state.profileSubjectFilter) applyFilter();
    }
    document.querySelectorAll('.pf-break-remove').forEach((btn) => {
      btn.onclick = async () => {
        const subId = btn.dataset.sub;
        const slots = (state.routine || []).filter((sl) => (sl.subjectId || sl.subjectName) === subId);
        if (!confirm(`Delete ${slots.length} break slot(s) for "${subId}"? Attendance will not be affected.`)) return;
        for (const sl of slots) await E.deleteItem('routine', sl.slotId);
        state.routine = state.routine.filter((sl) => (sl.subjectId || sl.subjectName) !== subId);
        toast('Break slots hataye ✓'); renderProfile();
      };
    });
    document.querySelectorAll('.pf-sub-merge').forEach((btn) => {
      btn.onclick = async () => {
        const from = btn.dataset.sub;
        const others = subjectGroups().filter((g) => g.subjectId !== from && g.kind !== 'break').map((g) => g.subjectId);
        const to = (prompt(`Merge "${from}" into which subject?\nAvailable: ${others.join(', ')}`, canonId(from) !== from ? canonId(from) : (others[0] || '')) || '').trim();
        if (!to) return;
        if (to === from) { toast('Cannot merge into the same subject'); return; }
        if (!confirm(`Merge all classes, attendance, and syllabus from "${from}" into "${to}"?`)) return;
        try {
          if (E && typeof E.mergeSubjects === 'function') await E.mergeSubjects(from, to);
          else {
            for (const sl of state.routine.filter((x) => x.subjectId === from)) { sl.subjectId = to; sl.subjectName = to; await E.putItem('routine', sl); }
            for (const a of state.attendance.filter((x) => x.subjectId === from)) { a.subjectId = to; a.subjectName = to; await E.putItem('attendance', a); }
          }
          await loadAllData(); await syncAcademicsFromRoutine();
          toast(`Merged "${from}" → "${to}" ✓`); renderProfile();
        } catch (err) { toast('Merge fail: ' + err.message); }
      };
    });
    document.querySelectorAll('.pf-sub-toggle').forEach((btn) => {
      btn.onclick = async () => {
        await flushProfileSyllabusTexts();
        const subjectId = btn.dataset.sub;
        const matching = (state.routine || []).filter((sl) => (sl.subjectId || sl.subjectName) === subjectId);
        if (!matching.length) return;
        const makeRegular = matching.every((sl) => sl.type === 'optional');
        for (const sl of matching) {
          if (makeRegular) {
            sl.type = sl._origType || (/lab/i.test(subjectId) ? 'lab' : 'theory');
          } else {
            sl._origType = sl.type === 'optional' ? (sl._origType || 'theory') : sl.type;
            sl.type = 'optional';
          }
          await E.putItem('routine', sl);
        }
        await syncAcademicsFromRoutine();
        toast(makeRegular ? `${subjectId} counted as Regular` : `${subjectId} marked Optional`);
        renderProfile();
      };
    });
    document.getElementById('pfOptionalBtn').onclick = openOptionalManagerModal;
    document.getElementById('pfAcadCalBtn').onclick = openAcademicCalendarModal;
    document.getElementById('pfMyQrBtn').onclick = () => openQrHubModal('profile');
    const vpBtn = document.getElementById('pfViewPhotoBtn');
    if (vpBtn) {
      vpBtn.onclick = () => {
        const rec = state.files.find((f) => f.fileId === 'timetable_photo');
        if (rec) openStoredFile(rec);
      };
    }
    const myQrInline = document.getElementById('pfMyQrBtnInline');
    if (myQrInline) myQrInline.onclick = () => openQrHubModal('profile');
    const scanQrBtn = document.getElementById('pfScanQrBtn');
    if (scanQrBtn) scanQrBtn.onclick = () => openQrScannerModal(false, { autoSaveAsFriend: false });
    const editRtBtn = document.getElementById('pfEditRoutineBtn');
    if (editRtBtn) editRtBtn.onclick = () => { state.tab = 'routine'; render(); };
    const upTtBtn = document.getElementById('pfUploadTtBtn');
    if (upTtBtn) {
      upTtBtn.onclick = () => {
        hiddenOcrInput.value = '';
        hiddenOcrInput.onchange = async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          if (!validatePhotoFile(file)) return;
          try {
            const compressed = await E.compressImageFile(file, 1600, 0.78);
            const rec = {
              fileId: 'timetable_photo',
              kind: 'timetable',
              name: file.name || 'timetable.jpg',
              blob: compressed,
              updatedAt: Date.now()
            };
            await E.putItem('files', rec);
            const fIdx = state.files.findIndex((x) => x.fileId === 'timetable_photo');
            if (fIdx >= 0) state.files[fIdx] = rec; else state.files.push(rec);
            toast('Timetable photo updated ✓ Scanning…');
            try {
              const res = await S.scanTimetablePhoto(file, () => {});
              openOcrEditorModal(res.parsedSlots, false, { rawText: res.rawText, method: res.method });
            } catch (err) {
              toast('Photo saved! Edit slots manually.');
              renderProfile();
            }
          } catch (err) {
            toast('Photo load error: ' + err.message);
          }
        };
        hiddenOcrInput.click();
      };
    }
    document.querySelectorAll('.pf-syl-pdf').forEach((btn) => {
      btn.onclick = () => {
        activeFileUploadSubId = btn.dataset.sub;
        hiddenPdfInput.value = '';
        hiddenPdfInput.click();
      };
    });
    const saveSylBtn = document.getElementById('pfSaveSylBtn');
    if (saveSylBtn) {
      saveSylBtn.onclick = async () => {
        let saved = 0;
        const textareas = document.querySelectorAll('.pf-syl-text');
        for (const ta of textareas) {
          const subId = ta.dataset.sub;
          const val = ta.value.trim();
          let rec = (state.academics || []).find((a) => a.subjectId === subId);
          if (!rec && !val) continue;
          if (!rec) {
            rec = { subjectId: subId, subjectName: subId, units: [], syllabusText: val };
            state.academics.push(rec);
          } else {
            if ((rec.syllabusText || '') === val) continue;
            rec.syllabusText = val;
          }
          await E.putItem('academics', rec);
          saved++;
        }
        toast(saved ? `Syllabus updated (${saved} subject${saved > 1 ? 's' : ''}) ✓` : 'No syllabus changes');
        renderProfile();
      };
    }
    async function flushProfileSyllabusTexts() {
      for (const ta of document.querySelectorAll('.pf-syl-text')) {
        const subId = ta.dataset.sub; const val = ta.value.trim();
        let rec = (state.academics || []).find((a) => a.subjectId === subId);
        if (!rec && !val) continue;
        if (!rec) { rec = { subjectId: subId, subjectName: subId, units: [], syllabusText: val }; state.academics.push(rec); }
        else { if ((rec.syllabusText || '') === val) continue; rec.syllabusText = val; }
        await E.putItem('academics', rec);
      }
    }
    document.querySelectorAll('.pf-syl-text').forEach((ta) => {
      ta.addEventListener('input', () => {
        clearTimeout(syllabusAutosaveTimer);
        syllabusAutosaveTimer = setTimeout(async () => { await flushProfileSyllabusTexts(); toast('Syllabus autosave ✓', 1200); }, 800);
      });
    });
    document.getElementById('pfBackupDocBtn').onclick = exportBackupDoc;
    document.getElementById('pfExportJsonBtn').onclick = exportBackupDownload;
    document.getElementById('pfImportJsonBtn').onclick = () => hiddenJsonImport.click();
    const pfDeptEl = document.getElementById('pfDept');
    const pfYearEl = document.getElementById('pfYear');
    const pfClassEl = document.getElementById('pfClass');
    if (pfDeptEl && pfYearEl && pfClassEl) {
      const syncClass = () => { pfClassEl.value = `${pfYearEl.value} ${pfDeptEl.value}`; };
      pfDeptEl.onchange = syncClass;
      pfYearEl.onchange = syncClass;
    }
    document.getElementById('pfSaveBtn').onclick = async () => {
      const deptVal = (document.getElementById('pfDept') && document.getElementById('pfDept').value) || 'AIDS';
      const yearVal = (document.getElementById('pfYear') && document.getElementById('pfYear').value) || 'SE';
      const divVal = document.getElementById('pfDiv').value.trim();
      if (!divVal) { toast('Enter your division'); document.getElementById('pfDiv').focus(); return; }
      const tgtVal = targetPctValid(document.getElementById('pfTarget'));
      if (tgtVal === null) return;
      const prevKey = `${state.settings.department || ''}|${state.settings.year || ''}|${state.settings.division || ''}`;
      state.settings.studentName = document.getElementById('pfName').value.trim() || 'Student';
      state.settings.department = deptVal;
      state.settings.year = yearVal;
      state.settings.className = document.getElementById('pfClass').value.trim() || `${yearVal} ${deptVal}`;
      state.settings.division = divVal;
      state.settings.college = document.getElementById('pfCollege').value.trim() || 'ADYPU';
      state.settings.targetPct = tgtVal;
      await E.setSetting('studentName', state.settings.studentName);
      await E.setSetting('department', deptVal);
      await E.setSetting('year', yearVal);
      await E.setSetting('className', state.settings.className);
      await E.setSetting('division', state.settings.division);
      await E.setSetting('college', state.settings.college);
      await E.setSetting('targetPct', state.settings.targetPct);
      await E.setSetting('profileName', `${state.settings.className} (${state.settings.division})`);
      const newKey = `${deptVal}|${yearVal}|${divVal}`;
      let extraMsg = '';
      if (prevKey !== newKey && state.settings.mixedSyllabusRaw) {
        const refilt = await applyMixedSyllabusText(state.settings.mixedSyllabusRaw, state.settings);
        if (refilt.matched > 0) extraMsg = ` • ${refilt.matched} syllabus subject(s) auto-synced`;
      }
      render();
      toast(`Profile saved (${yearVal} ${deptVal} ${divVal})${extraMsg} ✓`);
    };
    document.getElementById('pfRerunObBtn').onclick = async () => {
      state.settings.onboardingComplete = false;
      state.onboardingStep = 1;
      state.onboardingDraft.studentName = state.settings.studentName || '';
      state.onboardingDraft.className = state.settings.className || '';
      state.onboardingDraft.division = state.settings.division || '';
      state.onboardingDraft.college = state.settings.college || '';
      state.onboardingDraft.targetPct = state.settings.targetPct || 75;
      state.onboardingDraft.labWeightMode = state.settings.labWeightMode || 'hourly';
      state.onboardingDraft.semesterStart = state.settings.semesterStart || '';
      state.onboardingDraft.semesterEnd = state.settings.semesterEnd || '';
      state.onboardingDraft.customExams = (state.settings.exams || []).map((ex) => ({
        id: ex.id,
        name: ex.name || '',
        date: ex.date || '',
        units: Array.isArray(ex.units) ? ex.units : [],
        unitsStr: Array.isArray(ex.units) ? ex.units.join(',') : '',
        preset: ex.preset || 'CUSTOM'
      }));
      await E.setSetting('onboardingComplete', false);
      render();
    };
    document.getElementById('pfResetAppBtn').onclick = async () => {
      if (!confirmResetWithBackup()) return;
      await E.resetAllData();
      state.routine = [];
      state.attendance = [];
      state.academics = [];
      state.files = [];
      state.onboardingStep = 1;
      state.onboardingDraft = {
        studentName: '', className: '', division: '', college: '', targetPct: 75,
        labWeightMode: 'hourly', semesterStart: '', semesterEnd: '', customExams: [],
        collegeStart: '09:00', collegeEnd: '16:30', slotDurationMins: 60, lunchStart: '12:30', lunchEnd: '13:30',
        shortlist: [], builderSlots: [], selectedBuilderChip: '',
        photoPreviewUrl: null, rawPhotoFile: null, photoBlob: null, ocrSlots: null
      };
      await loadAllData();
      render();
      toast('App reset complete. Starting fresh setup.');
    };
  }

  /* =====================================================================
   * FIRST-TIME ONBOARDING (Step 1: Profile → Step 2: Timetable Photo Upload)
   * ===================================================================== */
  function renderOnboarding() {
    const d = state.onboardingDraft;
    const step = state.onboardingStep;

    const headerHtml = `
      <div style="text-align:center;margin-bottom:4px">
        <div class="sketch-logo" style="font-size:38px">bnkbud</div>
        <div class="sub-caption" style="margin-top:4px">Your College Routine, Attendance, Syllabus &amp; Exams — Offline.</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-bottom:4px">
        ${[
          [1, '1. Profile'],
          [2, '2. Routine'],
          [3, '3. Subjects'],
          [4, '4. Syllabus']
        ].map(([num, label]) => `
          <button class="sketch-btn sketch-btn-sm ${step === num ? 'sketch-btn-dark' : ''}" id="obStepTab${num}" type="button" style="font-size:11px;padding:6px 4px;line-height:1.15">${label}</button>
        `).join('')}
      </div>
    `;

    function bindTopTabs() {
      const t1 = document.getElementById('obStepTab1');
      const t2 = document.getElementById('obStepTab2');
      const t3 = document.getElementById('obStepTab3');
      const t4 = document.getElementById('obStepTab4');
      if (t1) t1.onclick = () => { state.onboardingStep = 1; renderOnboarding(); };
      if (t2) t2.onclick = () => {
        if (!d.studentName || !d.className || !d.division) {
          toast('Enter Name, Class/Branch, and Division first');
          return;
        }
        state.onboardingStep = 2;
        renderOnboarding();
      };
      if (t3) t3.onclick = () => {
        if (!(state.routine || []).length) {
          toast('Load or add your timetable first');
          return;
        }
        state.onboardingStep = 3;
        renderOnboarding();
      };
      if (t4) t4.onclick = () => {
        if (!(state.routine || []).length) {
          toast('Load or add your timetable first');
          return;
        }
        state.onboardingStep = 4;
        renderOnboarding();
      };
    }

    // ---- STEP 1: PROFILE ----
    if (step === 1) {
      mainView.innerHTML = `
        ${headerHtml}
        <div class="sketch-card dog-ear" style="display:flex;flex-direction:column;gap:11px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <h2 class="screen-title" style="font-size:28px"><span class="screen-title-underline">Create Profile</span> ${SVG.sparks}</h2>
            <span class="safe-stamp" style="font-size:12px">Step 1/4</span>
          </div>
          <div class="field">
            <label for="obName">Your Name *</label>
            <input class="input" id="obName" placeholder="e.g. Brajesh" value="${esc(d.studentName)}" autocomplete="given-name" />
          </div>
          ${(() => {
            const od = inferProfileDeptYearDiv(d);
            return `
          <div style="display:grid;grid-template-columns:1.2fr 0.9fr 0.9fr;gap:8px">
            <div class="field">
              <label for="obDept">Department *</label>
              <select class="input" id="obDept">${DEPT_OPTIONS.map((dp) => `<option value="${dp}" ${od.department === dp ? 'selected' : ''}>${dp}</option>`).join('')}</select>
            </div>
            <div class="field">
              <label for="obYear">Year *</label>
              <select class="input" id="obYear">${YEAR_OPTIONS.map((yr) => `<option value="${yr}" ${od.year === yr ? 'selected' : ''}>${yr}</option>`).join('')}</select>
            </div>
            <div class="field">
              <label for="obDiv">Division *</label>
              <select class="input" id="obDiv">${DIV_OPTIONS.map((dv) => `<option value="Div ${dv}" ${od.division === dv ? 'selected' : ''}>Div ${dv}</option>`).join('')}</select>
            </div>
          </div>
          <div class="field">
            <label for="obClass">Class Label (Auto-filled)</label>
            <input class="input" id="obClass" placeholder="e.g. SE AIDS" value="${esc(d.className || (od.year + ' ' + od.department))}" />
          </div>`;
          })()}
          <div class="form-row">
            <div class="field">
              <label for="obCollege">College / University</label>
              <input class="input" id="obCollege" placeholder="Your College Name" value="${esc(d.college)}" />
            </div>
            <div class="field">
              <label for="obTarget">Min. Attendance %</label>
              <input class="input num" id="obTarget" type="number" min="50" max="95" value="${esc(d.targetPct)}" />
            </div>
          </div>
          <div class="divider-dash"></div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
              <strong style="font-size:13px">College Rules &amp; Exam Pattern</strong>
              <span class="sub-caption" style="font-size:10.5px">Set yours (optional)</span>
            </div>
            <div class="field">
              <label for="obLabMode">Lab Attendance Weight</label>
              <select class="select" id="obLabMode">
                <option value="hourly" ${(d.labWeightMode || 'hourly') === 'hourly' ? 'selected' : ''}>Lab = 2 classes (Hourly)</option>
                <option value="session" ${d.labWeightMode === 'session' ? 'selected' : ''}>Lab = 1 session</option>
              </select>
            </div>
            <div class="form-row">
              <div class="field">
                <label for="obSemStart">Semester Start</label>
                <input class="input num" id="obSemStart" type="date" value="${esc(d.semesterStart || '')}" />
              </div>
              <div class="field">
                <label for="obSemEnd">Semester End</label>
                <input class="input num" id="obSemEnd" type="date" value="${esc(d.semesterEnd || '')}" />
              </div>
            </div>
            <div class="field">
              <label>Your College's Exams (${(d.customExams || []).length})</label>
              <div class="chip-row chip-row-wrap" style="gap:5px;margin-top:2px">
                <button class="sketch-btn sketch-btn-sm ob-add-ex" data-ex-name="Unit Test" data-ex-units="1,2" data-ex-type="UT" type="button" style="height:30px;min-height:30px;font-size:11px;padding:0 9px">+ Unit Test</button>
                <button class="sketch-btn sketch-btn-sm ob-add-ex" data-ex-name="Mid Term" data-ex-units="3,4,5" data-ex-type="MID" type="button" style="height:30px;min-height:30px;font-size:11px;padding:0 9px">+ Mid Term</button>
                <button class="sketch-btn sketch-btn-sm ob-add-ex" data-ex-name="End Term" data-ex-units="1,2,3,4,5" data-ex-type="END" type="button" style="height:30px;min-height:30px;font-size:11px;padding:0 9px">+ End Term</button>
                <button class="sketch-btn sketch-btn-sm ob-add-ex" data-ex-name="" data-ex-units="" data-ex-type="CUSTOM" type="button" style="height:30px;min-height:30px;font-size:11px;padding:0 9px">+ Custom</button>
              </div>
            </div>
            ${(d.customExams || []).length ? `
              <div style="display:flex;flex-direction:column;gap:6px">
                ${(d.customExams || []).map((ex, idx) => `
                  <div style="border:1.4px solid var(--ink);border-radius:10px;padding:7px 8px;background:var(--paper);display:flex;flex-direction:column;gap:5px">
                    <div style="display:grid;grid-template-columns:1.2fr 0.8fr auto;gap:5px;align-items:center">
                      <input class="input ob-ex-name" data-idx="${idx}" placeholder="Exam name (e.g. IA-1)" value="${esc(ex.name || '')}" style="height:34px;font-size:12.5px" />
                      <input class="input num ob-ex-units" data-idx="${idx}" placeholder="Units (1,2)" value="${esc(ex.unitsStr != null ? ex.unitsStr : (Array.isArray(ex.units) ? ex.units.join(',') : ''))}" style="height:34px;font-size:12.5px" />
                      <button class="sketch-btn sketch-btn-sm ob-ex-del" data-idx="${idx}" type="button" aria-label="Remove exam" style="height:34px;min-height:34px;padding:0 9px">×</button>
                    </div>
                    <input class="input num ob-ex-date" data-idx="${idx}" type="date" value="${esc(ex.date || '')}" style="height:32px;font-size:12px" />
                  </div>
                `).join('')}
              </div>
            ` : `<div class="sub-caption" style="font-size:11px">Tap above to add your college's exams &amp; unit ranges, or leave blank and add later.</div>`}
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="obNextBtn" type="button" style="margin-top:4px">
            Next: Add Timetable →
          </button>
          <div style="font-size:11px;opacity:.7;text-align:center;line-height:1.35">
            Have a classmate's link? Open it to load your division's setup automatically.
          </div>
        </div>
        <div style="text-align:center;font-size:12px" class="muted">
          100% offline • Stored only on your phone • No login needed
        </div>
      `;

      const parseUnitNums = (str) => {
        const out = new Set();
        String(str || '').split(/[,\s]+/).forEach((tok) => {
          const m = tok.match(/^(\d+)\s*-\s*(\d+)$/);
          if (m) {
            const a = Math.min(Number(m[1]), Number(m[2]));
            const b = Math.max(Number(m[1]), Number(m[2]));
            for (let k = a; k <= b && k <= 20; k++) if (k >= 1) out.add(k);
          } else if (/^\d+$/.test(tok)) {
            const n = Number(tok);
            if (n >= 1 && n <= 20) out.add(n);
          }
        });
        return Array.from(out).sort((a, b) => a - b);
      };

      const snapshotStep1Fields = () => {
        const nEl = document.getElementById('obName');
        const dpEl = document.getElementById('obDept');
        const yrEl = document.getElementById('obYear');
        const clEl = document.getElementById('obClass');
        const dvEl = document.getElementById('obDiv');
        const coEl = document.getElementById('obCollege');
        const tgEl = document.getElementById('obTarget');
        const lbEl = document.getElementById('obLabMode');
        const ssEl = document.getElementById('obSemStart');
        const seEl = document.getElementById('obSemEnd');
        if (nEl) d.studentName = nEl.value.trim();
        if (dpEl) d.department = dpEl.value;
        if (yrEl) d.year = yrEl.value;
        if (clEl) d.className = clEl.value.trim();
        if (dvEl) d.division = dvEl.value.trim();
        if (coEl) d.college = coEl.value.trim();
        if (tgEl && tgEl.value !== '') d.targetPct = Number(tgEl.value) || 75;
        if (lbEl) d.labWeightMode = lbEl.value || 'hourly';
        if (ssEl) d.semesterStart = ssEl.value || '';
        if (seEl) d.semesterEnd = seEl.value || '';
        if (!Array.isArray(d.customExams)) d.customExams = [];
        document.querySelectorAll('.ob-ex-name').forEach((el) => {
          const i = Number(el.dataset.idx);
          if (d.customExams[i]) d.customExams[i].name = el.value;
        });
        document.querySelectorAll('.ob-ex-units').forEach((el) => {
          const i = Number(el.dataset.idx);
          if (d.customExams[i]) d.customExams[i].unitsStr = el.value;
        });
        document.querySelectorAll('.ob-ex-date').forEach((el) => {
          const i = Number(el.dataset.idx);
          if (d.customExams[i]) d.customExams[i].date = el.value || '';
        });
      };

      document.querySelectorAll('.ob-add-ex').forEach((btn) => {
        btn.onclick = () => {
          snapshotStep1Fields();
          if (!Array.isArray(d.customExams)) d.customExams = [];
          d.customExams.push({
            id: `ex_${Date.now()}_${d.customExams.length}`,
            name: btn.dataset.exName || '',
            unitsStr: btn.dataset.exUnits || '',
            date: '',
            preset: btn.dataset.exType || 'CUSTOM'
          });
          renderOnboarding();
        };
      });
      document.querySelectorAll('.ob-ex-del').forEach((btn) => {
        btn.onclick = () => {
          snapshotStep1Fields();
          const i = Number(btn.dataset.idx);
          if (Array.isArray(d.customExams)) d.customExams.splice(i, 1);
          renderOnboarding();
        };
      });

      const obDeptEl = document.getElementById('obDept');
      const obYearEl = document.getElementById('obYear');
      const obClassEl = document.getElementById('obClass');
      if (obDeptEl && obYearEl && obClassEl) {
        const syncOb = () => { obClassEl.value = `${obYearEl.value} ${obDeptEl.value}`; };
        obDeptEl.onchange = syncOb;
        obYearEl.onchange = syncOb;
      }
      document.getElementById('obNextBtn').onclick = async () => {
        snapshotStep1Fields();
        const name = d.studentName;
        const dept = d.department || 'AIDS';
        const yr = d.year || 'SE';
        const cls = d.className || `${yr} ${dept}`;
        const div = d.division;
        const col = d.college;
        if (!name || !cls) {
          toast('Enter your Name and Class/Branch');
          document.getElementById(!name ? 'obName' : 'obClass').focus();
          return;
        }
        if (!div) {
          toast('Enter your Division (e.g. Div C)');
          document.getElementById('obDiv').focus();
          return;
        }
        const tgt = targetPctValid(document.getElementById('obTarget'));
        if (tgt === null) return;
        if (d.semesterStart && d.semesterEnd && d.semesterEnd < d.semesterStart) {
          toast('Semester End cannot be before Start');
          return;
        }
        d.className = cls;
        d.targetPct = tgt;
        const cleanExams = (d.customExams || [])
          .map((ex, idx) => ({
            id: ex.id || `ex_${Date.now()}_${idx}`,
            name: String(ex.name || '').trim(),
            date: ex.date || '',
            units: parseUnitNums(ex.unitsStr != null ? ex.unitsStr : (Array.isArray(ex.units) ? ex.units.join(',') : '')),
            preset: ex.preset || 'CUSTOM'
          }))
          .filter((ex) => ex.name);
        d.customExams = cleanExams.map((ex) => Object.assign({}, ex, { unitsStr: ex.units.join(',') }));
        state.settings.department = dept;
        state.settings.year = yr;
        state.settings.labWeightMode = d.labWeightMode || 'hourly';
        state.settings.semesterStart = d.semesterStart || '';
        state.settings.semesterEnd = d.semesterEnd || '';
        state.settings.exams = cleanExams;
        if (cleanExams.length) state.examTab = cleanExams[0].id;
        await E.setSetting('department', dept);
        await E.setSetting('year', yr);
        await E.setSetting('labWeightMode', state.settings.labWeightMode);
        await E.setSetting('semesterStart', state.settings.semesterStart);
        await E.setSetting('semesterEnd', state.settings.semesterEnd);
        await E.setSetting('exams', cleanExams);
        state.onboardingStep = 2;
        renderOnboarding();
      };
      bindTopTabs();
      return;
    }

    // ---- STEP 2: SUBJECT SHORTLIST + GUIDED OFFLINE OCR / DRAG-DROP GRID ----
    if (step === 2) {
      if (!d.collegeStart) d.collegeStart = '09:00';
      if (!d.collegeEnd) d.collegeEnd = '16:30';
      if (!d.slotDurationMins) d.slotDurationMins = 60;
      if (typeof d.lunchStart !== 'string') d.lunchStart = '12:30';
      if (typeof d.lunchEnd !== 'string') d.lunchEnd = '13:30';
      if (!Array.isArray(d.shortlist)) d.shortlist = [];
      if (!Array.isArray(d.builderSlots)) d.builderSlots = [];
      if (typeof d.selectedBuilderChip !== 'string') d.selectedBuilderChip = '';

      const fmtHM = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
      const buildGridRows = () => {
        const sM = E.toMins(d.collegeStart || '09:00');
        const eM = E.toMins(d.collegeEnd || '16:30');
        const dur = Math.max(30, Math.min(120, Number(d.slotDurationMins) || 60));
        const hasLunch = d.lunchStart && d.lunchEnd && E.toMins(d.lunchEnd) > E.toMins(d.lunchStart);
        const lS = hasLunch ? E.toMins(d.lunchStart) : -1;
        const lE = hasLunch ? E.toMins(d.lunchEnd) : -1;
        const rows = [];
        if (eM <= sM) return rows;
        let cur = sM;
        let guard = 0;
        let lunchAdded = false;
        while (cur < eM && guard < 12) {
          guard++;
          if (hasLunch && !lunchAdded && cur >= lS) {
            rows.push({ start: fmtHM(lS), end: fmtHM(lE), isBreak: true });
            lunchAdded = true;
            cur = Math.max(cur, lE);
            continue;
          }
          let next = Math.min(eM, cur + dur);
          if (hasLunch && !lunchAdded && cur < lS && next > lS) {
            next = lS;
          }
          if (next > cur) rows.push({ start: fmtHM(cur), end: fmtHM(next), isBreak: false });
          cur = next;
        }
        return rows;
      };

      const gridRows = buildGridRows();
      const gridDays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      const findBuilt = (day, start, end) => d.builderSlots.find((x) => x.day === day && x.start === start && x.end === end);

      const previewHtml = d.photoPreviewUrl
        ? `<img class="upload-preview" src="${d.photoPreviewUrl}" alt="Uploaded Timetable" />
           <div class="sub-caption">Photo saved offline ✓ Tap to change photo</div>`
        : `${SVG.camera}
           <div style="font-family:var(--font-sketch);font-size:24px;font-weight:700">Tap to Upload Timetable Photo</div>
           <div class="sub-caption">100% Offline OCR — guided by your shortlisted subjects &amp; timings</div>`;

      const shortlistChipsHtml = d.shortlist.length
        ? d.shortlist.map((item, idx) => {
            const isSel = d.selectedBuilderChip === item.name;
            const badge = item.type === 'lab' ? 'Lab' : item.optional ? 'Opt' : '';
            return `
              <span class="ob-short-chip ${isSel ? 'active' : ''} ${item.type === 'lab' ? 'is-lab' : ''} ${item.optional ? 'is-opt' : ''}" draggable="true" data-chip-name="${esc(item.name)}" data-chip-idx="${idx}">
                <span>${esc(item.name)}</span>
                ${badge ? `<small class="ob-chip-tag">${badge}</small>` : ''}
                <button type="button" class="ob-short-del" data-del-short="${idx}" aria-label="Remove ${esc(item.name)}">×</button>
              </span>
            `;
          }).join('')
        : `<div class="sub-caption" style="opacity:.8">Add your subjects &amp; labs above — OCR will snap typos directly to this list, or drag/tap them into the grid below.</div>`;

      const lunchChipSelected = d.selectedBuilderChip === '__LUNCH__';
      const builderTableHtml = gridRows.length ? `
        <div class="tt-grid-scroll" style="max-height:310px">
          <table class="tt-grid-table ob-builder-grid">
            <thead>
              <tr>
                <th class="tt-sticky-col">Time</th>
                ${gridDays.map((day) => `<th>${day}</th>`).join('')}
              </tr>
            </thead>
            <tbody>
              ${gridRows.map((row) => `
                <tr>
                  <th class="tt-sticky-col num">${row.start}<br><span style="font-weight:500;opacity:.72">${row.end}</span></th>
                  ${gridDays.map((day) => {
                    const placed = findBuilt(day, row.start, row.end);
                    if (placed && placed.type === 'break') {
                      return `<td class="ob-b-cell is-break" data-b-day="${day}" data-b-start="${row.start}" data-b-end="${row.end}">LUNCH</td>`;
                    }
                    if (placed) {
                      const tag = placed.type === 'lab' ? 'Lab' : placed.type === 'optional' ? 'Opt' : '';
                      return `<td class="ob-b-cell filled ${placed.type === 'lab' ? 'tt-cell-lab' : ''}" data-b-day="${day}" data-b-start="${row.start}" data-b-end="${row.end}">
                        <div class="tt-cell-sub">${esc(placed.subjectId)}</div>
                        ${tag ? `<span class="tt-cell-tag">${tag}</span>` : ''}
                      </td>`;
                    }
                    if (row.isBreak) {
                      return `<td class="ob-b-cell is-break" data-b-day="${day}" data-b-start="${row.start}" data-b-end="${row.end}">LUNCH</td>`;
                    }
                    return `<td class="ob-b-cell" data-b-day="${day}" data-b-start="${row.start}" data-b-end="${row.end}">+</td>`;
                  }).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      ` : `<div class="sub-caption">Set valid College Start &amp; End times above to build your grid.</div>`;

      mainView.innerHTML = `
        ${headerHtml}
        <div class="sketch-card dog-ear" style="display:flex;flex-direction:column;gap:12px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <div>
              <h2 class="screen-title" style="font-size:28px"><span class="screen-title-underline">Timetable</span> ${SVG.sparks}</h2>
              <div class="sub-caption" style="margin-top:4px">${esc(d.studentName)} • ${esc(d.className)} • ${esc(d.division)}</div>
            </div>
            <span class="safe-stamp" style="font-size:13px">Step 2/4</span>
          </div>

          <div class="profile-section-title" style="margin-bottom:0">1. College Timings &amp; Lunch Break</div>
          <div class="form-row">
            <div class="field">
              <label for="obColStart">College Start</label>
              <input class="input num" id="obColStart" type="time" value="${esc(d.collegeStart)}" />
            </div>
            <div class="field">
              <label for="obColEnd">College End</label>
              <input class="input num" id="obColEnd" type="time" value="${esc(d.collegeEnd)}" />
            </div>
          </div>
          <div class="form-row">
            <div class="field">
              <label for="obLunchStart">Lunch Start</label>
              <input class="input num" id="obLunchStart" type="time" value="${esc(d.lunchStart)}" />
            </div>
            <div class="field">
              <label for="obLunchEnd">Lunch End</label>
              <input class="input num" id="obLunchEnd" type="time" value="${esc(d.lunchEnd)}" />
            </div>
          </div>
          <div class="field">
            <label for="obSlotDur">Class Duration</label>
            <select class="select" id="obSlotDur">
              <option value="60" ${Number(d.slotDurationMins) === 60 ? 'selected' : ''}>60 mins (1 hour)</option>
              <option value="50" ${Number(d.slotDurationMins) === 50 ? 'selected' : ''}>50 mins</option>
              <option value="45" ${Number(d.slotDurationMins) === 45 ? 'selected' : ''}>45 mins</option>
            </select>
          </div>

          <div class="divider-dash"></div>
          <div class="profile-section-title" style="margin-bottom:0">2. Shortlist Your Subjects &amp; Labs (${d.shortlist.length})</div>
          <div style="display:flex;flex-direction:column;gap:8px">
            <input class="input" id="obShortName" type="text" placeholder="Subject or Lab name (e.g. DSA, DBMS Lab, Math)" />
            <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:6px">
              <select class="select" id="obShortKind">
                <option value="theory">Theory</option>
                <option value="lab">Lab</option>
              </select>
              <select class="select" id="obShortImp">
                <option value="important">Important</option>
                <option value="optional">Optional</option>
              </select>
              <button class="sketch-btn sketch-btn-dark sketch-btn-sm" id="obShortAddBtn" type="button">+ Add</button>
            </div>
          </div>
          <div class="ob-shortlist-wrap" id="obShortlistWrap">
            ${shortlistChipsHtml}
            <span class="ob-short-chip is-break-chip ${lunchChipSelected ? 'active' : ''}" draggable="true" data-chip-name="__LUNCH__">LUNCH</span>
          </div>

          <div class="divider-dash"></div>
          <div class="profile-section-title" style="margin-bottom:0">3. Scan Timetable Photo (Offline OCR)</div>
          <div class="upload-dropzone" id="obUploadZone">
            ${previewHtml}
          </div>

          <div id="obScanStatus" class="sub-caption" style="display:none;text-align:center"></div>

          ${d.photoPreviewUrl ? `
            <button class="sketch-btn sketch-btn-dark btn-block" id="obScanFinishBtn" type="button">
              Scan Photo${d.shortlist.length ? ' (Guided by ' + d.shortlist.length + ' Subjects)' : ''} &amp; Continue →
            </button>
          ` : ''}

          <div class="divider-dash"></div>
          <div class="profile-section-title" style="margin-bottom:0">Or Drag &amp; Drop / Tap to Place on Grid</div>
          <div class="sub-caption">
            ${d.selectedBuilderChip
              ? `Selected: <strong>${esc(d.selectedBuilderChip === '__LUNCH__' ? 'LUNCH' : d.selectedBuilderChip)}</strong> — tap any cell to place (tap again to clear).`
              : 'Tap a subject chip above (or drag it) and drop onto any time slot below.'}
          </div>
          ${builderTableHtml}
          ${d.builderSlots.filter((x) => x.type !== 'break').length ? `
            <button class="sketch-btn sketch-btn-dark btn-block" id="obSaveGridBtn" type="button">
              Save Grid (${d.builderSlots.filter((x) => x.type !== 'break').length} Classes) &amp; Continue →
            </button>
          ` : ''}

          ${(state.routine || []).length ? `
            <button class="sketch-btn btn-block" id="obContinueExistingBtn" type="button">
              Continue with ${state.routine.filter((x) => !(x.type === 'break' || isBreakSub(x))).length} Loaded Classes →
            </button>
          ` : ''}

          <div class="divider-dash"></div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-sm" id="obScanQrBtn" type="button">${SVG.qr} Scan Friend QR</button>
            <button class="sketch-btn sketch-btn-sm" id="obManualBtn" type="button">+ Add Manually</button>
          </div>
          <button class="sketch-btn sketch-btn-sm" id="obBackBtn" type="button" style="border-style:dashed">← Edit Profile</button>
        </div>
      `;

      bindTopTabs();
      document.getElementById('obBackBtn').onclick = () => {
        state.onboardingStep = 1;
        renderOnboarding();
      };
      const contBtn = document.getElementById('obContinueExistingBtn');
      if (contBtn) contBtn.onclick = () => { state.onboardingStep = 3; renderOnboarding(); };

      // Timings inputs
      const syncTiming = (id, key) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.onchange = () => {
          d[key] = el.value;
          renderOnboarding();
        };
      };
      syncTiming('obColStart', 'collegeStart');
      syncTiming('obColEnd', 'collegeEnd');
      syncTiming('obLunchStart', 'lunchStart');
      syncTiming('obLunchEnd', 'lunchEnd');
      const durEl = document.getElementById('obSlotDur');
      if (durEl) {
        durEl.onchange = () => {
          d.slotDurationMins = Number(durEl.value) || 60;
          renderOnboarding();
        };
      }

      // Subject shortlist add/remove/select
      const addShortlistItem = () => {
        const nameEl = document.getElementById('obShortName');
        const kindEl = document.getElementById('obShortKind');
        const impEl = document.getElementById('obShortImp');
        const raw = (nameEl && nameEl.value || '').trim();
        if (!raw) { toast('Enter a subject or lab name'); return; }
        const kind = (kindEl && kindEl.value) === 'lab' ? 'lab' : 'theory';
        const optional = (impEl && impEl.value) === 'optional';
        const exists = d.shortlist.some((x) => x.name.toLowerCase() === raw.toLowerCase());
        if (exists) { toast('Subject already shortlisted'); return; }
        d.shortlist.push({ name: raw, type: kind, optional });
        d.selectedBuilderChip = raw;
        renderOnboarding();
        const nextInput = document.getElementById('obShortName');
        if (nextInput) nextInput.focus();
      };
      const addBtn = document.getElementById('obShortAddBtn');
      if (addBtn) addBtn.onclick = addShortlistItem;
      const nameInput = document.getElementById('obShortName');
      if (nameInput) {
        nameInput.onkeydown = (e) => {
          if (e.key === 'Enter') { e.preventDefault(); addShortlistItem(); }
        };
      }

      mainView.querySelectorAll('[data-del-short]').forEach((btn) => {
        btn.onclick = (e) => {
          e.stopPropagation();
          const idx = Number(btn.getAttribute('data-del-short'));
          const removed = d.shortlist[idx];
          d.shortlist.splice(idx, 1);
          if (removed && d.selectedBuilderChip === removed.name) {
            d.selectedBuilderChip = d.shortlist[0] ? d.shortlist[0].name : '';
          }
          renderOnboarding();
        };
      });

      const placeChipInCell = (chipName, day, start, end) => {
        const existingIdx = d.builderSlots.findIndex((x) => x.day === day && x.start === start && x.end === end);
        if (!chipName) {
          if (existingIdx >= 0) {
            d.builderSlots.splice(existingIdx, 1);
            renderOnboarding();
          }
          return;
        }
        if (chipName === '__LUNCH__') {
          if (existingIdx >= 0 && d.builderSlots[existingIdx].type === 'break') {
            d.builderSlots.splice(existingIdx, 1);
          } else {
            const brk = { slotId: `bld_${day}_${start.replace(':', '')}_lunch`, day, start, end, subjectId: 'LUNCH', subjectName: 'Lunch Break', room: '', faculty: '', type: 'break' };
            if (existingIdx >= 0) d.builderSlots[existingIdx] = brk;
            else d.builderSlots.push(brk);
          }
          renderOnboarding();
          return;
        }
        const entry = d.shortlist.find((x) => x.name === chipName);
        if (!entry) return;
        if (existingIdx >= 0 && d.builderSlots[existingIdx].subjectId === entry.name) {
          d.builderSlots.splice(existingIdx, 1);
          renderOnboarding();
          return;
        }
        const newSlot = {
          slotId: `bld_${day}_${start.replace(':', '')}_${entry.name.replace(/[^a-z0-9]/gi, '').slice(0, 8)}`,
          day,
          start,
          end,
          subjectId: entry.name,
          subjectName: entry.name,
          room: '',
          faculty: '',
          type: entry.optional ? 'optional' : entry.type
        };
        if (entry.optional) newSlot._origType = entry.type;
        if (existingIdx >= 0) d.builderSlots[existingIdx] = newSlot;
        else d.builderSlots.push(newSlot);
        renderOnboarding();
      };

      mainView.querySelectorAll('[data-chip-name]').forEach((chipEl) => {
        const cname = chipEl.getAttribute('data-chip-name');
        chipEl.onclick = () => {
          d.selectedBuilderChip = d.selectedBuilderChip === cname ? '' : cname;
          renderOnboarding();
        };
        chipEl.ondragstart = (e) => {
          d.selectedBuilderChip = cname;
          if (e.dataTransfer) {
            e.dataTransfer.setData('text/plain', cname);
            e.dataTransfer.effectAllowed = 'copy';
          }
        };
      });

      mainView.querySelectorAll('.ob-b-cell').forEach((cell) => {
        const day = cell.getAttribute('data-b-day');
        const start = cell.getAttribute('data-b-start');
        const end = cell.getAttribute('data-b-end');
        cell.onclick = () => placeChipInCell(d.selectedBuilderChip, day, start, end);
        cell.ondragover = (e) => {
          e.preventDefault();
          cell.classList.add('is-drop-over');
        };
        cell.ondragleave = () => cell.classList.remove('is-drop-over');
        cell.ondrop = (e) => {
          e.preventDefault();
          cell.classList.remove('is-drop-over');
          const cname = (e.dataTransfer && e.dataTransfer.getData('text/plain')) || d.selectedBuilderChip;
          if (cname) placeChipInCell(cname, day, start, end);
        };
      });

      const saveGridBtn = document.getElementById('obSaveGridBtn');
      if (saveGridBtn) {
        saveGridBtn.onclick = async () => {
          let built = d.builderSlots.slice();
          if (S && typeof S.applyGuideToSlots === 'function') {
            built = S.applyGuideToSlots(built, {
              preserveBreaks: true,
              lunchStart: d.lunchStart,
              lunchEnd: d.lunchEnd
            });
          }
          state.onboardingSubjectPhase = 'confirm';
          await finishOnboardingWithSlots(built);
        };
      }

      document.getElementById('obUploadZone').onclick = () => {
        hiddenOcrInput.value = '';
        hiddenOcrInput.onchange = async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          if (!validatePhotoFile(file)) return;
          try {
            const compressed = await E.compressImageFile(file, 1600, 0.78);
            if (d.photoPreviewUrl) URL.revokeObjectURL(d.photoPreviewUrl);
            d.rawPhotoFile = file;
            d.photoBlob = compressed;
            d.photoPreviewUrl = URL.createObjectURL(compressed);
            await E.putItem('files', {
              fileId: 'timetable_photo',
              kind: 'timetable',
              name: file.name || 'timetable.jpg',
              blob: compressed,
              updatedAt: Date.now()
            });
            toast('Timetable photo saved offline ✓');
            renderOnboarding();
          } catch (err) {
            toast('Photo load error: ' + err.message);
          }
        };
        hiddenOcrInput.click();
      };

      const scanBtn = document.getElementById('obScanFinishBtn');
      if (scanBtn) {
        scanBtn.onclick = async () => {
          const statusEl = document.getElementById('obScanStatus');
          statusEl.style.display = 'block';
          statusEl.textContent = 'Reading your timetable photo offline…';
          scanBtn.disabled = true;
          try {
            const guideOpts = {
              preserveBreaks: true,
              shortlist: d.shortlist,
              collegeStart: d.collegeStart,
              collegeEnd: d.collegeEnd,
              lunchStart: d.lunchStart,
              lunchEnd: d.lunchEnd
            };
            const res = await S.scanTimetablePhoto(d.rawPhotoFile || d.photoBlob, (msg) => {
              statusEl.textContent = msg;
            }, guideOpts);
            let detected = (res && Array.isArray(res.parsedSlots) ? res.parsedSlots : [])
              .filter((w) => w && String(w.subjectId || '').trim())
              .map((w) => {
                if (w.type === 'break' || isBreakSub(w)) {
                  return Object.assign({}, w, { subjectId: 'LUNCH', subjectName: 'Lunch Break', type: 'break' });
                }
                return Object.assign({}, w, {
                  subjectId: canonId(w.subjectId),
                  subjectName: canonId(w.subjectId)
                });
              });
            try {
              if (S && typeof S.canonicalizeSlots === 'function' && detected.length) {
                detected = S.canonicalizeSlots(detected, { preserveBreaks: true }) || detected;
              }
              if (S && typeof S.applyGuideToSlots === 'function' && detected.length) {
                detected = S.applyGuideToSlots(detected, guideOpts);
              }
            } catch (_) {}
            const classCount = detected.filter((w) => w.type !== 'break' && !isBreakSub(w)).length;
            const hasLunch = detected.some((w) => w.type === 'break' || isBreakSub(w));
            if (classCount > 0) {
              state.onboardingSubjectPhase = 'confirm';
              await finishOnboardingWithSlots(detected);
              toast(`OCR found ${classCount} classes${hasLunch ? ' + Lunch Break' : ''} — confirm your subjects ✓`);
            } else {
              toast('No slots auto-detected — place on grid or add manually');
              openOcrEditorModal([], true, { rawText: res && res.rawText, method: res && res.method });
            }
          } catch (err) {
            toast('Offline OCR busy — place on grid or add manually');
            openOcrEditorModal([], true);
          } finally {
            scanBtn.disabled = false;
            statusEl.style.display = 'none';
          }
        };
      }

      document.getElementById('obScanQrBtn').onclick = () => openQrScannerModal(true);
      document.getElementById('obManualBtn').onclick = () => openOcrEditorModal([], true);
      return;
    }

    // ---- STEP 3: CONFIRM DETECTED SUBJECTS → IMPORTANT vs OPTIONAL ----
    if (step === 3) {
      const subMap = new Map();
      for (const s of (state.routine || [])) {
        if (s.type === 'break' || isBreakSub(s)) continue;
        const key = s.subjectId || s.subjectName || 'Unknown';
        if (!subMap.has(key)) subMap.set(key, { subjectId: key, slots: [], isOptional: true });
        const entry = subMap.get(key);
        entry.slots.push(s);
        if (s.type !== 'optional') entry.isOptional = false;
      }
      const subjects = [...subMap.values()].sort((a, b) => a.subjectId.localeCompare(b.subjectId));
      const phase = state.onboardingSubjectPhase === 'priority' ? 'priority' : 'confirm';
      const impCount = subjects.filter((x) => !x.isOptional).length;
      const optCount = subjects.length - impCount;

      if (phase === 'confirm') {
        mainView.innerHTML = `
          ${headerHtml}
          <div class="sketch-card dog-ear" style="display:flex;flex-direction:column;gap:10px">
            <div style="display:flex;align-items:center;justify-content:space-between">
              <div>
                <h2 class="screen-title" style="font-size:24px"><span class="screen-title-underline">Confirm Subjects</span> ${SVG.sparks}</h2>
                <div class="sub-caption" style="margin-top:3px">${subjects.length} detected from timetable (${(state.routine || []).length} classes/wk)</div>
              </div>
              <span class="safe-stamp" style="font-size:12px">Step 3a/4</span>
            </div>
            <div style="font-size:12px;opacity:.75;line-height:1.35">
              Check which subjects are actually yours. Fix any OCR typo or uncheck anything wrong — next you'll mark <b>Important</b> vs <b>Optional</b>.
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;max-height:330px;overflow-y:auto;padding-right:2px">
              ${subjects.map((it, idx) => `
                <div style="display:flex;align-items:center;gap:8px;padding:7px 9px;border:1.5px solid var(--ink);border-radius:10px;background:var(--paper-card)">
                  <input type="checkbox" class="ob-sub-keep" data-idx="${idx}" data-orig="${esc(it.subjectId)}" checked style="width:18px;height:18px;accent-color:var(--ink);flex-shrink:0" />
                  <div style="min-width:0;flex:1">
                    <input class="input ob-sub-rename" data-idx="${idx}" data-orig="${esc(it.subjectId)}" value="${esc(it.subjectId)}" style="height:34px;font-size:13px;font-weight:700" aria-label="Subject name" />
                    <div class="sub-caption" style="font-size:10.5px;margin-top:2px">${it.slots.length} class${it.slots.length === 1 ? '' : 'es'}/wk</div>
                  </div>
                </div>
              `).join('')}
            </div>
            <button class="sketch-btn sketch-btn-dark btn-block" id="obConfirmSubsBtn" type="button">
              Confirm Subjects → Set Important / Optional
            </button>
            <div class="form-row">
              <button class="sketch-btn sketch-btn-sm" id="obEditSlotsBtn" type="button">Edit Slots</button>
              <button class="sketch-btn sketch-btn-sm" id="obBackTo2Btn" type="button" style="border-style:dashed">← Timetable</button>
            </div>
          </div>
        `;

        bindTopTabs();
        document.getElementById('obBackTo2Btn').onclick = () => {
          state.onboardingStep = 2;
          renderOnboarding();
        };
        document.getElementById('obEditSlotsBtn').onclick = () => openOcrEditorModal(state.routine, true);
        document.getElementById('obConfirmSubsBtn').onclick = async () => {
          const keepMap = new Map();
          const renameMap = new Map();
          document.querySelectorAll('.ob-sub-keep').forEach((chk) => {
            keepMap.set(chk.dataset.orig, chk.checked);
          });
          document.querySelectorAll('.ob-sub-rename').forEach((inp) => {
            const orig = inp.dataset.orig;
            const val = canonId(inp.value.trim() || orig);
            renameMap.set(orig, val);
          });
          const nextRoutine = [];
          for (const sl of (state.routine || [])) {
            const orig = sl.subjectId || sl.subjectName || 'Unknown';
            if (keepMap.has(orig) && !keepMap.get(orig)) {
              await E.deleteItem('routine', sl.slotId);
              continue;
            }
            const renamed = renameMap.get(orig) || orig;
            if (renamed !== sl.subjectId) {
              sl.subjectId = renamed;
              sl.subjectName = renamed;
              await E.putItem('routine', sl);
            }
            nextRoutine.push(sl);
          }
          if (!nextRoutine.length) {
            toast('Keep at least 1 subject');
            return;
          }
          state.routine = nextRoutine;
          await syncAcademicsFromRoutine();
          state.onboardingSubjectPhase = 'priority';
          renderOnboarding();
          toast('Subjects confirmed ✓ Now mark Important vs Optional');
        };
        return;
      }

      mainView.innerHTML = `
        ${headerHtml}
        <div class="sketch-card dog-ear" style="display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;align-items:center;justify-content:space-between">
            <div>
              <h2 class="screen-title" style="font-size:24px"><span class="screen-title-underline">Important / Optional</span> ${SVG.sparks}</h2>
              <div class="sub-caption" style="margin-top:3px">${impCount} Important • ${optCount} Optional</div>
            </div>
            <span class="safe-stamp" style="font-size:12px">Step 3b/4</span>
          </div>
          <div style="font-size:12px;opacity:.75;line-height:1.35">
            Tap any subject to switch between <b>Important</b> (counted in Attendance &amp; Compare) and <b>Optional</b> (hidden from Compare &amp; Bunk).
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;max-height:330px;overflow-y:auto;padding-right:2px">
            ${subjects.map((it) => {
              const label = it.isOptional ? 'Optional' : 'Important';
              const style = it.isOptional
                ? 'border:1.5px dashed var(--ink);background:var(--paper-card);color:var(--ink)'
                : 'border:1.5px solid var(--ink);background:var(--ink);color:var(--paper)';
              return `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1.5px solid var(--ink);border-radius:10px;background:var(--paper-card)">
                  <div style="min-width:0">
                    <div style="font-weight:700;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.subjectId)}</div>
                    <div style="font-size:11px;opacity:.7">${it.slots.length}/wk • ${it.isOptional ? 'Not counted (Hidden in Compare)' : 'Counted in Attendance & Compare'}</div>
                  </div>
                  <button type="button" class="sketch-btn sketch-btn-sm ob-sub-toggle" aria-pressed="${!it.isOptional}" data-sub="${esc(it.subjectId)}" style="font-size:11px;white-space:nowrap;${style}">${label}</button>
                </div>
              `;
            }).join('')}
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="obToStep4Btn" type="button" style="margin-top:2px">
            Next: Add Syllabus →
          </button>
          <button class="sketch-btn sketch-btn-sm" id="obBackToConfirmBtn" type="button" style="border-style:dashed">← Edit Confirmed Subjects</button>
        </div>
      `;

      bindTopTabs();
      document.getElementById('obBackToConfirmBtn').onclick = () => {
        state.onboardingSubjectPhase = 'confirm';
        renderOnboarding();
      };
      document.getElementById('obToStep4Btn').onclick = async () => {
        await syncAcademicsFromRoutine();
        state.onboardingStep = 4;
        renderOnboarding();
      };
      document.querySelectorAll('.ob-sub-toggle').forEach((btn) => {
        btn.onclick = async () => {
          const subjectId = btn.dataset.sub;
          const matching = (state.routine || []).filter((s) => (s.subjectId || s.subjectName) === subjectId);
          if (!matching.length) return;
          const makeRegular = matching.every((s) => s.type === 'optional');
          for (const sl of matching) {
            if (makeRegular) {
              sl.type = sl._origType || (/lab/i.test(subjectId) ? 'lab' : 'theory');
            } else {
              sl._origType = sl.type === 'optional' ? (sl._origType || 'theory') : sl.type;
              sl.type = 'optional';
            }
            await E.putItem('routine', sl);
          }
          await syncAcademicsFromRoutine();
          renderOnboarding();
        };
      });
      return;
    }

    // ---- STEP 4: SYLLABUS SETUP ----
    const subSet = new Set();
    const orderedSubs = [];
    for (const s of (state.routine || [])) {
      const id = s.subjectId || s.subjectName;
      if (!id || subSet.has(id)) continue;
      subSet.add(id);
      orderedSubs.push({ subjectId: id, isOptional: s.type === 'optional' });
    }
    orderedSubs.sort((a, b) => (a.isOptional === b.isOptional ? a.subjectId.localeCompare(b.subjectId) : (a.isOptional ? 1 : -1)));

    const acadMap = new Map((state.academics || []).map((a) => [a.subjectId, a]));

    mainView.innerHTML = `
      ${headerHtml}
      <div class="sketch-card dog-ear" style="display:flex;flex-direction:column;gap:10px">
        <div style="display:flex;align-items:center;justify-content:space-between">
          <div>
            <h2 class="screen-title" style="font-size:25px"><span class="screen-title-underline">Syllabus Setup</span> ${SVG.sparks}</h2>
            <div class="sub-caption" style="margin-top:3px">Optional — you can upload this later</div>
          </div>
          <span class="safe-stamp" style="font-size:12px">Step 4/4</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;max-height:330px;overflow-y:auto;padding-right:2px">
          ${orderedSubs.map((it) => {
            const ac = acadMap.get(it.subjectId) || {};
            const hasSyl = Boolean((ac.syllabusText && ac.syllabusText.trim()) || (ac.units && ac.units.some((u) => u.syllabusText)));
            const hasFile = (state.files || []).some((f) => f.subjectId === it.subjectId && f.kind === 'pdf');
            return `
              <div style="border:1.5px solid #111;border-radius:10px;padding:8px 10px;background:#fff;display:flex;flex-direction:column;gap:6px">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
                  <div style="font-weight:700;font-size:13px">${esc(it.subjectId)} ${it.isOptional ? '<span style="font-size:10px;opacity:.6">(Optional)</span>' : ''}</div>
                  <div style="display:flex;gap:4px">
                    <button type="button" class="sketch-btn sketch-btn-sm ob-syl-pdf" data-sub="${esc(it.subjectId)}" style="font-size:10px;padding:4px 8px">${hasFile ? 'PDF ✓' : '+ PDF'}</button>
                  </div>
                </div>
                <textarea class="input ob-syl-text" data-sub="${esc(it.subjectId)}" rows="2" placeholder="Paste syllabus topics / units (e.g. Unit 1: Intro, Unit 2: Trees...)" style="font-size:12px;padding:6px 8px;resize:vertical">${esc(ac.syllabusText || '')}</textarea>
                ${hasSyl ? '<div style="font-size:10px;opacity:.65">Saved ✓</div>' : ''}
              </div>
            `;
          }).join('')}
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="obFinishAllBtn" type="button">
          Finish &amp; Start bnkbud →
        </button>
        <div class="form-row">
          <button class="sketch-btn sketch-btn-sm" id="obBackTo3Btn" type="button" style="border-style:dashed">← Subjects</button>
          <button class="sketch-btn sketch-btn-sm" id="obSkipSylBtn" type="button">Skip Syllabus</button>
        </div>
      </div>
    `;

    bindTopTabs();
    document.getElementById('obBackTo3Btn').onclick = () => {
      state.onboardingStep = 3;
      renderOnboarding();
    };
    document.querySelectorAll('.ob-syl-pdf').forEach((btn) => {
      btn.onclick = () => {
        activeFileUploadSubId = btn.dataset.sub;
        hiddenPdfInput.value = '';
        hiddenPdfInput.click();
      };
    });

    async function completeSetup(saveSylTexts) {
      if (saveSylTexts) {
        const textareas = document.querySelectorAll('.ob-syl-text');
        for (const ta of textareas) {
          const subId = ta.dataset.sub;
          const val = ta.value.trim();
          if (!val) continue;
          let rec = (state.academics || []).find((a) => a.subjectId === subId);
          if (!rec) {
            rec = { subjectId: subId, subjectName: subId, units: [], syllabusText: val };
            state.academics.push(rec);
          } else {
            rec.syllabusText = val;
          }
          await E.putItem('academics', rec);
        }
      }
      await saveProfileSettings();
      await syncAcademicsFromRoutine();
      await ensureDefaultExams();
      await loadAllData();
      state.tab = 'today';
      render();
      toast(`Welcome, ${state.settings.studentName}! Setup complete ✓`);
    }

    document.querySelectorAll('.ob-syl-text').forEach((ta) => {
      ta.addEventListener('input', () => {
        clearTimeout(syllabusAutosaveTimer);
        syllabusAutosaveTimer = setTimeout(async () => {
          const subId = ta.dataset.sub; const val = ta.value.trim();
          let rec = (state.academics || []).find((a) => a.subjectId === subId);
          if (!rec && !val) return;
          if (!rec) { rec = { subjectId: subId, subjectName: subId, units: [], syllabusText: val }; state.academics.push(rec); }
          else { if ((rec.syllabusText || '') === val) return; rec.syllabusText = val; }
          await E.putItem('academics', rec);
          toast('Syllabus autosave ✓', 1200);
        }, 800);
      });
    });
    document.getElementById('obFinishAllBtn').onclick = () => completeSetup(true);
    document.getElementById('obSkipSylBtn').onclick = () => completeSetup(false);
  }

  async function saveProfileSettings() {
    const d = state.onboardingDraft;
    state.settings.studentName = d.studentName || state.settings.studentName || 'Student';
    state.settings.className = d.className || state.settings.className || '';
    state.settings.division = d.division || state.settings.division || '';
    state.settings.college = d.college || state.settings.college || '';
    state.settings.targetPct = d.targetPct || state.settings.targetPct || 75;
    state.settings.labWeightMode = d.labWeightMode || state.settings.labWeightMode || 'hourly';
    if (d.semesterStart) state.settings.semesterStart = d.semesterStart;
    if (d.semesterEnd) state.settings.semesterEnd = d.semesterEnd;
    state.settings.onboardingComplete = true;

    await E.setSetting('studentName', state.settings.studentName);
    await E.setSetting('className', state.settings.className);
    await E.setSetting('division', state.settings.division);
    await E.setSetting('college', state.settings.college);
    await E.setSetting('targetPct', state.settings.targetPct);
    await E.setSetting('labWeightMode', state.settings.labWeightMode);
    await E.setSetting('semesterStart', state.settings.semesterStart || '');
    await E.setSetting('semesterEnd', state.settings.semesterEnd || '');
    await E.setSetting('profileName', `${state.settings.className}${state.settings.division ? ' (' + state.settings.division + ')' : ''}`);
    await E.setSetting('initialized', true);
    await E.setSetting('onboardingComplete', true);
    await E.requestPersistentStorage();
  }

  async function finishOnboardingWithPreset(presetKey, seedDemo) {
    if (hasExistingData() && !confirm('Loading a preset replaces your current timetable and may clear attendance. Continue?')) return;
    await E.loadPreset(presetKey, seedDemo);
    await loadAllData();
    // Stay in onboarding and advance to Step 3 (Subject Importance toggles)
    state.settings.onboardingComplete = false;
    await E.setSetting('onboardingComplete', false);
    state.onboardingStep = 3;
    renderOnboarding();
    toast('Timetable loaded! Review subjects →');
  }

  async function finishOnboardingWithSlots(slots) {
    if ((state.attendance || []).length && !confirm(`Saving ${slots.length} new classes will clear old attendance. Continue?`)) return;
    await E.clearStore('routine');
    await E.clearStore('attendance');
    for (const sl of slots) {
      await E.putItem('routine', sl);
    }
    state.routine = slots;
    await syncAcademicsFromRoutine();
    await ensureDefaultExams();
    await loadAllData();
    // Keep user in onboarding wizard → Step 3 (Subject Importance toggles)
    state.settings.onboardingComplete = false;
    await E.setSetting('onboardingComplete', false);
    state.onboardingStep = 3;
    closeModal();
    renderOnboarding();
    toast(`${slots.length} classes loaded! Review subjects →`);
  }

  /* =====================================================================
   * SCREEN 1: TODAY
   * ===================================================================== */
  function renderToday() {
    const summary = E.calcAttendanceSummary(state.routine, state.attendance, state.settings);
    const overall = summary.overall;
    const hasData = overall.hasData !== false && overall.C > 0;
    const pctStr = hasData ? overall.pct.toFixed(1) + '%' : '—';
    const dayName = E.getDayName(state.todayISO);
    const examMap = E.getExamBlockedDatesMap(state.settings);
    const todayExam = examMap.get(state.todayISO);
    const isHoliday = (state.settings.holidays || []).includes(state.todayISO);

    const todaySlots = E.getSlotsForDate(state.routine, state.todayISO, state.settings)
      .filter((s) => !(s.type === 'break' || isBreakSub(s)) && (!state.settings.hideOptional || s.type !== 'optional'));

    const subStatsMap = {};
    for (const sub of summary.subjects) subStatsMap[sub.subjectId] = sub;

    // Next Class (engine getNextSlot, local fallback): live / next today / kal ki pehli — past class kabhi nahi
    const nowMins = new Date().getHours() * 60 + new Date().getMinutes();
    const nextInfo = getNextSlotInfo();
    const nextSlot = nextInfo.slot || null;
    const nextIsToday = nextSlot && nextInfo.dateISO === state.todayISO;
    let nextMinsText = '—';
    let nextLabel = 'Next Class';
    if (nextSlot && nextInfo.state === 'live') { nextMinsText = 'Live now'; nextLabel = 'Live Class'; }
    else if (nextSlot && nextIsToday) {
      const diff = E.toMins(nextSlot.start) - nowMins;
      nextMinsText = diff > 0 ? (diff >= 60 ? `In ${Math.floor(diff / 60)}h ${diff % 60}m` : `In ${diff} min`) : E.format12h(nextSlot.start);
    } else if (nextSlot) {
      if (nextInfo.state === 'tomorrow') {
        nextLabel = 'Done today — Tomorrow\'s first class';
        nextMinsText = `${E.getDayName(nextInfo.dateISO)} ${E.format12h(nextSlot.start)}`;
      } else {
        nextLabel = `Done today — Next class (${E.getDayName(nextInfo.dateISO)})`;
        nextMinsText = `${E.getDayName(nextInfo.dateISO)} • ${formatShortDate(nextInfo.dateISO)} ${E.format12h(nextSlot.start)}`;
      }
    }

    const attMap = {};
    for (const a of state.attendance) {
      if (a.date === state.todayISO) attMap[a.slotId] = normStatus(a.status);
    }

    const statusBadge = !hasData
      ? `<span class="safe-stamp">No classes logged yet</span>`
      : overall.isSafe
        ? `<span class="safe-stamp">✓ Safe Zone</span>`
        : `<span class="safe-stamp" style="background:var(--ink);color:var(--paper)">! Low Zone</span>`;
    const unmarkedCount = (summary.unmarked && summary.unmarked.count) || 0;
    // Quick tiles kis subject ko mark karengi: live/next unmarked, warna pehle ka unmarked
    const sortedToday = [...todaySlots].filter((x) => x.type !== 'optional' && !isBreakSub(x)).sort((a, b) => E.toMins(a.start) - E.toMins(b.start));
    const quickTarget = sortedToday.find((x) => !attMap[x.slotId] && E.toMins(x.end) > nowMins)
      || sortedToday.find((x) => !attMap[x.slotId]) || null;

    const isChalk = state.settings.theme === 'chalk';
    const riskySubs = summary.subjects.filter((s) => s.hasData !== false && s.alertLevel !== 'nodata' && s.alertLevel !== 'done' && s.S > 0 && s.semSafeBunks <= 3);

    mainView.innerHTML = `
      <!-- Greeting + Theme/Bell + Hand-Drawn Campus Building -->
      <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px">
        <div style="min-width:0">
          <h1 class="greeting-title" style="margin-top:0">${getGreeting()},<br>${esc(state.settings.studentName || 'Buddy')} !</h1>
          <div class="sub-caption" id="openProfileChip" style="margin-top:4px;cursor:pointer">
            ${esc(getProfileLabel())} ⌄
          </div>
        </div>
        <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px;flex-shrink:0">
          <div style="display:flex;gap:6px">
            <button class="icon-circle-btn" id="themeToggleBtn" type="button" title="Toggle Paper / Chalk Mode" aria-label="Toggle Paper / Chalk Mode" aria-pressed="${isChalk}">
              ${isChalk ? SVG.sun : SVG.moon}
            </button>
            <button class="icon-circle-btn" id="settingsBtn" type="button" title="Reminders" aria-label="Reminders">
              ${SVG.bell}
            </button>
          </div>
          ${SVG.campus}
        </div>
      </div>

      <!-- Date | Week Pill Bar -->
      <div class="sketch-pill-bar">
        <span style="display:inline-flex;align-items:center;gap:6px">${SVG.cal} ${formatNiceDate(state.todayISO)}</span>
        <span style="color:var(--pencil)">|</span>
        <span>Week ${getWeekNum(state.todayISO)}</span>
      </div>

      ${(unmarkedCount > 0 && (!state.settings.todayWidgets || state.settings.todayWidgets.showUnmarked !== false)) ? `
        <button class="bunk-alert-banner" id="unmarkedBanner" type="button" style="width:100%;text-align:left;cursor:pointer">
          <div style="font-weight:800;font-size:13px">${unmarkedCount} past classes unmarked</div>
          <div class="sub-caption">Tap to mark in History so attendance math stays accurate.</div>
        </button>
      ` : ''}
      ${!(state.routine || []).length ? `
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div style="font-weight:800">Timetable is empty</div>
          <div class="sub-caption">Import via Photo/QR or add classes manually to start tracking.</div>
          <div class="form-row">
            <button class="sketch-btn sketch-btn-dark" id="todayImportBtn" type="button">Import Timetable</button>
            <button class="sketch-btn" id="todayAddSlotBtn" type="button">+ Add Class</button>
          </div>
        </div>
      ` : ''}

      <!-- Proactive Bunk Warning Strip on Today -->
      ${(riskySubs.length > 0 && (!state.settings.todayWidgets || state.settings.todayWidgets.showAlerts !== false)) ? `
        <div class="bunk-alert-banner ${riskySubs.some((s) => s.semSafeBunks <= 0) ? 'is-locked' : ''}" id="todayAlertBanner" style="cursor:pointer">
          <div style="font-weight:800;font-size:13px">
            ${riskySubs.some((s) => s.semSafeBunks <= 0) ? '✕ Bunk Limit Reached' : '! Bunk Safety Alert'}
          </div>
          <div class="sub-caption">
            ${riskySubs.map((s) => `${esc(s.subjectId)}: ${s.alertLabel}`).join(' • ')}
          </div>
        </div>
      ` : ''}

      <!-- Overall Attendance Card -->
      <div class="sketch-card">
        <div class="sub-caption" style="margin-bottom:6px">Overall Attendance</div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px">
          <div class="big-pct num">${pctStr}</div>
          ${statusBadge}
        </div>
        <div class="hatch-bar">
          <div class="hatch-fill" style="width:${Math.min(100, Math.max(0, hasData ? overall.pct : 0))}%"></div>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:7px" class="sub-caption">
          <span>Min. required: ${state.settings.targetPct}%</span>
          <span>${hasData ? `${overall.A}/${overall.C} done • ${overall.semSafeBunks}/${overall.maxAllowedBunks} bunks left` : 'Mark your first class to see %'}</span>
        </div>
      </div>

      <!-- Daily Dashboard Strip: Total Bunks Left | Safe Now | Today's Attendance -->
      ${(() => {
        const regToday = todaySlots.filter((sl) => sl.type !== 'optional' && sl.type !== 'break');
        const tdPres = regToday.filter((sl) => attMap[sl.slotId] === 'present' || attMap[sl.slotId] === 'duty_approved').length;
        const tdBunk = regToday.filter((sl) => attMap[sl.slotId] === 'absent').length;
        const tdCanc = regToday.filter((sl) => attMap[sl.slotId] === 'cancelled').length;
        const tdMarked = tdPres + tdBunk + tdCanc;
        const tdLeft = Math.max(0, regToday.length - tdMarked);

        // Compute This Week's Safe Bunks (Mon-Sat of current week)
        const baseDt = new Date(state.todayISO + 'T00:00:00');
        const dow = baseDt.getDay(); // 0=Sun..6=Sat
        const monOffset = dow === 0 ? -6 : (1 - dow);
        const dayNamesShort = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const weekDays = [];
        const safePicks = [];
        const friendsList = getCompareFriends();
        for (let i = 0; i < 6; i++) {
          const d = new Date(baseDt);
          d.setDate(baseDt.getDate() + monOffset + i);
          const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          let safeCnt = 0;
          let semSafeCnt = 0;
          if (typeof E.buildSmartBunkPlan === 'function') {
            const p = E.buildSmartBunkPlan(state.routine, state.attendance, state.settings, iso, friendsList);
            if (p && Array.isArray(p.items)) {
              p.items.forEach((it) => {
                if (it.tier === 'safe') {
                  safeCnt++;
                  if (safePicks.length < 3 && iso >= state.todayISO) safePicks.push(`${it.subjectId} (${dayNamesShort[i]} ${it.start})`);
                } else {
                  const st = subStatsMap[it.subjectId];
                  if (st && st.semSafeBunks > 0) semSafeCnt++;
                }
              });
            }
          }
          weekDays.push({
            label: dayNamesShort[i],
            iso,
            isToday: iso === state.todayISO,
            safeCnt: hasData ? safeCnt : semSafeCnt
          });
        }
        const totalWeekSafe = weekDays.reduce((a, b) => a + b.safeCnt, 0);
        return `
          <div class="dash-kpi-3">
            <div class="dash-kpi-box" id="dashBunksLeftBox" role="button" tabindex="0">
              <div class="dash-kpi-val num" data-roll-key="dash_sem_bunks">${overall.semSafeBunks}</div>
              <div class="dash-kpi-lbl">Total Bunks Left</div>
              <div class="dash-kpi-sub">of ${overall.maxAllowedBunks} sem</div>
            </div>
            <div class="dash-kpi-box" id="dashSafeNowBox" role="button" tabindex="0">
              <div class="dash-kpi-val num" data-roll-key="dash_safe_now">${overall.safeBunks}</div>
              <div class="dash-kpi-lbl">Safe Now</div>
              <div class="dash-kpi-sub">${overall.safeBunks > 0 ? 'skip safely' : 'attend next'}</div>
            </div>
            <div class="dash-kpi-box" id="dashDailyAttBox" role="button" tabindex="0">
              <div class="dash-kpi-val num">${tdPres}/${regToday.length}</div>
              <div class="dash-kpi-lbl">Today's Att.</div>
              <div class="dash-kpi-sub">${tdBunk} bunk · ${tdLeft} left</div>
            </div>
          </div>

          <div class="sketch-card sketch-card-tight" id="todayWeekSafeCard" style="cursor:pointer">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <div style="font-weight:800;font-size:13.5px">This Week's Safe Bunks</div>
              <span class="bunk-pill ${totalWeekSafe > 0 ? '' : 'locked'}">${totalWeekSafe} safe ›</span>
            </div>
            <div class="week-safe-grid">
              ${weekDays.map((wd) => `
                <div class="week-safe-pill ${wd.isToday ? 'is-today' : ''} ${wd.safeCnt > 0 ? 'has-safe' : ''}">
                  <div class="week-safe-day">${wd.label}</div>
                  <div class="week-safe-num num">${wd.safeCnt}</div>
                </div>
              `).join('')}
            </div>
            <div class="sub-caption" style="margin-top:6px;font-size:11px">
              ${safePicks.length
                ? `Safest picks: <b>${esc(safePicks.join(' • '))}</b>`
                : (hasData ? 'Tight margin this week — attend scheduled classes.' : `Day-1 sem budget: ${overall.semSafeBunks} bunks left. Mark today's classes for live safe picks.`)}
            </div>
          </div>

          ${(() => {
            const allNotices = Array.isArray(state.settings.notices) ? state.settings.notices.slice() : [];
            const upcoming = allNotices
              .filter((n) => (n.dateISO || '') >= state.todayISO)
              .sort((a, b) => String(a.dateISO || '').localeCompare(String(b.dateISO || '')))
              .slice(0, 3);
            const recentFallback = upcoming.length ? upcoming : allNotices.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 2);
            return `
              <div class="sketch-card sketch-card-tight" id="todayNoticesCard">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                  <div style="font-weight:800;font-size:13.5px">Notices (Date-Wise)</div>
                  <div style="display:flex;gap:6px">
                    <button class="sketch-btn sketch-btn-sm" id="todayAddNoticeBtn" type="button" style="height:26px;min-height:26px;padding:0 9px;font-size:11.5px">+ Add Notice</button>
                  </div>
                </div>
                ${recentFallback.length ? recentFallback.map((n) => `
                  <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px dashed var(--pencil)">
                    <div style="min-width:0">
                      <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                        <span class="bunk-pill" style="font-size:9.5px">${esc(n.categoryLabel || 'Notice')}</span>
                        <span class="num sub-caption" style="font-size:10.5px">${formatShortDate(n.dateISO || state.todayISO)}</span>
                      </div>
                      <div style="font-weight:700;font-size:13px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(n.title || 'Notice')}</div>
                      ${n.appliedNote ? `<div class="sub-caption" style="font-size:10.5px">✓ ${esc(n.appliedNote)}</div>` : ''}
                    </div>
                  </div>
                `).join('') : `
                  <div class="sub-caption" style="font-size:11.5px">No notices yet. Paste a WhatsApp notice or share a PDF/photo — class offs, exams &amp; timetable updates auto-schedule here.</div>
                `}
              </div>
            `;
          })()}
        `;
      })()}

      <div class="sub-caption" style="margin-bottom:-4px;${(state.settings.todayWidgets && state.settings.todayWidgets.showQuickMark === false) ? 'display:none' : ''}">${quickTarget ? `Quick mark: <b>${esc(quickTarget.subjectId)}</b> (${E.format12h(quickTarget.start)}) — auto-advances on mark` : 'All classes for today marked ✓'}</div>
      <!-- 4 Quick-Action Tiles (Present / Bunk / Cancelled / Duty) -->
      <div class="quick-4-grid" style="${(state.settings.todayWidgets && state.settings.todayWidgets.showQuickMark === false) ? 'display:none' : ''}">
        <button class="quick-tile ${state.lastQuickStatus === 'present' ? 'active' : ''}" data-qstatus="present" type="button" aria-label="Present${quickTarget ? ' — ' + esc(quickTarget.subjectId) : ''}" ${quickTarget ? '' : 'disabled style="opacity:.45"'}>
          ${SVG.check}
          <span>Present</span>
          <small style="font-size:10px;opacity:.7">${quickTarget ? esc(quickTarget.subjectId) + ' ' + esc(quickTarget.start) : '—'}</small>
        </button>
        <button class="quick-tile ${state.lastQuickStatus === 'absent' ? 'active' : ''}" data-qstatus="absent" type="button" aria-label="Bunk${quickTarget ? ' — ' + esc(quickTarget.subjectId) : ''}" ${quickTarget ? '' : 'disabled style="opacity:.45"'}>
          ${SVG.cross}
          <span>Bunk</span>
          <small style="font-size:10px;opacity:.7">${quickTarget ? esc(quickTarget.subjectId) + ' ' + esc(quickTarget.start) : '—'}</small>
        </button>
        <button class="quick-tile ${state.lastQuickStatus === 'cancelled' ? 'active' : ''}" data-qstatus="cancelled" type="button" aria-label="Cancelled${quickTarget ? ' — ' + esc(quickTarget.subjectId) : ''}" ${quickTarget ? '' : 'disabled style="opacity:.45"'}>
          ${SVG.ban}
          <span>Cancelled</span>
          <small style="font-size:10px;opacity:.7">${quickTarget ? esc(quickTarget.subjectId) + ' ' + esc(quickTarget.start) : '—'}</small>
        </button>
        <button class="quick-tile ${state.lastQuickStatus === 'duty_approved' ? 'active' : ''}" data-qstatus="duty_approved" type="button" aria-label="Duty${quickTarget ? ' — ' + esc(quickTarget.subjectId) : ''}" ${quickTarget ? '' : 'disabled style="opacity:.45"'}>
          ${SVG.briefcase}
          <span>Duty</span>
          <small style="font-size:10px;opacity:.7">${quickTarget ? esc(quickTarget.subjectId) + ' ' + esc(quickTarget.start) : '—'}</small>
        </button>
      </div>

      <!-- Next Class Card -->
      <div class="sketch-card sketch-card-tight" style="display:flex;align-items:center;justify-content:space-between;gap:10px">
        ${nextSlot ? `
          <div style="display:flex;align-items:center;gap:10px;min-width:0">
            <div style="width:36px;height:36px;border:1.5px solid var(--ink);border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0">
              ${nextSlot.type === 'lab' ? SVG.flask : SVG.book}
            </div>
            <div style="min-width:0">
              <div class="sub-caption" style="font-size:11px">${nextLabel} ${nextSlot._rescheduled ? '• ⇄ Rescheduled' : ''}</div>
              <div style="font-weight:700;font-size:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                ${esc(nextSlot.subjectId)} <span class="sub-caption">(${nextSlot.type === 'lab' ? 'Lab' : 'Theory'})</span>
              </div>
              <div class="sub-caption" style="font-size:11px">${esc(nextSlot.room || 'Room')} • ${esc(nextSlot.faculty || 'Faculty')}</div>
            </div>
          </div>
          <div style="text-align:right;flex-shrink:0">
            <div class="num" id="nextClassCountdown" data-state="${esc(nextInfo.state)}" data-date="${esc(nextInfo.dateISO || '')}" data-start="${esc(nextSlot.start)}" data-end="${esc(nextSlot.end)}" style="font-size:14px;font-weight:800">${esc(nextMinsText)}</div>
            <div class="sub-caption" style="font-size:11px">${nextIsToday ? E.format12h(nextSlot.start) : formatShortDate(nextInfo.dateISO) + ' • ' + E.format12h(nextSlot.start)}</div>
          </div>
        ` : `
          <div class="sub-caption" style="padding:4px 0">
            ${todayExam ? `${esc(todayExam.name)} (${esc(todayExam.type)}) — regular classes auto-off today.` : isHoliday ? 'Holiday — no regular classes today.' : `No classes scheduled for ${dayName}. Enjoy the break!`}
          </div>
        `}
      </div>

      <!-- Mark All Present Charcoal CTA -->
      <div class="form-row">
        <button class="sketch-btn sketch-btn-dark" id="markAllPresentBtn" type="button">› Mark All Present (elapsed)</button>
        <button class="sketch-btn" id="todayHistoryBtn" type="button">History</button>
      </div>

      <!-- Today's Class List (Individual Taps + Bunk Safety Badges) -->
      ${todaySlots.length > 0 ? `
        <div class="sketch-card sketch-card-tight">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <span class="sub-caption">Today's Classes (${todaySlots.length})</span>
            <span class="sub-caption">Tap to cycle status</span>
          </div>
          ${todaySlots.map((sl) => {
            const st = attMap[sl.slotId] || '';
            const label = st === 'present' ? '✓ P' : st === 'absent' ? '✕ B' : st === 'cancelled' ? '⊘ C' : st === 'duty_approved' ? 'D' : 'Mark';
            const subSt = subStatsMap[sl.subjectId];
            const warnBadge = (subSt && sl.type !== 'optional' && subSt.hasData !== false && subSt.alertLevel !== 'nodata' && subSt.alertLevel !== 'done' && subSt.S > 0 && subSt.semSafeBunks <= 3)
              ? `<span class="bunk-pill ${subSt.alertLevel}" style="margin-left:4px;font-size:9.5px">${esc(subSt.alertLabel)}</span>`
              : '';
            return `
              <div class="check-row" data-slot-id="${esc(sl.slotId)}">
                <div style="display:flex;align-items:center;gap:8px;min-width:0">
                  <span class="num sub-caption" style="min-width:52px">${sl.start}</span>
                  <div style="min-width:0">
                    <div style="font-weight:700;font-size:15px;display:flex;align-items:center;flex-wrap:wrap;gap:3px">
                      <span>${esc(sl.subjectId)}${sl._rescheduled ? ' ⇄' : ''}</span>${warnBadge}
                    </div>
                    <div class="sub-caption" style="font-size:11px">${esc(sl.room || '')}</div>
                  </div>
                </div>
                <span class="room-pill" style="${st === 'present' ? 'background:var(--ink);color:var(--paper)' : ''}">${label}</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}
    `;

    ['dashBunksLeftBox', 'dashSafeNowBox', 'todayWeekSafeCard'].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.onclick = () => { state.tab = 'bunk'; render(); };
    });
    const todayAddNoticeBtn = document.getElementById('todayAddNoticeBtn');
    if (todayAddNoticeBtn) todayAddNoticeBtn.onclick = (e) => { e.stopPropagation(); openNoticesModal(); };
    const todayNoticesCard = document.getElementById('todayNoticesCard');
    if (todayNoticesCard) todayNoticesCard.onclick = () => openNoticesModal();
    const dashDailyAttBox = document.getElementById('dashDailyAttBox');
    if (dashDailyAttBox) dashDailyAttBox.onclick = () => openHistoryModal('');
    const alertBanner = document.getElementById('todayAlertBanner');
    if (alertBanner) alertBanner.onclick = () => { state.tab = 'bunk'; render(); };
    const unmarkedBanner = document.getElementById('unmarkedBanner');
    if (unmarkedBanner) unmarkedBanner.onclick = () => openHistoryModal('');
    const todayImportBtn = document.getElementById('todayImportBtn');
    if (todayImportBtn) todayImportBtn.onclick = openImportHubModal;
    const todayAddSlotBtn = document.getElementById('todayAddSlotBtn');
    if (todayAddSlotBtn) todayAddSlotBtn.onclick = () => openSlotEditorModal(null);
    const todayHistoryBtn = document.getElementById('todayHistoryBtn');
    if (todayHistoryBtn) todayHistoryBtn.onclick = () => openHistoryModal('');

    document.getElementById('themeToggleBtn').onclick = async () => {
      const next = state.settings.theme === 'chalk' ? 'paper' : 'chalk';
      state.settings.theme = next;
      applyTheme(next);
      await E.setSetting('theme', next);
      renderToday();
    };
    document.getElementById('settingsBtn').onclick = openRemindersModal;
    document.getElementById('openProfileChip').onclick = () => { state.tab = 'profile'; render(); };

    document.querySelectorAll('[data-qstatus]').forEach((btn) => {
      btn.onclick = async () => {
        const status = btn.dataset.qstatus;
        state.lastQuickStatus = status;
        if (!quickTarget) {
          toast('All classes for today marked ✓');
          return;
        }
        if (status === 'absent') {
          confirmBunkIfRisky(quickTarget, state.todayISO, async () => {
            await logAttendance(quickTarget, 'absent', state.todayISO);
            toast(`${quickTarget.subjectId} marked Bunk`);
            renderToday();
          });
          return;
        }
        await logAttendance(quickTarget, status, state.todayISO);
        toast(`${quickTarget.subjectId} marked ${status === 'duty_approved' ? 'Duty' : status}`);
        renderToday();
      };
    });

    document.getElementById('markAllPresentBtn').onclick = async () => {
      const started = todaySlots.filter((sl) => sl.type !== 'optional' && !isBreakSub(sl) && E.toMins(sl.start) <= nowMins);
      if (!started.length) {
        toast('No classes have started yet — future classes are skipped');
        return;
      }
      const overwrite = started.filter((sl) => ['absent', 'bunk', 'cancelled'].includes(attMap[sl.slotId]));
      const msg = overwrite.length
        ? `${overwrite.length} class(es) are marked Bunk/Cancelled (${overwrite.map((x) => x.subjectId).join(', ')}). Mark all ${started.length} elapsed classes Present?`
        : `Mark ${started.length} elapsed class(es) as Present? Future classes stay unmarked.`;
      if (!confirm(msg)) return;
      for (const sl of started) await logAttendance(sl, 'present', state.todayISO);
      state.lastQuickStatus = 'present';
      toast(`${started.length} classes marked Present ✓`);
      renderToday();
    };

    document.querySelectorAll('[data-slot-id]').forEach((row) => {
      row.onclick = async () => {
        const sl = todaySlots.find((x) => x.slotId === row.dataset.slotId);
        if (!sl) return;
        cycleAttendance(sl, state.todayISO, renderToday);
      };
    });
  }

  function confirmBunkIfRisky(slot, dateISO, onConfirm) {
    if (!slot || slot.type === 'optional') { onConfirm(); return; }
    const summary = E.calcAttendanceSummary(state.routine, state.attendance, state.settings);
    const sub = summary.subjects.find((s) => s.subjectId === slot.subjectId);
    if (!sub || sub.hasData === false || sub.alertLevel === 'nodata' || sub.alertLevel === 'done' || sub.S <= 0 || sub.semSafeBunks >= 2) {
      onConfirm();
      return;
    }
    const w = E.getSlotWeight(slot.type, state.settings.labWeightMode);
    const afterC = sub.C + w;
    const afterPct = afterC > 0 ? (sub.A / afterC) * 100 : 0;
    const isLocked = sub.semSafeBunks <= 0;

    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">${isLocked ? '✕ No Safe Bunk Left!' : '! Final Safe Bunk Warning'}</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="bunk-alert-banner ${isLocked ? 'is-locked' : ''}">
        <div style="font-weight:800;font-size:15px">${esc(slot.subjectId)} (${esc(slot.type)})</div>
        <div class="sub-caption">
          ${isLocked
            ? `Safe bunks = 0. Skipping this may drop you below ${state.settings.targetPct}%.`
            : `Last safe bunk left for ${esc(slot.subjectId)}.`}
        </div>
        <div class="num" style="font-size:15px;font-weight:800;margin-top:4px">
          Current: ${(sub.hasData !== false && sub.C > 0) ? sub.pct.toFixed(1) + '%' : '—'} → After Bunk: ${afterPct.toFixed(1)}%
        </div>
      </div>
      <div class="form-row">
        <button class="sketch-btn sketch-btn-dark" id="bkCancelBtn" type="button">✓ Attend Instead</button>
        <button class="sketch-btn" id="bkProceedBtn" type="button">Still Mark Bunk</button>
      </div>
    `);
    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('bkCancelBtn').onclick = closeModal;
    document.getElementById('bkProceedBtn').onclick = () => {
      closeModal();
      onConfirm();
    };
  }

  async function logAttendance(slot, status, dateISO = state.todayISO, opts = {}) {
    status = normStatus(status);
    const rec = {
      id: `${dateISO}_${slot.slotId}`,
      date: dateISO,
      slotId: slot.slotId,
      subjectId: slot.subjectId,
      subjectName: slot.subjectName || slot.subjectId,
      type: slot.type || 'theory',
      status,
      weight: E.getSlotWeight(slot.type || 'theory', state.settings.labWeightMode)
    };
    const idx = state.attendance.findIndex((a) => a.id === rec.id);
    const prevRec = idx >= 0 ? { ...state.attendance[idx] } : null;
    const prevStatus = prevRec ? prevRec.status : 'unmarked';
    await E.putItem('attendance', rec);
    if (idx >= 0) state.attendance[idx] = rec;
    else state.attendance.push(rec);
    if (!opts.skipUndo && prevStatus !== status) {
      state.undoStack = [{ id: rec.id, prevRec, nextRec: { ...rec } }, ...(state.undoStack || [])].slice(0, 30);
      state.redoStack = [];
    }
    if (prevStatus !== status) {
      const aLog = [
        { ts: new Date().toLocaleString(), date: dateISO, subjectId: rec.subjectId, fromStatus: prevStatus, toStatus: status },
        ...(state.settings.auditLog || [])
      ].slice(0, 300);
      state.settings.auditLog = aLog;
      E.setSetting('auditLog', aLog).catch(() => {});
    }
  }

  async function performUndo() {
    if (!state.undoStack || !state.undoStack.length) { toast('Nothing to undo'); return; }
    const item = state.undoStack.shift();
    state.redoStack = [item, ...(state.redoStack || [])].slice(0, 30);
    if (item.prevRec) {
      await E.putItem('attendance', item.prevRec);
      const i = state.attendance.findIndex((a) => a.id === item.id);
      if (i >= 0) state.attendance[i] = item.prevRec; else state.attendance.push(item.prevRec);
    } else {
      await E.deleteItem('attendance', item.id);
      state.attendance = state.attendance.filter((a) => a.id !== item.id);
    }
    toast('Undone ✓');
    renderCurrentTab();
  }

  async function performRedo() {
    if (!state.redoStack || !state.redoStack.length) { toast('Nothing to redo'); return; }
    const item = state.redoStack.shift();
    state.undoStack = [item, ...(state.undoStack || [])].slice(0, 30);
    await E.putItem('attendance', item.nextRec);
    const i = state.attendance.findIndex((a) => a.id === item.id);
    if (i >= 0) state.attendance[i] = item.nextRec; else state.attendance.push(item.nextRec);
    toast('Redone ✓');
    renderCurrentTab();
  }

  function openTodayCustomiserModal() {
    const w = Object.assign({ showUnmarked: true, showAlerts: true, showQuickMark: true }, state.settings.todayWidgets || {});
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Customise Today Dashboard</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="sub-caption" style="margin-bottom:8px">Choose which cards appear on Today.</div>
      <label class="check-row" style="cursor:pointer"><span>Unmarked classes reminder</span><input type="checkbox" id="twUnmarked" ${w.showUnmarked ? 'checked' : ''} /></label>
      <label class="check-row" style="cursor:pointer"><span>Bunk Safety alert strip</span><input type="checkbox" id="twAlerts" ${w.showAlerts ? 'checked' : ''} /></label>
      <label class="check-row" style="cursor:pointer"><span>Quick-mark 4 action tiles</span><input type="checkbox" id="twQuick" ${w.showQuickMark ? 'checked' : ''} /></label>
      <button class="sketch-btn sketch-btn-dark btn-block" id="twSaveBtn" type="button" style="margin-top:8px">Save Dashboard</button>
    `);
    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('twSaveBtn').onclick = async () => {
      const next = {
        showUnmarked: Boolean(document.getElementById('twUnmarked')?.checked),
        showAlerts: Boolean(document.getElementById('twAlerts')?.checked),
        showQuickMark: Boolean(document.getElementById('twQuick')?.checked)
      };
      state.settings.todayWidgets = next;
      await E.setSetting('todayWidgets', next);
      closeModal();
      toast('Today dashboard updated ✓');
      renderCurrentTab();
    };
  }

  /* =====================================================================
   * SCREEN 2: ROUTINE (Vertical Timeline + Compare Commute Sync)
   * ===================================================================== */
  function buildGridIntervals(routine) {
    if (!routine || routine.length === 0) {
      return [
        { start: '09:30', end: '10:30' },
        { start: '10:30', end: '11:30' },
        { start: '11:30', end: '12:30' },
        { start: '13:30', end: '14:30' },
        { start: '14:30', end: '15:30' },
        { start: '15:30', end: '16:30' }
      ];
    }
    const pointSet = new Set();
    for (const sl of routine) {
      if (sl.start && sl.end && E.toMins(sl.end) > E.toMins(sl.start)) {
        pointSet.add(E.toMins(sl.start));
        pointSet.add(E.toMins(sl.end));
      }
    }
    const pts = Array.from(pointSet).sort((a, b) => a - b);
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    const intervals = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (b - a < 20) continue;
      const covered = routine.some((sl) => E.toMins(sl.start) < b && E.toMins(sl.end) > a);
      if (covered) {
        intervals.push({ start: toHHMM(a), end: toHHMM(b) });
      }
    }
    return intervals.length ? intervals : [{ start: '09:30', end: '10:30' }];
  }

  async function applyOneTimeReschedule(slotId, origDate, newDate, newStart, newEnd) {
    const list = Array.isArray(state.settings.reschedules) ? [...state.settings.reschedules] : [];
    // If this slot was already rescheduled onto origDate, trace back to its original date
    const existingIdx = list.findIndex((r) => r.slotId === slotId && r.newDate === origDate);
    let baseOrigDate = origDate;
    if (existingIdx >= 0) {
      baseOrigDate = list[existingIdx].origDate;
      list.splice(existingIdx, 1);
    } else {
      // Remove any previous override for same slotId + origDate
      const dupIdx = list.findIndex((r) => r.slotId === slotId && r.origDate === origDate);
      if (dupIdx >= 0) list.splice(dupIdx, 1);
    }

    // Keep original duration (e.g. 2-hour lab stays 2 hours)
    const origSlot = state.routine.find((s) => s.slotId === slotId);
    let finalEnd = newEnd;
    if (origSlot) {
      const dur = Math.max(30, E.toMins(origSlot.end) - E.toMins(origSlot.start));
      const calcEndMins = E.toMins(newStart) + dur;
      finalEnd = `${String(Math.floor(calcEndMins / 60)).padStart(2, '0')}:${String(calcEndMins % 60).padStart(2, '0')}`;
    }

    list.push({
      id: `rs_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      origDate: baseOrigDate,
      slotId,
      newDate,
      newStart,
      newEnd: finalEnd
    });

    state.settings.reschedules = list;
    await E.setSetting('reschedules', list);
    toast(`Rescheduled to ${formatShortDate(newDate)} (${newStart}) ⇄`);
    renderRoutine();
  }

  async function undoOneTimeReschedule(rescheduleId) {
    const list = (state.settings.reschedules || []).filter((r) => r.id !== rescheduleId);
    state.settings.reschedules = list;
    await E.setSetting('reschedules', list);
    toast('Reschedule undone ✓');
    renderRoutine();
  }

  function renderRoutineGridHtml(visibleSlots) {
    const hasSat = visibleSlots.some((s) => s.day === 'Sat');
    const days = hasSat ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];
    const weekDates = E.getWeekDatesForISO(state.routineWeekAnchor);
    const examMap = E.getExamBlockedDatesMap(state.settings);
    const holidays = new Set(state.settings.holidays || []);

    // Build date-aware slots for this week so Drag & Drop reschedules & Exam blocks show live!
    const weekSlots = [];
    for (const day of days) {
      const iso = weekDates[day];
      const dayResolved = E.getSlotsForDate(state.routine, iso, state.settings)
        .filter((s) => !state.settings.hideOptional || s.type !== 'optional')
        .map((s) => Object.assign({}, s, { _dateISO: iso }));
      weekSlots.push(...dayResolved);
    }

    const intervals = buildGridIntervals(weekSlots.length ? weekSlots : visibleSlots);
    const flipped = Boolean(state.routineGridFlip);
    const photoRec = state.files.find((f) => f.fileId === 'timetable_photo');

    const findSlotCovering = (day, start, end) => {
      const a = E.toMins(start);
      const b = E.toMins(end);
      return weekSlots.find((s) => s.day === day && E.toMins(s.start) <= a && E.toMins(s.end) >= b) ||
             weekSlots.find((s) => s.day === day && E.toMins(s.start) < b && E.toMins(s.end) > a) || null;
    };

    const countSpan = (slot, startIdx) => {
      const sEnd = E.toMins(slot.end);
      let span = 1;
      for (let k = startIdx + 1; k < intervals.length; k++) {
        if (E.toMins(intervals[k].end) <= sEnd + 5) span++;
        else break;
      }
      return span;
    };

    const cellInnerHtml = (sl) => {
      if (sl.type === 'break' || isBreakSub(sl)) {
        return `<div class="tt-cell-sub">LUNCH</div><div class="tt-cell-room">Break</div>`;
      }
      const tag = sl._rescheduled ? '⇄ Moved' : sl.type === 'lab' ? 'Lab' : sl.type === 'optional' ? 'Opt' : '';
      return `
        <div class="tt-cell-sub">${esc(sl.subjectId)}</div>
        ${sl.room ? `<div class="tt-cell-room">${esc(sl.room)}</div>` : ''}
        ${tag ? `<span class="tt-cell-tag">${tag}</span>` : ''}
      `;
    };

    const dayHeaderLabel = (day) => {
      const iso = weekDates[day];
      const dt = E.parseDateISO(iso);
      const ex = examMap.get(iso);
      const hol = holidays.has(iso);
      const sub = ex ? `EXAM` : hol ? `HOL` : `${dt.getDate()}/${dt.getMonth() + 1}`;
      return `${day}<br><span style="font-size:10.5px;opacity:.82;font-family:var(--font-ui)">${sub}</span>`;
    };

    const renderDropCell = (day, iv) => {
      const iso = weekDates[day];
      const ex = examMap.get(iso);
      const isMoveMode = Boolean(state.moveSource);
      return `<td class="tt-cell tt-cell-empty ${isMoveMode ? 'is-drop-target' : ''}" data-drop-date="${iso}" data-drop-day="${day}" data-drop-start="${iv.start}" data-drop-end="${iv.end}" data-add-day="${day}" data-add-start="${iv.start}" data-add-end="${iv.end}">${ex ? 'EXAM' : isMoveMode ? 'Drop' : '+'}</td>`;
    };

    const renderFilledCell = (sl, spanAttr, iv) => {
      if (sl.type === 'break' || isBreakSub(sl)) {
        return `<td class="tt-cell tt-cell-break" draggable="false" ${spanAttr} data-edit-slot="${esc(sl.slotId)}">${cellInnerHtml(sl)}</td>`;
      }
      const iso = weekDates[sl.day];
      const cls = [
        sl.type === 'lab' ? 'tt-cell-lab' : sl.type === 'optional' ? 'tt-cell-opt' : '',
        sl._rescheduled ? 'tt-cell-resched' : '',
        state.moveSource && state.moveSource.slotId === sl.slotId && state.moveSource.origDate === iso ? 'is-dragging' : ''
      ].filter(Boolean).join(' ');
      return `<td class="tt-cell is-draggable ${cls}" draggable="true" ${spanAttr} data-drag-slot="${esc(sl.slotId)}" data-drag-date="${iso}" data-resched-id="${esc(sl._rescheduleId || '')}" data-drop-date="${iso}" data-drop-day="${sl.day}" data-drop-start="${iv.start}" data-drop-end="${iv.end}" data-edit-slot="${esc(sl.slotId)}">${cellInnerHtml(sl)}</td>`;
    };

    let tableHtml = '';
    if (!flipped) {
      const skip = new Set();
      const bodyRows = intervals.map((iv, rIdx) => {
        const tds = days.map((day) => {
          const key = `${day}_${rIdx}`;
          if (skip.has(key)) return '';
          const sl = findSlotCovering(day, iv.start, iv.end);
          if (!sl) return renderDropCell(day, iv);
          const span = countSpan(sl, rIdx);
          for (let k = 1; k < span; k++) skip.add(`${day}_${rIdx + k}`);
          return renderFilledCell(sl, span > 1 ? `rowspan="${span}"` : '', iv);
        }).join('');
        return `<tr><th class="tt-sticky-col num">${iv.start}<br><span style="font-weight:500;opacity:.7">${iv.end}</span></th>${tds}</tr>`;
      }).join('');
      tableHtml = `
        <table class="tt-grid-table">
          <thead><tr><th class="tt-sticky-col">Time</th>${days.map((d) => `<th>${dayHeaderLabel(d)}</th>`).join('')}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      `;
    } else {
      const bodyRows = days.map((day) => {
        const tds = [];
        for (let cIdx = 0; cIdx < intervals.length; cIdx++) {
          const iv = intervals[cIdx];
          const sl = findSlotCovering(day, iv.start, iv.end);
          if (!sl) {
            tds.push(renderDropCell(day, iv));
          } else {
            const span = countSpan(sl, cIdx);
            tds.push(renderFilledCell(sl, span > 1 ? `colspan="${span}"` : '', iv));
            cIdx += span - 1;
          }
        }
        return `<tr><th class="tt-sticky-col">${dayHeaderLabel(day)}</th>${tds.join('')}</tr>`;
      }).join('');
      tableHtml = `
        <table class="tt-grid-table">
          <thead><tr><th class="tt-sticky-col">Day</th>${intervals.map((iv) => `<th class="num">${iv.start}<br><span style="font-weight:500;opacity:.7">${iv.end}</span></th>`).join('')}</tr></thead>
          <tbody>${bodyRows}</tbody>
        </table>
      `;
    }

    const monDt = E.parseDateISO(weekDates.Mon);
    const endDt = E.parseDateISO(weekDates[days[days.length - 1]]);
    const weekLabel = `${monDt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} – ${endDt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`;

    return `
      <div class="tt-week-bar">
        <button class="sketch-btn sketch-btn-sm" id="gridPrevWk" type="button">‹</button>
        <span class="sub-caption num" style="font-weight:800">Week: ${weekLabel}</span>
        <div style="display:flex;gap:5px">
          <button class="sketch-btn sketch-btn-sm" id="gridTodayWk" type="button">Today</button>
          <button class="sketch-btn sketch-btn-sm" id="gridNextWk" type="button">›</button>
        </div>
      </div>
      <div class="tt-grid-toolbar">
        <span class="sub-caption">${state.moveSource ? 'Tap any slot to drop class (1-time)' : 'Drag any class to reschedule (1-time)'}</span>
        <div style="display:flex;gap:5px">
          ${state.moveSource ? `<button class="sketch-btn sketch-btn-sm" id="gridCancelMove" type="button">Cancel</button>` : ''}
          ${photoRec ? `<button class="sketch-btn sketch-btn-sm" id="gridViewPhotoBtn" type="button">Photo</button>` : ''}
          <button class="sketch-btn sketch-btn-sm" id="gridFlipBtn" type="button">⇄ ${flipped ? 'Time×Day' : 'Day×Time'}</button>
        </div>
      </div>
      <div class="sketch-card" style="padding:8px">
        <div class="tt-grid-scroll">${tableHtml}</div>
      </div>
    `;
  }

  function renderAcademicCalendarViewHtml() {
    const semStart = state.settings.semesterStart || '2027-01-04';
    const semEnd = state.settings.semesterEnd || '2027-04-30';
    const holidays = [...(state.settings.holidays || [])].sort();
    const examSchedules = state.settings.examSchedules || [];
    const examBlockedCount = E.getExamBlockedDatesMap(state.settings).size;
    const savedCal = state.files.find((f) => f.fileId === 'academic_calendar');

    const startDt = E.parseDateISO(semStart);
    const endDt = E.parseDateISO(semEnd);
    const totalWeeks = Math.max(1, Math.round((endDt - startDt) / (1000 * 60 * 60 * 24 * 7)));

    if (acadPreviewUrl) {
      URL.revokeObjectURL(acadPreviewUrl);
      acadPreviewUrl = null;
    }
    if (savedCal && savedCal.blob) {
      acadPreviewUrl = URL.createObjectURL(savedCal.blob);
    }

    const events = [];
    events.push({ date: semStart, title: 'Semester Starts', tag: 'START', isMajor: true });
    for (const h of holidays) {
      events.push({ date: h, title: 'College Holiday', tag: 'HOL', isMajor: false });
    }
    for (const ex of examSchedules) {
      if (!Array.isArray(ex.dates) || !ex.dates.length) continue;
      const sorted = [...ex.dates].sort();
      const rangeNote = ex.type === 'END' && sorted.length >= 2
        ? `${formatShortDate(sorted[0])} – ${formatShortDate(sorted[sorted.length - 1])}`
        : `${sorted.length} exam day${sorted.length > 1 ? 's' : ''}`;
      events.push({ date: sorted[0], title: `${ex.name} (${rangeNote})`, tag: ex.type, isMajor: true });
    }
    events.push({ date: semEnd, title: 'Semester Ends', tag: 'END', isMajor: true });
    events.sort((a, b) => a.date.localeCompare(b.date));

    const previewSection = savedCal && acadPreviewUrl
      ? (savedCal.kind === 'pdf'
          ? `
            <div class="sketch-card sketch-card-tight">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px">
                <div style="min-width:0">
                  <strong style="font-size:14.5px">Official Academic Calendar (PDF)</strong>
                  <div class="sub-caption" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(savedCal.name)}</div>
                </div>
                <div style="display:flex;gap:5px;flex-shrink:0">
                  <button class="sketch-btn sketch-btn-sm" id="acadOpenFullBtn" type="button">Full Screen</button>
                  <button class="sketch-btn sketch-btn-sm" id="acadReplaceBtn" type="button">Replace</button>
                </div>
              </div>
              <iframe class="acad-preview-pdf" src="${acadPreviewUrl}" title="Academic Calendar PDF"></iframe>
            </div>
          `
          : `
            <div class="sketch-card sketch-card-tight">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px">
                <div style="min-width:0">
                  <strong style="font-size:14.5px">Official Academic Calendar</strong>
                  <div class="sub-caption" style="font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(savedCal.name)}</div>
                </div>
                <div style="display:flex;gap:5px;flex-shrink:0">
                  <button class="sketch-btn sketch-btn-sm" id="acadOpenFullBtn" type="button">Zoom</button>
                  <button class="sketch-btn sketch-btn-sm" id="acadReplaceBtn" type="button">Replace</button>
                </div>
              </div>
              <img class="acad-preview-img" id="acadPreviewImg" src="${acadPreviewUrl}" alt="Academic Calendar" />
            </div>
          `)
      : `
        <div class="upload-dropzone" id="acadUploadZone">
          ${SVG.cal}
          <div style="font-family:var(--font-sketch);font-size:23px;font-weight:700">Upload Academic Calendar</div>
          <div class="sub-caption">Upload your Academic Calendar (Photo or PDF) to view offline.</div>
        </div>
      `;

    return `
      <div class="sketch-card dog-ear">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:8px">
          <div>
            <div style="font-family:var(--font-sketch);font-size:24px;font-weight:700;line-height:1">Semester Overview</div>
            <div class="sub-caption num" style="margin-top:4px">${formatShortDate(semStart)} → ${formatShortDate(semEnd)} (${totalWeeks} wks)</div>
          </div>
          <div style="display:flex;gap:5px;flex-shrink:0">
            <button class="sketch-btn sketch-btn-sm" id="acadQrBtn" type="button" title="Academic Calendar QR">${SVG.qr}</button>
            <button class="sketch-btn sketch-btn-sm sketch-btn-dark" id="acadEditBtn" type="button">Upload / Edit</button>
          </div>
        </div>
        <div class="bunk-2-grid">
          <div class="sketch-card sketch-card-tight" style="padding:8px 10px">
            <div class="sub-caption" style="font-size:11px">Holidays</div>
            <div class="num" style="font-size:16px;font-weight:800">${holidays.length} day${holidays.length === 1 ? '' : 's'}</div>
          </div>
          <div class="sketch-card sketch-card-tight" style="padding:8px 10px">
            <div class="sub-caption" style="font-size:11px">Exam Days Off</div>
            <div class="num" style="font-size:16px;font-weight:800">${examBlockedCount} day${examBlockedCount === 1 ? '' : 's'}</div>
          </div>
        </div>
      </div>

      ${previewSection}

      <div class="sketch-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <strong style="font-size:15px">Semester Dates &amp; Holidays</strong>
          <span class="sub-caption">${events.length} items</span>
        </div>
        <div class="timeline">
          ${events.map((ev) => {
            const diff = getDaysUntil(ev.date);
            const pill = diff === 0 ? 'Today' : diff > 0 ? `In ${diff}d` : 'Done';
            return `
              <div class="tl-item ${ev.isMajor ? 'is-lab' : ''}" style="cursor:default">
                <span class="tl-dot"></span>
                <div class="tl-time">
                  <div>${formatShortDate(ev.date)}</div>
                  <div class="sub-caption" style="font-size:10px">${esc(ev.tag)}</div>
                </div>
                <div class="tl-mid">
                  <div style="font-weight:700;font-size:14px">${esc(ev.title)}</div>
                </div>
                <span class="room-pill" style="${diff === 0 ? 'background:var(--ink);color:var(--paper)' : ''}">${pill}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderRoutineCalendarHtml() {
    const subBar = `
      <div class="acad-sub-bar">
        <button class="sketch-chip ${state.calSubMode === 'month' ? 'active' : ''}" id="calSubMonth" type="button">Month Schedule</button>
        <button class="sketch-chip ${state.calSubMode === 'academic' ? 'active' : ''}" id="calSubAcad" type="button">Academic Cal</button>
      </div>
    `;

    if (state.calSubMode === 'academic') {
      return subBar + renderAcademicCalendarViewHtml();
    }

    const yr = state.calYear;
    const mo = state.calMonth;
    const firstDay = new Date(yr, mo, 1);
    const startDow = (firstDay.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const daysInMonth = new Date(yr, mo + 1, 0).getDate();
    const monthTitle = firstDay.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
    const examMap = E.getExamBlockedDatesMap(state.settings);
    const holidays = new Set(state.settings.holidays || []);
    const reschedDates = new Set((state.settings.reschedules || []).map((r) => r.newDate));

    const cells = [];
    for (let i = 0; i < startDow; i++) {
      cells.push(`<div class="cal-day is-outside"></div>`);
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${yr}-${String(mo + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const slots = E.getSlotsForDate(state.routine, iso, state.settings)
        .filter((s) => !state.settings.hideOptional || s.type !== 'optional');
      const ex = examMap.get(iso);
      const isHol = holidays.has(iso);
      const isToday = iso === state.todayISO;
      const isSel = iso === state.calSelectedDate;
      const hasResched = reschedDates.has(iso);

      let badge = '';
      if (ex) badge = `<span class="cal-badge">${esc(ex.type)}</span>`;
      else if (isHol) badge = `<span class="cal-badge">HOL</span>`;
      else if (slots.length > 0) badge = `<span style="font-size:9.5px;opacity:.8">${slots.length}${hasResched ? '⇄' : 'c'}</span>`;

      const cls = [
        'cal-day',
        isToday ? 'is-today' : '',
        isSel ? 'is-selected' : '',
        ex ? 'is-exam' : '',
        isHol ? 'is-holiday' : ''
      ].filter(Boolean).join(' ');

      cells.push(`<button class="${cls}" data-cal-date="${iso}" type="button"><span>${d}</span>${badge}</button>`);
    }

    // Selected Date Details
    const selISO = state.calSelectedDate;
    const selExam = examMap.get(selISO);
    const selHol = holidays.has(selISO);
    const selSlots = E.getSlotsForDate(state.routine, selISO, state.settings)
      .filter((s) => !state.settings.hideOptional || s.type !== 'optional');
    const attMap = {};
    for (const a of state.attendance) {
      if (a.date === selISO) attMap[a.slotId] = normStatus(a.status);
    }

    return `
      ${subBar}
      <div class="sketch-card">
        <div class="cal-header">
          <button class="icon-circle-btn" id="calPrevBtn" type="button" aria-label="Previous month">‹</button>
          <div class="cal-month-title">${monthTitle}</div>
          <button class="icon-circle-btn" id="calNextBtn" type="button" aria-label="Next month">›</button>
        </div>
        <div class="cal-grid">
          ${['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((x) => `<div class="cal-dow">${x}</div>`).join('')}
          ${cells.join('')}
        </div>
      </div>

      <div class="sketch-card sketch-card-tight">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:6px;flex-wrap:wrap">
          <strong style="font-size:15px">${formatNiceDate(selISO)}</strong>
          <div style="display:flex;gap:5px">
            <button class="sketch-btn sketch-btn-sm" id="calUploadAcadBtn" type="button">Academic Cal</button>
            <button class="sketch-btn sketch-btn-sm" id="calUploadExamBtn" type="button">Exam SS</button>
          </div>
        </div>
        ${selExam ? `
          <div class="bunk-alert-banner">
            <strong>${esc(selExam.name)} (${esc(selExam.type)})</strong>
            <div class="sub-caption">Regular classes automatically removed on this exam date.</div>
          </div>
        ` : selHol ? `
          <div class="sub-caption">College Holiday — no classes scheduled.</div>
        ` : selSlots.length === 0 ? `
          <div class="sub-caption">No classes scheduled on this date.</div>
        ` : selSlots.map((sl) => {
          const st = attMap[sl.slotId] || '';
          const label = st === 'present' ? '✓ P' : st === 'absent' ? '✕ B' : st === 'cancelled' ? '⊘ Cancelled' : st === 'duty_approved' ? 'Duty' : 'Mark';
          return `
            <div class="check-row" data-cal-slot="${esc(sl.slotId)}">
              <div style="display:flex;align-items:center;gap:8px;min-width:0">
                <span class="num sub-caption" style="min-width:48px">${sl.start}</span>
                <div style="min-width:0">
                  <div style="font-weight:700;font-size:14.5px">${esc(sl.subjectId)}${sl._rescheduled ? ' ⇄' : ''}</div>
                  <div class="sub-caption" style="font-size:11px">${esc(sl.room || sl.type)}</div>
                </div>
              </div>
              <div style="display:flex;gap:5px;align-items:center">
                ${sl._rescheduleId ? `<button class="sketch-btn sketch-btn-sm" data-undo-rs="${esc(sl._rescheduleId)}" type="button" style="height:26px;font-size:10px;padding:0 7px">Undo</button>` : ''}
                <span class="room-pill" style="${st === 'present' ? 'background:var(--ink);color:var(--paper)' : st === 'cancelled' ? 'border-style:dashed;opacity:.7' : ''}">${label}</span>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  /* ---- Multi-Friend Compare Helpers & Combined Timetable Renderer ---- */
  function getCompareFriends() {
    const list = Array.isArray(state.settings.compareFriends) ? state.settings.compareFriends : [];
    if (list.length > 0) return list;
    const legacy = state.settings.commuteFriend;
    if (legacy && Array.isArray(legacy.routine) && legacy.routine.length) {
      return [{ id: 'legacy_friend', name: legacy.name || 'Friend', routine: legacy.routine, addedAt: 0 }];
    }
    return [];
  }

  function getActiveCompareFriend() {
    const list = getCompareFriends();
    if (!list.length) return null;
    return list.find((f) => f.id === state.activeFriendId) || list[0];
  }

  async function addCompareFriend(name, routine) {
    const cleanName = String(name || 'Friend').trim() || 'Friend';
    const list = [...getCompareFriends()];
    const norm = cleanName.toLowerCase();
    const existingIdx = list.findIndex((f) => String(f.name || '').toLowerCase() === norm);
    let targetId;
    if (existingIdx >= 0) {
      targetId = list[existingIdx].id;
      list[existingIdx] = Object.assign({}, list[existingIdx], { name: cleanName, routine, addedAt: Date.now() });
    } else {
      targetId = `fr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      list.push({ id: targetId, name: cleanName, routine, addedAt: Date.now() });
    }
    state.settings.compareFriends = list;
    state.settings.commuteFriend = { name: cleanName, routine };
    state.activeFriendId = targetId;
    await E.setSetting('compareFriends', list);
    await E.setSetting('commuteFriend', state.settings.commuteFriend);
    return targetId;
  }

  async function removeCompareFriend(id) {
    const fr = getCompareFriends().find((f) => f.id === id);
    if (!confirm(`Remove "${fr ? fr.name : 'Friend'}" from Compare? You can re-add via QR anytime.`)) return;
    const list = getCompareFriends().filter((f) => f.id !== id);
    state.settings.compareFriends = list;
    const nextActive = list[0] || null;
    state.activeFriendId = nextActive ? nextActive.id : null;
    state.settings.commuteFriend = nextActive ? { name: nextActive.name, routine: nextActive.routine } : null;
    await E.setSetting('compareFriends', list);
    await E.setSetting('commuteFriend', state.settings.commuteFriend);
    toast('Friend removed from Compare');
    renderRoutine();
  }

  function renderCompareWeekGridHtml(friend) {
    const hideOpt = true;
    const myVis = (state.routine || []).filter((s) => !hideOpt || s.type !== 'optional');
    const frVis = (friend.routine || []).filter((s) => !hideOpt || s.type !== 'optional');
    const hasSat = [...myVis, ...frVis].some((s) => s.day === 'Sat');
    const days = hasSat ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'];

    const ptsSet = new Set();
    for (const s of [...myVis, ...frVis]) {
      const a = E.toMins(s.start);
      const b = E.toMins(s.end);
      if (b > a) { ptsSet.add(a); ptsSet.add(b); }
    }
    const pts = Array.from(ptsSet).sort((a, b) => a - b);
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

    const dayBounds = {};
    for (const d of days) {
      const allDay = [...myVis, ...frVis].filter((s) => s.day === d);
      if (allDay.length) {
        dayBounds[d] = [
          Math.min(...allDay.map((s) => E.toMins(s.start))),
          Math.max(...allDay.map((s) => E.toMins(s.end)))
        ];
      } else {
        dayBounds[d] = null;
      }
    }

    const intervals = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (b - a < 20) continue;
      const inAnyDay = days.some((d) => dayBounds[d] && a >= dayBounds[d][0] && b <= dayBounds[d][1]);
      if (inAnyDay) intervals.push({ a, b, start: toHHMM(a), end: toHHMM(b) });
    }

    if (!intervals.length) {
      return `<div class="sketch-card"><div class="sub-caption">No weekly classes to compare yet.</div></div>`;
    }

    const rowsHtml = intervals.map((iv) => {
      const cells = days.map((d) => {
        const bounds = dayBounds[d];
        if (!bounds || iv.a < bounds[0] || iv.b > bounds[1]) {
          return `<td class="cmp-wk-empty">—</td>`;
        }
        const mySl = myVis.find((s) => s.day === d && E.toMins(s.start) < iv.b && E.toMins(s.end) > iv.a);
        const frSl = frVis.find((s) => s.day === d && E.toMins(s.start) < iv.b && E.toMins(s.end) > iv.a);
        if (!mySl && !frSl) {
          return `<td class="cmp-wk-free">FREE</td>`;
        }
        if (mySl && frSl) {
          return `<td><div class="cmp-wk-line"><span class="cmp-wk-tag">You:</span> ${esc(mySl.subjectId)}</div><div class="cmp-wk-line"><span class="cmp-wk-tag">Fr:</span> ${esc(frSl.subjectId)}</div></td>`;
        }
        if (mySl) {
          return `<td><div class="cmp-wk-line"><span class="cmp-wk-tag">You:</span> ${esc(mySl.subjectId)}</div><div class="cmp-wk-line"><span class="cmp-wk-tag">Fr:</span> Free ✓</div></td>`;
        }
        return `<td><div class="cmp-wk-line"><span class="cmp-wk-tag">You:</span> Free ✓</div><div class="cmp-wk-line"><span class="cmp-wk-tag">Fr:</span> ${esc(frSl.subjectId)}</div></td>`;
      }).join('');
      return `<tr><td class="num">${iv.start}<br><span style="font-weight:500;opacity:.7">${iv.end}</span></td>${cells}</tr>`;
    }).join('');

    return `
      <div class="cmp-week-wrap">
        <table class="cmp-week-table">
          <thead><tr><th>Time</th>${days.map((d) => `<th>${d}</th>`).join('')}</tr></thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  function renderCompareViewHtml() {
    const friends = getCompareFriends();
    const activeFriend = getActiveCompareFriend();
    const myLabel = state.settings.studentName || 'You';

    const myOptSubjects = [...new Set((state.routine || []).filter((s) => s.type === 'optional').map((s) => s.subjectId))];
    const frOptSubjects = activeFriend ? [...new Set((activeFriend.routine || []).filter((s) => s.type === 'optional').map((s) => s.subjectId))] : [];
    const totalOptCount = myOptSubjects.length + frOptSubjects.length;
    const optNote = totalOptCount > 0
      ? `<div style="font-size:11px;opacity:.7;margin-top:6px;text-align:center">Optional classes hidden in Compare (${myOptSubjects.length} yours${activeFriend ? `, ${frOptSubjects.length} friend` : ''}). Tap <b>Optional</b> to count any as regular.</div>`
      : '';
    const topActions = `
      <div class="cmp-top-actions">
        <button class="sketch-btn sketch-btn-dark" id="cmpScanQrBtn" type="button" style="font-size:13px">${SVG.qr} Scan Friend QR</button>
        <button class="sketch-btn" id="cmpShowMyQrBtn" type="button" style="font-size:13px">${SVG.qr} My QR</button>
        <button class="sketch-btn" id="cmpOptionalBtn" type="button" style="font-size:13px">Optional${totalOptCount ? ` (${totalOptCount})` : ''}</button>
        <button class="sketch-btn" id="cmpGroupBtn" type="button" style="font-size:13px">Group (${friends.length})</button>
      </div>
      ${optNote}
    `;

    if (!activeFriend) {
      return `
        ${topActions}
        <div class="sketch-card" style="text-align:center;padding:18px 14px">
          <div style="font-family:var(--font-sketch);font-size:24px;font-weight:700;margin-bottom:4px">Compare with Any Friend</div>
          <div class="sub-caption">Scan any friend's bnkbud QR — even from another division or department — to see combined timetables and common free slots.</div>
        </div>
      `;
    }

    const friendsBar = `
      <div class="cmp-friends-bar">
        ${friends.map((f) => `
          <button class="cmp-friend-chip ${f.id === activeFriend.id ? 'active' : ''}" data-friend-id="${esc(f.id)}" type="button">
            <span>${esc(f.name)}</span>
            <span class="cmp-friend-del" data-del-friend="${esc(f.id)}" title="Remove">×</span>
          </button>
        `).join('')}
      </div>
    `;

    const viewToggle = `
      <div class="seg-control" style="margin-bottom:10px">
        <button class="seg-btn ${state.compareView === 'day' ? 'active' : ''}" id="cmpViewDayBtn" type="button" style="font-size:13px">Day Combined</button>
        <button class="seg-btn ${state.compareView === 'week' ? 'active' : ''}" id="cmpViewWeekBtn" type="button" style="font-size:13px">Full Week Grid</button>
      </div>
    `;

    if (state.compareView === 'week') {
      return `
        ${topActions}
        ${friendsBar}
        ${viewToggle}
        <div class="sub-caption" style="margin-bottom:6px">Combined Week: <strong>${esc(myLabel)}</strong> vs <strong>${esc(activeFriend.name)}</strong> (FREE = dono free)</div>
        ${renderCompareWeekGridHtml(activeFriend)}
      `;
    }

    const cmp = E.buildCombinedComparison(state.routine, activeFriend.routine, state.routineDay, true);
    const sync = cmp.sync;

    if (!cmp.hasClasses) {
      return `
        ${topActions}
        ${friendsBar}
        ${viewToggle}
        <div class="sketch-card" style="text-align:center;padding:16px">
          <div style="font-weight:700;margin-bottom:4px">Full Day Free (${state.routineDay})</div>
          <div class="sub-caption">Neither of you has classes on ${state.routineDay}.</div>
        </div>
      `;
    }

    const pickupCards = (!sync.solo && sync.hasClasses) ? `
      <div class="bunk-2-grid" style="margin-bottom:10px">
        <div class="sketch-card sketch-card-tight">
          <div class="sub-caption" style="font-size:11px">Morning Pickup</div>
          <div class="num" style="font-size:16px;font-weight:800">${esc(sync.pickupTime)}</div>
          <div class="sub-caption" style="font-size:10.5px">${esc(sync.morningNote)}</div>
        </div>
        <div class="sketch-card sketch-card-tight">
          <div class="sub-caption" style="font-size:11px">Evening Exit</div>
          <div class="num" style="font-size:16px;font-weight:800">${esc(sync.dropTime)}</div>
          <div class="sub-caption" style="font-size:10.5px">${esc(sync.eveningNote)}</div>
        </div>
      </div>
    ` : `<div class="sub-caption" style="margin-bottom:8px">${esc(sync.summary)}</div>`;

    const freeBanner = `
      <div class="cmp-free-banner">
        <div class="cmp-free-title">
          <span>Common Free Time (${state.routineDay})</span>
          <span class="num">${cmp.bothFreeMins ? E.fmtDur(cmp.bothFreeMins) + ' total' : 'None'}</span>
        </div>
        ${cmp.commonFree.length ? `
          <div class="cmp-free-pills">
            ${cmp.commonFree.map((f) => `<span class="cmp-free-pill num">${f.start}–${f.end} (${f.durLabel})</span>`).join('')}
          </div>
        ` : `<div class="sub-caption" style="font-size:11.5px">No common free slots during college hours.</div>`}
      </div>
    `;

    const statsRow = `
      <div class="cmp-stats-row">
        <div class="cmp-stat-pill highlight"><div class="cmp-stat-num num">${cmp.commonFree.length}</div><div class="cmp-stat-lbl">Both Free</div></div>
        <div class="cmp-stat-pill"><div class="cmp-stat-num num">${cmp.bothBusyCount}</div><div class="cmp-stat-lbl">Both Class</div></div>
        <div class="cmp-stat-pill"><div class="cmp-stat-num num">${cmp.onlyMeCount}</div><div class="cmp-stat-lbl">Only You</div></div>
        <div class="cmp-stat-pill"><div class="cmp-stat-num num">${cmp.onlyFriendCount}</div><div class="cmp-stat-lbl">Only Friend</div></div>
      </div>
    `;

    const shortFr = String(activeFriend.name || 'Friend').split(' ')[0].slice(0, 12);
    const rowsHtml = cmp.slices.map((sl) => {
      if (sl.status === 'both_free') {
        return `
          <tr class="cmp-row-free">
            <td><div class="cmp-time num">${sl.start}<br>${sl.end}</div><div class="cmp-dur">${sl.durLabel}</div></td>
            <td colspan="2" style="vertical-align:middle">
              <div class="cmp-both-free-badge">BOTH FREE • ${sl.durLabel}</div>
              <div class="cmp-cell-meta">Dono free ho — lunch / hangout / study slot</div>
            </td>
          </tr>
        `;
      }
      const myCell = sl.mySlot
        ? `<div class="cmp-cell-busy">${esc(sl.mySlot.subjectId)}</div><div class="cmp-cell-meta">${esc(sl.mySlot.room || (sl.mySlot.type === 'lab' ? 'Lab' : 'Theory'))}</div>`
        : `<span class="cmp-cell-free">Free ✓</span>`;
      const frCell = sl.friendSlot
        ? `<div class="cmp-cell-busy">${esc(sl.friendSlot.subjectId)}</div><div class="cmp-cell-meta">${esc(sl.friendSlot.room || (sl.friendSlot.type === 'lab' ? 'Lab' : 'Theory'))}</div>`
        : `<span class="cmp-cell-free">Free ✓</span>`;
      const rowCls = sl.status === 'both_busy' ? 'cmp-row-both' : '';
      const statusTag = sl.status === 'both_busy' ? 'BOTH' : sl.status === 'only_me' ? 'YOU' : 'FRIEND';
      return `
        <tr class="${rowCls}">
          <td><div class="cmp-time num">${sl.start}<br>${sl.end}</div><span class="cmp-status-tag">${statusTag}</span></td>
          <td>${myCell}</td>
          <td>${frCell}</td>
        </tr>
      `;
    }).join('');

    return `
      ${topActions}
      ${friendsBar}
      ${viewToggle}
      ${pickupCards}
      ${freeBanner}
      ${statsRow}
      <div class="sketch-card" style="padding:8px 8px 4px">
        <table class="cmp-table">
          <thead>
            <tr><th>Time</th><th>${esc(myLabel.slice(0, 12))}</th><th>${esc(shortFr)}</th></tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  function renderRoutine() {
    const visibleSlots = state.routine.filter((s) => !state.settings.hideOptional || s.type !== 'optional');
    const daySlots = visibleSlots
      .filter((s) => s.day === state.routineDay)
      .sort((a, b) => E.toMins(a.start) - E.toMins(b.start));

    let bodyHtml = '';
    if (state.routineMode === 'grid') {
      bodyHtml = renderRoutineGridHtml(visibleSlots);
    } else if (state.routineMode === 'calendar') {
      bodyHtml = renderRoutineCalendarHtml();
    } else if (state.routineMode === 'mine') {
      bodyHtml = `
        <div class="sketch-card">
          ${daySlots.length === 0 ? `
            <div style="text-align:center;padding:18px 8px" class="sub-caption">
              No classes on ${state.routineDay}. Tap below to scan photo or add slots!
            </div>
          ` : `
            <div class="timeline">
              ${daySlots.map((sl) => {
                const isBreak = sl.type === 'break' || isBreakSub(sl);
                const isLab = !isBreak && sl.type === 'lab';
                const isOpt = !isBreak && sl.type === 'optional';
                return `
                  <div class="tl-item ${isBreak ? 'is-break' : isLab ? 'is-lab' : ''}" data-edit-slot="${esc(sl.slotId)}">
                    <span class="tl-dot"></span>
                    <div class="tl-time">
                      <div>${sl.start} – ${sl.end}</div>
                      <div class="sub-caption" style="font-size:11px">${esc(isBreak ? 'Not counted' : (sl.room || ''))}</div>
                    </div>
                    <div class="tl-mid">
                      ${isBreak ? '' : (isLab ? SVG.flask : SVG.book)}
                      <div style="min-width:0">
                        <div style="font-weight:700;font-size:16px">${esc(isBreak ? (sl.subjectName || 'Lunch Break') : sl.subjectId)}</div>
                        <div class="sub-caption" style="font-size:12px">(${isBreak ? 'Break' : isLab ? 'Lab' : isOpt ? 'Optional' : 'Theory'})</div>
                      </div>
                    </div>
                    <span class="room-pill">${esc(isBreak ? 'Break' : (sl.room || (isLab ? 'Lab' : 'Room')))}</span>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </div>
      `;
    } else {
      bodyHtml = renderCompareViewHtml();
    }

    mainView.innerHTML = `
      <div class="screen-title-wrap">
        <h1 class="screen-title"><span class="screen-title-underline">Routine</span> ${SVG.sparks}</h1>
        <div style="display:flex;gap:7px">
          ${(() => {
            const upCnt = (Array.isArray(state.settings.notices) ? state.settings.notices : []).filter((n) => (n.dateISO || '') >= state.todayISO).length;
            return `<button class="icon-circle-btn notice-n-btn" id="routineNoticesIconBtn" type="button" title="Notices" aria-label="Notices"><span class="notice-n-glyph">N</span>${upCnt > 0 ? `<span class="notice-n-badge num">${upCnt}</span>` : ''}</button>`;
          })()}
          <button class="icon-circle-btn" id="routineQrHubBtn" type="button" title="Individual QR Codes" aria-label="Individual QR Codes">${SVG.qr}</button>
          <button class="icon-circle-btn" id="routineToggleCompare" type="button" title="Compare Mode">${SVG.compare}</button>
          <button class="icon-circle-btn" id="addSlotBtn" type="button" title="Add Class" aria-label="Add Class">${SVG.plus}</button>
        </div>
      </div>

      <div class="seg-control">
        <button class="seg-btn ${state.routineMode === 'mine' ? 'active' : ''}" id="rmMineBtn" type="button" style="font-size:13.5px">Timeline</button>
        <button class="seg-btn ${state.routineMode === 'grid' ? 'active' : ''}" id="rmGridBtn" type="button" style="font-size:13.5px">Grid</button>
        <button class="seg-btn ${state.routineMode === 'calendar' ? 'active' : ''}" id="rmCalBtn" type="button" style="font-size:13.5px">Calendar</button>
        <button class="seg-btn ${state.routineMode === 'compare' ? 'active' : ''}" id="rmCompBtn" type="button" style="font-size:13.5px">Compare</button>
      </div>

      ${state.routineMode === 'mine' || (state.routineMode === 'compare' && state.compareView === 'day') ? `
        <div class="chip-row">
          ${(state.settings.includeSunday ? [...E.DAYS, 'Sun'] : E.DAYS).map((d) => `<button class="sketch-chip ${state.routineDay === d ? 'active' : ''}" data-day="${d}" type="button" aria-pressed="${state.routineDay === d}">${d}</button>`).join('')}
        </div>
      ` : ''}

      ${bodyHtml}

      ${(() => {
        const allNotices = Array.isArray(state.settings.notices) ? state.settings.notices.slice() : [];
        const upcoming = allNotices
          .filter((n) => (n.dateISO || '') >= state.todayISO)
          .sort((a, b) => String(a.dateISO || '').localeCompare(String(b.dateISO || '')))
          .slice(0, 3);
        const list = upcoming.length
          ? upcoming
          : allNotices.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, 2);
        return `
          <div class="sketch-card sketch-card-tight" id="routineNoticesCard" style="cursor:pointer">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
              <div style="font-weight:800;font-size:13.5px">Notices (Date-Wise)${allNotices.length ? ` <span class="sub-caption num">(${allNotices.length})</span>` : ''}</div>
              <button class="sketch-btn sketch-btn-sm" id="routineAddNoticeBtn" type="button" style="height:26px;min-height:26px;padding:0 9px;font-size:11.5px">+ Add Notice</button>
            </div>
            ${list.length ? list.map((n) => `
              <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px dashed var(--pencil)">
                <div style="min-width:0">
                  <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                    <span class="bunk-pill" style="font-size:9.5px">${esc(n.categoryLabel || 'Notice')}</span>
                    <span class="num sub-caption" style="font-size:10.5px">${formatShortDate(n.dateISO || state.todayISO)}</span>
                  </div>
                  <div style="font-weight:700;font-size:13px;margin-top:2px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(n.title || 'Notice')}</div>
                  ${n.appliedNote ? `<div class="sub-caption" style="font-size:10.5px">✓ ${esc(n.appliedNote)}</div>` : ''}
                </div>
              </div>
            `).join('') : `
              <div class="sub-caption" style="font-size:11.5px">No notices yet. Paste a WhatsApp notice or share a PDF/photo to auto-update your routine, holidays &amp; exams.</div>
            `}
          </div>
        `;
      })()}

      <button class="sketch-btn btn-block" id="scanImportBtn" type="button">
        ${SVG.qr} Scan / Import Timetable
      </button>
    `;

    document.getElementById('rmMineBtn').onclick = () => { state.routineMode = 'mine'; state.moveSource = null; renderRoutine(); };
    document.getElementById('rmGridBtn').onclick = () => { state.routineMode = 'grid'; renderRoutine(); };
    document.getElementById('rmCalBtn').onclick = () => { state.routineMode = 'calendar'; state.moveSource = null; renderRoutine(); };
    document.getElementById('rmCompBtn').onclick = () => { state.routineMode = 'compare'; state.moveSource = null; renderRoutine(); };
    const routineNoticesIconBtn = document.getElementById('routineNoticesIconBtn');
    if (routineNoticesIconBtn) routineNoticesIconBtn.onclick = () => openNoticesPage();
    document.getElementById('routineQrHubBtn').onclick = () => openQrHubModal('profile');
    document.getElementById('routineToggleCompare').onclick = () => {
      state.routineMode = state.routineMode === 'compare' ? 'mine' : 'compare';
      renderRoutine();
    };
    document.getElementById('addSlotBtn').onclick = () => openSlotEditorModal(null);
    document.getElementById('scanImportBtn').onclick = openImportHubModal;
    const routineAddNoticeBtn = document.getElementById('routineAddNoticeBtn');
    if (routineAddNoticeBtn) routineAddNoticeBtn.onclick = (e) => { e.stopPropagation(); openNoticesModal(); };
    const routineNoticesCard = document.getElementById('routineNoticesCard');
    if (routineNoticesCard) routineNoticesCard.onclick = () => openNoticesModal();

    // Compare Mode controls
    const cmpScanBtn = document.getElementById('cmpScanQrBtn');
    const cmpMyQrBtn = document.getElementById('cmpShowMyQrBtn');
    const cmpDayBtn = document.getElementById('cmpViewDayBtn');
    const cmpWeekBtn = document.getElementById('cmpViewWeekBtn');
    if (cmpScanBtn) cmpScanBtn.onclick = () => openQrScannerModal(false, { autoSaveAsFriend: true });
    if (cmpMyQrBtn) cmpMyQrBtn.onclick = () => openQrHubModal('profile');
    if (cmpDayBtn) cmpDayBtn.onclick = () => { state.compareView = 'day'; renderRoutine(); };
    if (cmpWeekBtn) cmpWeekBtn.onclick = () => { state.compareView = 'week'; renderRoutine(); };
    const cmpOptBtn = document.getElementById('cmpOptionalBtn');
    if (cmpOptBtn) cmpOptBtn.onclick = openOptionalManagerModal;
    const cmpGroupBtn = document.getElementById('cmpGroupBtn');
    if (cmpGroupBtn) cmpGroupBtn.onclick = openGroupCompareModal;
    document.querySelectorAll('[data-friend-id]').forEach((chip) => {
      chip.onclick = () => {
        state.activeFriendId = chip.dataset.friendId;
        const f = getActiveCompareFriend();
        if (f) {
          state.settings.commuteFriend = { name: f.name, routine: f.routine };
          E.setSetting('commuteFriend', state.settings.commuteFriend);
        }
        renderRoutine();
      };
    });
    document.querySelectorAll('[data-del-friend]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        removeCompareFriend(btn.dataset.delFriend);
      };
    });

    // Grid controls + HTML5 Drag & Drop + Touch Tap-to-Move
    const shiftWeek = (deltaDays) => {
      const dt = E.parseDateISO(state.routineWeekAnchor);
      dt.setDate(dt.getDate() + deltaDays);
      state.routineWeekAnchor = E.formatDateISO(dt);
      state.moveSource = null;
      renderRoutine();
    };
    const prevWk = document.getElementById('gridPrevWk');
    const nextWk = document.getElementById('gridNextWk');
    const todayWk = document.getElementById('gridTodayWk');
    const cancelMove = document.getElementById('gridCancelMove');
    if (prevWk) prevWk.onclick = () => shiftWeek(-7);
    if (nextWk) nextWk.onclick = () => shiftWeek(7);
    if (todayWk) todayWk.onclick = () => { state.routineWeekAnchor = state.todayISO; state.moveSource = null; renderRoutine(); };
    if (cancelMove) cancelMove.onclick = () => { state.moveSource = null; renderRoutine(); };

    const flipBtn = document.getElementById('gridFlipBtn');
    if (flipBtn) flipBtn.onclick = () => { state.routineGridFlip = !state.routineGridFlip; renderRoutine(); };
    const gridPhotoBtn = document.getElementById('gridViewPhotoBtn');
    if (gridPhotoBtn) {
      gridPhotoBtn.onclick = () => {
        const rec = state.files.find((f) => f.fileId === 'timetable_photo');
        if (rec) openStoredFile(rec);
      };
    }

    // Wire HTML5 Drag & Drop on Grid cells
    if (state.routineMode === 'grid') {
      let dragged = null;
      document.querySelectorAll('[data-drag-slot]').forEach((cell) => {
        cell.addEventListener('dragstart', (ev) => {
          dragged = { slotId: cell.dataset.dragSlot, origDate: cell.dataset.dragDate };
          cell.classList.add('is-dragging');
          if (ev.dataTransfer) {
            ev.dataTransfer.effectAllowed = 'move';
            ev.dataTransfer.setData('text/plain', JSON.stringify(dragged));
          }
        });
        cell.addEventListener('dragend', () => {
          cell.classList.remove('is-dragging');
          document.querySelectorAll('.is-drop-target').forEach((el) => el.classList.remove('is-drop-target'));
        });
      });

      document.querySelectorAll('[data-drop-date]').forEach((cell) => {
        cell.addEventListener('dragover', (ev) => {
          ev.preventDefault();
          cell.classList.add('is-drop-target');
        });
        cell.addEventListener('dragleave', () => {
          cell.classList.remove('is-drop-target');
        });
        cell.addEventListener('drop', (ev) => {
          ev.preventDefault();
          cell.classList.remove('is-drop-target');
          let payload = dragged;
          if (!payload && ev.dataTransfer) {
            try { payload = JSON.parse(ev.dataTransfer.getData('text/plain')); } catch (_) {}
          }
          if (!payload || !payload.slotId) return;
          applyOneTimeReschedule(
            payload.slotId,
            payload.origDate,
            cell.dataset.dropDate,
            cell.dataset.dropStart,
            cell.dataset.dropEnd
          );
        });
      });
    }

    // Calendar controls + Academic Cal sub-view controls
    const calSubMonth = document.getElementById('calSubMonth');
    const calSubAcad = document.getElementById('calSubAcad');
    if (calSubMonth) calSubMonth.onclick = () => { state.calSubMode = 'month'; renderRoutine(); };
    if (calSubAcad) calSubAcad.onclick = () => { state.calSubMode = 'academic'; renderRoutine(); };

    const acadQrBtn = document.getElementById('acadQrBtn');
    const acadEditBtn = document.getElementById('acadEditBtn');
    const acadReplaceBtn = document.getElementById('acadReplaceBtn');
    const acadUploadZone = document.getElementById('acadUploadZone');
    const acadOpenFullBtn = document.getElementById('acadOpenFullBtn');
    const acadPreviewImg = document.getElementById('acadPreviewImg');
    if (acadQrBtn) acadQrBtn.onclick = () => openQrHubModal('academic');
    if (acadEditBtn) acadEditBtn.onclick = openAcademicCalendarModal;
    if (acadReplaceBtn) acadReplaceBtn.onclick = openAcademicCalendarModal;
    if (acadUploadZone) acadUploadZone.onclick = openAcademicCalendarModal;
    const openAcadFull = () => {
      const rec = state.files.find((f) => f.fileId === 'academic_calendar');
      if (rec) openStoredFile(rec);
    };
    if (acadOpenFullBtn) acadOpenFullBtn.onclick = openAcadFull;
    if (acadPreviewImg) acadPreviewImg.onclick = openAcadFull;

    const calPrev = document.getElementById('calPrevBtn');
    const calNext = document.getElementById('calNextBtn');
    const calExamBtn = document.getElementById('calUploadExamBtn');
    const calAcadBtn = document.getElementById('calUploadAcadBtn');
    if (calPrev) calPrev.onclick = () => {
      state.calMonth--;
      if (state.calMonth < 0) { state.calMonth = 11; state.calYear--; }
      renderRoutine();
    };
    if (calNext) calNext.onclick = () => {
      state.calMonth++;
      if (state.calMonth > 11) { state.calMonth = 0; state.calYear++; }
      renderRoutine();
    };
    if (calExamBtn) calExamBtn.onclick = openExamUploadModal;
    if (calAcadBtn) calAcadBtn.onclick = () => { state.calSubMode = 'academic'; renderRoutine(); };

    document.querySelectorAll('[data-cal-date]').forEach((btn) => {
      btn.onclick = () => {
        state.calSelectedDate = btn.dataset.calDate;
        renderRoutine();
      };
    });
    document.querySelectorAll('[data-undo-rs]').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        undoOneTimeReschedule(btn.dataset.undoRs);
      };
    });
    document.querySelectorAll('[data-cal-slot]').forEach((row) => {
      row.onclick = async () => {
        const selISO = state.calSelectedDate;
        const selSlots = E.getSlotsForDate(state.routine, selISO, state.settings);
        const sl = selSlots.find((x) => x.slotId === row.dataset.calSlot);
        if (!sl) return;
        cycleAttendance(sl, selISO, renderRoutine);
      };
    });

    document.querySelectorAll('[data-day]').forEach((btn) => {
      btn.onclick = () => { state.routineDay = btn.dataset.day; renderRoutine(); };
    });

    document.querySelectorAll('[data-edit-slot]').forEach((el) => {
      el.onclick = () => {
        // Mobile tap-to-move drop target
        if (state.routineMode === 'grid' && state.moveSource) {
          applyOneTimeReschedule(
            state.moveSource.slotId,
            state.moveSource.origDate,
            el.dataset.dropDate,
            el.dataset.dropStart,
            el.dataset.dropEnd
          );
          state.moveSource = null;
          return;
        }
        const sl = state.routine.find((x) => x.slotId === el.dataset.editSlot);
        if (sl) {
          const rsId = el.dataset.reschedId || '';
          const dragDate = el.dataset.dragDate || '';
          openSlotEditorModal(sl, false, { rescheduleId: rsId, gridDate: dragDate });
        }
      };
    });

    document.querySelectorAll('[data-add-day]').forEach((el) => {
      el.onclick = () => {
        if (state.routineMode === 'grid' && state.moveSource) {
          applyOneTimeReschedule(
            state.moveSource.slotId,
            state.moveSource.origDate,
            el.dataset.dropDate,
            el.dataset.dropStart,
            el.dataset.dropEnd
          );
          state.moveSource = null;
          return;
        }
        openSlotEditorModal({
          slotId: `custom_${Date.now()}`,
          day: el.dataset.addDay,
          start: el.dataset.addStart,
          end: el.dataset.addEnd,
          subjectId: '',
          subjectName: '',
          room: '',
          faculty: '',
          type: 'theory'
        }, true);
      };
    });
  }

  /* =====================================================================
   * SCREEN 3: BUNK CALC (Donut Ring + Subject Bars + Leave Simulator)
   * ===================================================================== */
  function renderBunk() {
    const summary = E.calcAttendanceSummary(state.routine, state.attendance, state.settings);
    const ov = summary.overall;
    const hasData = ov.hasData !== false && ov.C > 0;
    const pct = hasData ? ov.pct : 0;
    const unmarkedCount = (summary.unmarked && summary.unmarked.count) || 0;
    const recoveryText = ov.impossible
      ? `Target unreachable — max possible is ${ov.maxPossiblePct != null ? Number(ov.maxPossiblePct).toFixed(1) : '—'}%. Attend every class.`
      : (ov.needToRecover > 0 ? `Attend the next ${ov.needToRecover} classes to reach ${state.settings.targetPct}%.` : '');
    const r = 50;
    const circ = 2 * Math.PI * r;
    const ringMode = state.bunkRingMode || (hasData ? 'attendance' : 'budget');
    const budgetFrac = ov.maxAllowedBunks > 0 ? Math.min(1, Math.max(0, ov.semSafeBunks / ov.maxAllowedBunks)) : 0;
    const ringFrac = ringMode === 'budget' ? budgetFrac : (hasData ? Math.min(1, Math.max(0, pct / 100)) : 0);
    const offset = circ * (1 - ringFrac);
    const targetDeg = -90 + (Number(state.settings.targetPct || 75) / 100) * 360;
    const ringMainVal = ringMode === 'budget' ? String(ov.semSafeBunks) : (hasData ? pct.toFixed(1) + '%' : '0%');
    const ringSubLbl = ringMode === 'budget' ? `of ${ov.maxAllowedBunks} bunks` : (hasData ? 'Attendance' : '0 logged');
    const ringHint = ringMode === 'budget' ? 'Tap: Att %' : 'Tap: Bunks';

    const labModeLabel = state.settings.labWeightMode === 'session' ? 'Lab = 1 session' : 'Lab = 2 classes';
    const examBlockedCount = E.getExamBlockedDatesMap(state.settings).size;
    const lockedSubs = summary.subjects.filter((s) => s.hasData !== false && s.alertLevel !== 'nodata' && s.alertLevel !== 'done' && s.S > 0 && s.semSafeBunks <= 0);
    const warnSubs = summary.subjects.filter((s) => s.hasData !== false && s.alertLevel !== 'nodata' && s.alertLevel !== 'done' && s.S > 0 && s.semSafeBunks >= 1 && s.semSafeBunks <= 3);

    mainView.innerHTML = `
      <div class="screen-title-wrap">
        <h1 class="screen-title"><span class="screen-title-underline">Bunk Calc</span> ${SVG.sparks}</h1>
        <button class="sketch-btn sketch-btn-sm" id="labWeightToggle" type="button" aria-pressed="${state.settings.labWeightMode === 'session'}" title="Switch lab weight: 2 classes (2h) or 1 session">
          <span class="num" style="font-size:11px;font-weight:800">${labModeLabel}</span>
        </button>
      </div>

      <!-- Proactive Bunk Warning Ladder Banner (3 -> 2 -> 1 -> 0 Locked) -->
      ${lockedSubs.length > 0 ? `
        <div class="bunk-alert-banner is-locked">
          <div style="font-weight:800;font-size:13.5px">✕ Safe Bunk Removed (${lockedSubs.length} subject${lockedSubs.length > 1 ? 's' : ''})</div>
          <div class="sub-caption">
            ${lockedSubs.map((s) => `${esc(s.subjectId)}: 0 bunks left — Must Attend!`).join(' • ')}
          </div>
        </div>
      ` : ''}
      ${warnSubs.length > 0 ? `
        <div class="bunk-alert-banner">
          <div style="font-weight:800;font-size:13px">! Low Safe Bunk Warning</div>
          <div class="sub-caption">
            ${warnSubs.map((s) => `${esc(s.subjectId)}: ${s.alertLabel}`).join(' • ')}
          </div>
        </div>
      ` : ''}

      ${recoveryText ? `<div class="bunk-alert-banner ${ov.impossible ? 'is-locked' : ''}"><div style="font-weight:800;font-size:13px">${ov.impossible ? '✕ Target Impossible' : 'Recovery Plan'}</div><div class="sub-caption">${esc(recoveryText)}</div></div>` : ''}
      ${unmarkedCount > 0 ? `<button class="bunk-alert-banner" id="bunkUnmarkedBtn" type="button" style="width:100%;text-align:left;cursor:pointer"><div style="font-weight:800;font-size:13px">${unmarkedCount} past classes unmarked</div><div class="sub-caption">Tap to mark in History for accurate calculations.</div></button>` : ''}
      ${summary.subjects.length === 0 ? `<div class="sketch-card" style="display:flex;flex-direction:column;gap:8px"><div style="font-weight:800">No subjects yet</div><div class="sub-caption">Add or import classes in Routine to calculate your bunk budget.</div><div class="form-row"><button class="sketch-btn sketch-btn-dark" id="bunkImportBtn" type="button">Import Timetable</button><button class="sketch-btn" id="bunkAddSlotBtn" type="button">+ Add Class</button></div></div>` : ''}

      <!-- Donut Hero + Day-1 Semester Stats -->
      <div class="bunk-hero">
        <button class="ring-btn" id="bunkRingBtn" type="button" aria-label="Toggle ring between Attendance and Bunks Left" title="Tap to switch Attendance % / Bunks Left">
          <svg viewBox="0 0 124 124" width="124" height="124" style="color:var(--ink);display:block">
            <defs>
              <pattern id="ringHatch" width="6" height="6" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                <line x1="0" y1="0" x2="0" y2="6" stroke="currentColor" stroke-width="3.2" />
              </pattern>
            </defs>
            <circle cx="62" cy="62" r="${r}" fill="none" stroke="var(--paper-muted)" stroke-width="14" />
            <circle class="ring-arc" cx="62" cy="62" r="${r}" fill="none" stroke="var(--ink)" stroke-width="15"
              stroke-dasharray="${circ}" stroke-dashoffset="${offset}" transform="rotate(-90 62 62)" stroke-linecap="butt" opacity="0.22" />
            <circle class="ring-arc" cx="62" cy="62" r="${r}" fill="none" stroke="url(#ringHatch)" stroke-width="13"
              stroke-dasharray="${circ}" stroke-dashoffset="${offset}" transform="rotate(-90 62 62)" />
            <circle cx="62" cy="62" r="${r + 7}" fill="none" stroke="var(--ink)" stroke-width="1.6" />
            <circle cx="62" cy="62" r="${r - 7}" fill="none" stroke="var(--ink)" stroke-width="1.6" />
            ${ringMode === 'attendance' ? `<line x1="104" y1="62" x2="120" y2="62" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round" transform="rotate(${targetDeg} 62 62)" />` : ''}
          </svg>
          <div class="ring-center">
            <div class="ring-pct num" data-roll-key="bunk_ring_val">${ringMainVal}</div>
            <div class="ring-label">${ringSubLbl}</div>
            <div class="ring-hint">${ringHint}</div>
          </div>
        </button>
        <div>
          <div class="bunk-meta-row">${SVG.target}<div><div class="sub-caption" style="font-size:11px">Total Sem Classes</div><div class="num" style="font-weight:800">${ov.S} (${ov.R} left)</div></div></div>
          <div class="bunk-meta-row">${SVG.cal}<div><div class="sub-caption" style="font-size:11px">Day-1 Allowed Bunks</div><div class="num" style="font-weight:800">${ov.maxAllowedBunks} total (${ov.bunksUsed} used, incl. unmarked)</div></div></div>
          <div class="bunk-meta-row">${SVG.layers}<div><div class="sub-caption" style="font-size:11px">Safe Now / Sem Budget</div><div class="num" style="font-weight:800">${ov.safeBunks} now · ${ov.semSafeBunks} sem left</div></div></div>
        </div>
      </div>

      <!-- Conducted | Exam Days Blocked Cards -->
      <div class="bunk-2-grid">
        <div class="sketch-card sketch-card-tight" style="display:flex;align-items:center;gap:8px">
          ${SVG.cal}
          <div>
            <div class="sub-caption" style="font-size:11px">Attended / Done</div>
            <div class="num" style="font-weight:800;font-size:14px">${ov.A} / ${ov.C}</div>
          </div>
        </div>
        <div class="sketch-card sketch-card-tight" id="bunkExamCard" style="display:flex;align-items:center;gap:8px;cursor:pointer">
          ${SVG.clipboard}
          <div>
            <div class="sub-caption" style="font-size:11px">Exam Days Off</div>
            <div class="num" style="font-weight:800;font-size:14px">${examBlockedCount} day${examBlockedCount === 1 ? '' : 's'} ›</div>
          </div>
        </div>
      </div>

      <!-- v3.1.0 Smart Bunk Planner -->
      ${(() => {
        const planDate = state.smartBunkDate || state.todayISO;
        const friends = getCompareFriends();
        const plan = (typeof E.buildSmartBunkPlan === 'function')
          ? E.buildSmartBunkPlan(state.routine, state.attendance, state.settings, planDate, friends)
          : null;
        if (!plan) return '';
        const tierStyle = (t) => t === 'danger'
          ? 'border:1.5px solid #b91c1c;color:#b91c1c;font-weight:800'
          : t === 'safe'
            ? 'background:var(--ink);color:var(--paper);font-weight:700'
            : 'border:1.5px dashed var(--ink);font-weight:700';
        return `
        <div class="sketch-card sketch-card-tight" id="smartBunkCard">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px">
            <div>
              <div style="font-family:var(--font-sketch);font-size:21px;font-weight:700;line-height:1.1">Smart Bunk Planner</div>
              <div class="sub-caption" style="font-size:11px">${esc(plan.dayName)} • Week ${esc(plan.weekParity)} • ${esc(plan.dateISO)}</div>
            </div>
            <input class="input num" id="smartBunkDateInp" type="date" value="${esc(plan.dateISO)}" style="width:128px;height:30px;font-size:12px;padding:0 6px" />
          </div>
          <div style="padding:7px 9px;border:1.5px solid var(--ink);border-radius:10px;margin-bottom:8px;font-size:12px;font-weight:700">
            ${esc(plan.dayVerdict)}
          </div>
          ${plan.items.length === 0 ? `<div class="sub-caption">No regular classes scheduled on this date.</div>` : `
            <div style="display:flex;flex-direction:column;gap:6px">
              ${plan.items.map((it) => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:7px 9px;border:1.4px solid var(--ink);border-radius:10px">
                  <div style="min-width:0">
                    <div style="font-weight:800;font-size:13.5px">${esc(it.subjectName)} <span class="num" style="font-weight:700;opacity:.75">${it.pct != null ? it.pct + '%' : '—'}</span></div>
                    <div class="sub-caption num" style="font-size:11px">${esc(it.start)} – ${esc(it.end)} • ${esc(it.reason)}</div>
                    ${it.freeFriends.length ? `<div class="sub-caption" style="font-size:10.5px;font-weight:700">Free friends: ${esc(it.freeFriends.join(', '))}</div>` : ''}
                  </div>
                  <span style="font-size:10.5px;padding:3px 7px;border-radius:999px;white-space:nowrap;${tierStyle(it.tier)}">${esc(it.status)}</span>
                </div>
              `).join('')}
            </div>
          `}
        </div>`;
      })()}

      <!-- v3.1.0: Plan My Week — Cumulative Multi-Lecture Planner -->
      ${(() => {
        const wp = E.planMyWeek(
          state.routine,
          state.attendance,
          state.settings,
          state.planWeekAnchor || state.todayISO,
          state.plannedWeekBunks || []
        );
        return `
        <div class="sketch-card sketch-card-tight" id="planMyWeekCard">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:6px">
            <div>
              <div style="font-family:var(--font-sketch);font-size:21px;font-weight:700;line-height:1.1">Plan My Week</div>
              <div class="sub-caption" style="font-size:11px">Tap lectures to toggle Planned Bunk • cumulative impact live</div>
            </div>
            <div style="display:flex;gap:4px;align-items:center">
              <input class="input num" id="pwkDateInp" type="date" value="${esc(state.planWeekAnchor || state.todayISO)}" style="width:118px;height:28px;font-size:11px;padding:0 5px" />
              ${wp.plannedBunkTotal > 0 ? `<button class="sketch-btn sketch-btn-sm" id="pwkResetBtn" type="button" style="height:28px;font-size:11px">Reset</button>` : ''}
            </div>
          </div>
          <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin-bottom:8px;text-align:center">
            <div style="border:1.4px solid var(--ink);border-radius:9px;padding:5px 3px"><div class="num" style="font-size:17px;font-weight:800">${wp.scheduledTotal}</div><div class="sub-caption" style="font-size:10px">Scheduled</div></div>
            <div style="border:1.4px solid var(--ink);border-radius:9px;padding:5px 3px"><div class="num" style="font-size:17px;font-weight:800">${wp.attendTotal}</div><div class="sub-caption" style="font-size:10px">Attend</div></div>
            <div style="border:1.4px solid var(--ink);border-radius:9px;padding:5px 3px;background:var(--ink);color:var(--paper)"><div class="num" style="font-size:17px;font-weight:800">${wp.plannedBunkTotal}</div><div style="font-size:10px;opacity:.85">Bunks</div></div>
            <div style="border:1.4px solid var(--ink);border-radius:9px;padding:5px 3px"><div class="num" style="font-size:17px;font-weight:800">${wp.overallProjectedPct}%</div><div class="sub-caption" style="font-size:10px">Projected</div></div>
          </div>
          ${wp.violations.length > 0 ? `
            <div style="padding:7px 9px;border:1.8px solid #b91c1c;color:#b91c1c;border-radius:10px;margin-bottom:8px;font-size:11.5px;font-weight:700">
              Cumulative Target Violation: ${esc(wp.violations.map((v) => v.message).join(' • '))}
            </div>
          ` : wp.plannedBunkTotal > 0 ? `
            <div style="padding:6px 9px;border:1.5px solid var(--ink);border-radius:10px;margin-bottom:8px;font-size:11.5px;font-weight:700">
              Safe weekly plan — all attendance targets stay intact.
            </div>
          ` : ''}
          <div style="display:flex;flex-direction:column;gap:6px">
            ${wp.days.map((d) => `
              <div style="border:1.2px dashed var(--ink);border-radius:10px;padding:6px 8px">
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:${d.lectures.length ? '5px' : '0'}">
                  <span style="font-weight:800;font-size:12.5px">${esc(d.dayName)} <span class="sub-caption num" style="font-weight:600">${esc(d.dateISO.slice(5))}</span></span>
                  <span class="sub-caption num" style="font-size:11px;font-weight:700">${d.bunkCount} bunk • ${d.attendCount} attend</span>
                </div>
                ${d.lectures.length === 0 ? `<div class="sub-caption" style="font-size:11px">No regular classes</div>` : `
                  <div class="chip-row-wrap" style="gap:5px">
                    ${d.lectures.map((l) => `
                      <button type="button" data-pwk-key="${esc(l.key)}" style="padding:4px 8px;border-radius:999px;font-size:11px;font-weight:700;cursor:pointer;border:1.4px solid var(--ink);${l.plannedBunk ? 'background:var(--ink);color:var(--paper);text-decoration:line-through' : 'background:var(--paper);color:var(--ink)'}">
                        ${esc(l.subjectId)} ${esc(l.start)} (${l.subjProjectedPct}%)
                      </button>
                    `).join('')}
                  </div>
                `}
              </div>
            `).join('')}
          </div>
        </div>`;
      })()}

      <!-- Subject-wise Attendance + Day-1 Total Bunks + 3-2-1-0 Warning Ladder -->
      <div>
        <div style="display:flex;justify-content:space-between;align-items:baseline;margin-bottom:4px">
          <span style="font-family:var(--font-sketch);font-size:23px;font-weight:700;font-style:italic">Subject-wise Bunk Budget</span>
          <span class="sub-caption">Target ${state.settings.targetPct}%</span>
        </div>
        <div class="sketch-card sketch-card-tight">
          ${summary.subjects.length === 0 ? `<div class="sub-caption">No core subjects yet. Add classes in Routine!</div>` : summary.subjects.map((sub) => {
            const subHasData = sub.hasData !== false && sub.C > 0;
            const p = subHasData ? Math.round(sub.pct) : 0;
            const subNote = sub.impossible
              ? `Target unreachable, max ${sub.maxPossiblePct != null ? Number(sub.maxPossiblePct).toFixed(1) : '—'}%`
              : (sub.needToRecover > 0 ? `Attend next ${sub.needToRecover} classes to hit target` : '');
            return `
              <div class="bunk-sub-card" data-bunk-sub="${esc(sub.subjectId)}" role="button" aria-label="${esc(sub.subjectId)} history" style="cursor:pointer" title="Tap for subject history">
                <div class="bunk-sub-top">
                  <div style="display:flex;align-items:center;gap:6px;min-width:0">
                    <strong style="font-size:14px">${esc(sub.subjectId)}</strong>
                    <span class="num sub-caption">${subHasData ? p + '%' : '—'}</span>
                  </div>
                  <span class="bunk-pill ${sub.alertLevel}">${esc(sub.alertLabel)}</span>
                </div>
                <div class="hatch-bar hatch-bar-sm"><div class="hatch-fill" style="width:${Math.min(100, p)}%"></div></div>
                ${subNote ? `<div class="sub-caption" style="font-weight:700">${esc(subNote)}</div>` : ''}
                ${sub.condonationEligible ? `<div class="sub-caption" style="font-size:11px;font-weight:700">Medical/Condonation eligible (${state.settings.condonationPct || 65}% rule)</div>` : ''}
                <div class="bunk-sub-meta num">
                  <span>Target: <strong>${sub.effectiveTarget || target}%</strong></span>
                  <span>Sem Total: <strong>${sub.S}</strong></span>
                  <span>Day-1 Bunks: <strong>${sub.maxAllowedBunks}</strong></span>
                  <span>Safe Now: <strong>${sub.safeBunks}</strong></span>
                  <span>Sem Left: <strong>${sub.semSafeBunks}</strong></span>
                  <span>Used: <strong>${sub.bunksUsed}</strong></span>
                  <span>Done: ${sub.A}/${sub.C}</span>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      ${(() => {
        const trend = (typeof E.calcWeeklyTrend === 'function') ? E.calcWeeklyTrend(state.attendance, state.settings, 6) : [];
        const hasTrend = trend.some((b) => b.C > 0);
        return `
        <div class="sketch-card sketch-card-tight" id="whatIfSimCard">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
            <div style="font-family:var(--font-sketch);font-size:19px;font-weight:700">What-If Lecture Simulator</div>
            <button class="sketch-btn sketch-btn-sm" id="whatIfResetBtn" type="button" style="height:26px;font-size:11px">Reset</button>
          </div>
          <div class="field" style="margin-bottom:8px">
            <select class="input" id="whatIfSubSel" style="height:34px;font-size:13px">
              <option value="__ALL__">Overall (${summary.overall.A}/${summary.overall.C})</option>
              ${summary.subjects.map((sb) => `<option value="${esc(sb.subjectId)}">${esc(sb.subjectName)} (${sb.A}/${sb.C})</option>`).join('')}
            </select>
          </div>
          <div class="form-row" style="margin-bottom:8px">
            <button class="sketch-btn sketch-btn-sm" id="whatIfAddABtn" type="button">+1 Attend (<span id="whatIfACnt">0</span>)</button>
            <button class="sketch-btn sketch-btn-sm" id="whatIfAddBBtn" type="button">+1 Bunk (<span id="whatIfBCnt">0</span>)</button>
          </div>
          <div id="whatIfResult" class="sub-caption num" style="font-size:12.5px;line-height:1.45">Tap +1 Attend or +1 Bunk to preview impact.</div>
        </div>
        <div class="sketch-card sketch-card-tight">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <div style="font-family:var(--font-sketch);font-size:18px;font-weight:700">6-Week Attendance Trend</div>
            <span class="sub-caption" style="font-size:11px">${hasTrend ? 'Last 6 weeks' : 'Mark classes to see trend'}</span>
          </div>
          <div style="display:grid;grid-template-columns:repeat(6,1fr);gap:6px;align-items:end;height:74px;padding-top:6px">
            ${trend.map((b) => {
              const h = b.pct == null ? 6 : Math.max(10, Math.round((b.pct / 100) * 50));
              return `<div style="display:flex;flex-direction:column;align-items:center;gap:3px">
                <div class="num" style="font-size:10px;opacity:${b.pct == null ? '.45' : '1'}">${b.pct == null ? '-' : b.pct + '%'}</div>
                <div style="width:100%;height:${h}px;border:1.5px solid var(--ink);border-radius:4px;background:${b.pct == null ? 'transparent' : 'repeating-linear-gradient(45deg,var(--ink),var(--ink) 2px,transparent 2px,transparent 5px)'}"></div>
                <div style="font-size:10px;opacity:.75">${esc(b.label)}</div>
              </div>`;
            }).join('')}
          </div>
        </div>`;
      })()}

      <div class="form-row">
        <button class="sketch-btn sketch-btn-dark" id="simLeaveBtn" type="button" style="font-size:13.5px">Simulate Leave</button>
        <button class="sketch-btn" id="bunkPoliciesBtn" type="button" style="font-size:13.5px">Targets &amp; Policy</button>
      </div>
      <div class="form-row">
        <button class="sketch-btn" id="bunkExamUploadBtn" type="button" style="font-size:13.5px">Upload Exam SS</button>
        <button class="sketch-btn" id="bunkHistoryBtn" type="button" style="font-size:13.5px">History</button>
      </div>
    `;

    const bunkRingBtn = document.getElementById('bunkRingBtn');
    if (bunkRingBtn) bunkRingBtn.onclick = () => {
      const cur = state.bunkRingMode || (hasData ? 'attendance' : 'budget');
      state.bunkRingMode = cur === 'budget' ? 'attendance' : 'budget';
      if (window.BnkMotion) window.BnkMotion.triggerHapticDetent(bunkRingBtn, false);
      renderBunk();
    };
    document.getElementById('labWeightToggle').onclick = async () => {
      state.settings.labWeightMode = state.settings.labWeightMode === 'hourly' ? 'session' : 'hourly';
      await E.setSetting('labWeightMode', state.settings.labWeightMode);
      toast(state.settings.labWeightMode === 'hourly' ? 'Labs now count as 2 classes' : 'Labs now count as 1 session');
      renderBunk();
    };
    document.getElementById('bunkHistoryBtn').onclick = () => openHistoryModal('');
    const bunkUnmarkedBtn = document.getElementById('bunkUnmarkedBtn');
    if (bunkUnmarkedBtn) bunkUnmarkedBtn.onclick = () => openHistoryModal('');
    const bunkImportBtn = document.getElementById('bunkImportBtn');
    if (bunkImportBtn) bunkImportBtn.onclick = openImportHubModal;
    const bunkAddSlotBtn = document.getElementById('bunkAddSlotBtn');
    if (bunkAddSlotBtn) bunkAddSlotBtn.onclick = () => openSlotEditorModal(null);
    document.querySelectorAll('[data-bunk-sub]').forEach((row) => {
      row.onclick = () => openHistoryModal(row.dataset.bunkSub);
    });
    document.getElementById('simLeaveBtn').onclick = openLeaveSimModal;
    const smartDateInp = document.getElementById('smartBunkDateInp');
    if (smartDateInp) smartDateInp.onchange = () => { state.smartBunkDate = smartDateInp.value || state.todayISO; renderBunk(); };
    const pwkDateInp = document.getElementById('pwkDateInp');
    if (pwkDateInp) pwkDateInp.onchange = () => { state.planWeekAnchor = pwkDateInp.value || state.todayISO; renderBunk(); };
    const pwkResetBtn = document.getElementById('pwkResetBtn');
    if (pwkResetBtn) pwkResetBtn.onclick = () => { state.plannedWeekBunks = []; renderBunk(); };
    document.querySelectorAll('[data-pwk-key]').forEach((btn) => {
      btn.onclick = () => {
        const k = btn.getAttribute('data-pwk-key');
        const cur = new Set(state.plannedWeekBunks || []);
        if (cur.has(k)) cur.delete(k); else cur.add(k);
        state.plannedWeekBunks = Array.from(cur);
        renderBunk();
      };
    });
    const bunkPoliciesBtn = document.getElementById('bunkPoliciesBtn');
    if (bunkPoliciesBtn) bunkPoliciesBtn.onclick = openPoliciesModal;
    // Wire What-If Single-Lecture Simulator
    (function wireWhatIf() {
      const sel = document.getElementById('whatIfSubSel');
      const addABtn = document.getElementById('whatIfAddABtn');
      const addBBtn = document.getElementById('whatIfAddBBtn');
      const resetBtn = document.getElementById('whatIfResetBtn');
      const resEl = document.getElementById('whatIfResult');
      const aCnt = document.getElementById('whatIfACnt');
      const bCnt = document.getElementById('whatIfBCnt');
      if (!sel || !addABtn || !addBBtn || !resEl) return;
      let exA = 0, exB = 0;
      const update = () => {
        if (aCnt) aCnt.textContent = String(exA);
        if (bCnt) bCnt.textContent = String(exB);
        const val = sel.value;
        const base = val === '__ALL__' ? summary.overall : summary.subjects.find((x) => x.subjectId === val);
        if (!base) return;
        const t = base.effectiveTarget || target;
        const sim = E.simulateSingleLectures(base.A, base.C, base.R, t, exA, exB);
        const pctText = sim.C > 0 ? `${sim.pct.toFixed(1)}%` : '—';
        resEl.innerHTML = `Projected: <strong>${pctText}</strong> (${sim.A}/${sim.C}) • Safe Now: <strong>${sim.safeBunks}</strong> • Sem Left: <strong>${sim.semSafeBunks}</strong>${sim.needToRecover > 0 ? ` • Recover: <strong>${sim.needToRecover}</strong>` : ''}`;
      };
      sel.onchange = () => { exA = 0; exB = 0; update(); };
      addABtn.onclick = () => { exA++; update(); };
      addBBtn.onclick = () => { exB++; update(); };
      if (resetBtn) resetBtn.onclick = () => { exA = 0; exB = 0; update(); };
      update();
    })();
    document.getElementById('bunkExamUploadBtn').onclick = openExamUploadModal;
    document.getElementById('bunkExamCard').onclick = openExamUploadModal;
  }

  /* =====================================================================
   * SCREEN 4: SYLLABUS (Units | Files | Notes)
   * ===================================================================== */
  function renderSyllabus() {
    const routineIds = new Set((state.routine || []).map((r) => r.subjectId));
    const visibleAcademics = (state.academics || []).filter((a) => !isBreakSub(a) && (!(state.routine || []).length || routineIds.has(a.subjectId)));
    const orphanCount = (state.academics || []).length - visibleAcademics.length;
    const ac = visibleAcademics.find((a) => a.subjectId === state.syllabusSubId) || visibleAcademics[0];
    const subFiles = state.files.filter((f) => f.subjectId === (ac && ac.subjectId));
    const pdfs = subFiles.filter((f) => f.kind === 'pdf');
    const photos = subFiles.filter((f) => f.kind === 'photo');

    let contentHtml = '';
    if (!ac) {
      contentHtml = `<div class="sketch-card" style="display:flex;flex-direction:column;gap:8px"><div style="font-weight:800">No subjects yet</div><div class="sub-caption">Add or import classes in Routine to see your syllabus here.</div><div class="form-row"><button class="sketch-btn sketch-btn-dark" id="sylImportBtn" type="button">Import Timetable</button><button class="sketch-btn" id="sylAddSlotBtn" type="button">+ Add Class</button></div></div>`;
    } else if (state.syllabusMode === 'units') {
      const units = Array.isArray(ac.units) ? ac.units : [];
      const totalUnits = units.length || 0;
      const doneUnits = units.filter((u) => {
        const topics = Array.isArray(u.topics) ? u.topics : [];
        return topics.length > 0 && topics.every((t) => t.collegeDone || t.selfDone);
      }).length;
      const allTopics = units.flatMap((u) => (Array.isArray(u.topics) ? u.topics : []));
      const colDone = allTopics.filter((t) => t.collegeDone).length;
      const selfDone = allTopics.filter((t) => t.selfDone).length;
      const colPct = allTopics.length ? Math.round((colDone / allTopics.length) * 100) : 0;
      const selfPct = allTopics.length ? Math.round((selfDone / allTopics.length) * 100) : 0;
      const pct = totalUnits > 0 ? Math.round((doneUnits / totalUnits) * 100) : 0;
      const hasSylText = Boolean(ac.syllabusText && ac.syllabusText.trim());
      contentHtml = `
        ${hasSylText ? `
        <div class="sketch-card sketch-card-tight">
          <div style="font-weight:700;font-size:13px;margin-bottom:4px">Saved Syllabus Notes</div>
          <div style="font-size:12.5px;line-height:1.45;white-space:pre-wrap">${esc(ac.syllabusText)}</div>
        </div>
        ` : ''}
        <div class="sketch-card dog-ear">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
            <div style="font-family:var(--font-sketch);font-size:23px;font-weight:700;font-style:italic">${esc(ac.subjectId)} – Unit Progress</div>
            <button class="sketch-btn sketch-btn-sm" id="sylAddUnitBtn" type="button">+ Add Unit</button>
          </div>
          <div class="sub-caption" style="margin:2px 0 8px">${doneUnits} / ${totalUnits || 0} units (${pct}%) • College ${colPct}% • Self-Study ${selfPct}%</div>
          <div class="hatch-bar" style="margin-bottom:10px"><div class="hatch-fill" style="width:${pct}%"></div></div>
          ${units.length === 0 ? `<div class="sub-caption">No units added yet. Use Profile → Update Syllabus to paste topics or upload a PDF.</div>` : units.map((u, idx) => {
            const uNum = u.num || u.unit || (idx + 1);
            const topics = Array.isArray(u.topics) ? u.topics : [];
            const uDone = topics.length > 0 && topics.every((t) => t.collegeDone || t.selfDone);
            return `
              <div class="check-row" data-unit-num="${uNum}">
                <div style="display:flex;align-items:center;gap:9px;min-width:0">
                  <span class="sketch-chk ${uDone ? 'checked' : ''}">${uDone ? '✓' : ''}</span>
                  <span style="font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">Unit ${uNum}: ${esc(u.title || 'Unit ' + uNum)}</span>
                </div>
                <span class="muted">›</span>
              </div>
            `;
          }).join('')}
        </div>

        <div class="sketch-card sketch-card-tight link-card" id="openPdfCard">
          <div style="display:flex;align-items:center;gap:10px">
            ${SVG.pdf}
            <div>
              <div style="font-weight:700;font-size:15px">Official Syllabus (PDF)</div>
              <div class="sub-caption" style="font-size:11px">${pdfs.length ? esc(pdfs[0].name) : 'Tap to upload PDF offline'}</div>
            </div>
          </div>
          <span>›</span>
        </div>

        <div class="sketch-card sketch-card-tight link-card" id="openNotesCard">
          <div style="display:flex;align-items:center;gap:10px">
            ${SVG.img}
            <div>
              <div style="font-weight:700;font-size:15px">Additional Notes (Images)</div>
              <div class="sub-caption" style="font-size:11px">${photos.length} image${photos.length === 1 ? '' : 's'} saved offline</div>
            </div>
          </div>
          <span>›</span>
        </div>
      `;
    } else if (state.syllabusMode === 'files') {
      contentHtml = `
        <div class="sketch-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <strong>Official PDFs (${pdfs.length})</strong>
            <button class="sketch-btn sketch-btn-sm" id="uploadPdfBtn" type="button">+ Upload PDF</button>
          </div>
          ${pdfs.length === 0 ? `<div class="sub-caption">No PDF stored yet for ${esc(ac.subjectId)}.</div>` : pdfs.map((f) => `
            <div class="check-row">
              <span style="font-size:14px">${esc(f.name)}</span>
              <span style="display:flex;gap:4px">
                <button class="sketch-btn sketch-btn-sm" data-open-file="${esc(f.fileId)}" type="button">Open</button>
                <button class="sketch-btn sketch-btn-sm" data-del-file="${esc(f.fileId)}" type="button" aria-label="Delete ${esc(f.name)}" style="border-color:#b91c1c;color:#b91c1c">Delete</button>
              </span>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      contentHtml = `
        <div class="sketch-card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <strong>Notes Photos (${photos.length})</strong>
            <button class="sketch-btn sketch-btn-sm" id="uploadPhotoBtn" type="button">+ Add Photo</button>
          </div>
          ${photos.length === 0 ? `<div class="sub-caption">No handwritten/board note images stored yet.</div>` : `
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              ${photos.map((p) => {
                const url = URL.createObjectURL(p.blob);
                return `<div style="display:flex;flex-direction:column;gap:4px">
                  <img src="${url}" alt="${esc(p.name)}" data-preview-file="${esc(p.fileId)}" role="button" aria-label="Preview ${esc(p.name)}" style="width:100%;height:110px;object-fit:cover;border:1.5px solid var(--ink);border-radius:10px;cursor:pointer" />
                  <button class="sketch-btn sketch-btn-sm" data-del-file="${esc(p.fileId)}" type="button" style="border-color:#b91c1c;color:#b91c1c">Delete Photo</button>
                </div>`;
              }).join('')}
            </div>
          `}
        </div>
      `;
    }

    mainView.innerHTML = `
      <div class="screen-title-wrap">
        <h1 class="screen-title"><span class="screen-title-underline">Syllabus</span> ${SVG.sparks}</h1>
        <button class="icon-circle-btn" id="sylUploadQuick" type="button" title="Upload PDF" aria-label="Upload PDF">${SVG.upload}</button>
      </div>

      <div class="seg-control">
        <button class="seg-btn ${state.syllabusMode === 'units' ? 'active' : ''}" data-smode="units" type="button">Units</button>
        <button class="seg-btn ${state.syllabusMode === 'files' ? 'active' : ''}" data-smode="files" type="button">Files</button>
        <button class="seg-btn ${state.syllabusMode === 'notes' ? 'active' : ''}" data-smode="notes" type="button">Notes</button>
      </div>

      ${(() => {
        const pd = inferProfileDeptYearDiv(state.settings);
        return `
      <div class="sketch-card sketch-card-tight" style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <div style="min-width:0">
          <div style="font-weight:800;font-size:13px">Mixed Syllabus PDF Auto-Filter</div>
          <div class="sub-caption" style="font-size:11px">Filter: ${esc(pd.year)} ${esc(pd.department)} • Div ${esc(pd.division)}</div>
        </div>
        <button class="sketch-btn sketch-btn-sm sketch-btn-dark" id="sylMixedPdfBtn" type="button" style="white-space:nowrap">${SVG.upload} Scan PDF</button>
        <input id="hiddenMixedSylInput" type="file" accept="application/pdf,.pdf,.txt" style="display:none" />
      </div>`;
      })()}

      <input class="input" id="sylSubFilter" placeholder="Search subjects…" value="${esc(state.syllabusFilter)}" aria-label="Subject search" />
      <div class="chip-row chip-row-wrap">
        ${visibleAcademics.filter((a) => !state.syllabusFilter || a.subjectId.toLowerCase().includes(state.syllabusFilter.toLowerCase())).map((a) => `<button class="sketch-chip ${a.subjectId === (ac && ac.subjectId) ? 'active' : ''}" data-ssub="${esc(a.subjectId)}" type="button" aria-pressed="${a.subjectId === (ac && ac.subjectId)}">${esc(a.shortCode || a.subjectId)}</button>`).join('') || '<span class="sub-caption">No matching subjects.</span>'}
      </div>

      ${contentHtml}
    `;

    document.querySelectorAll('[data-smode]').forEach((b) => {
      b.onclick = () => { state.syllabusMode = b.dataset.smode; renderSyllabus(); };
    });
    document.querySelectorAll('[data-ssub]').forEach((b) => {
      b.onclick = () => { state.syllabusSubId = b.dataset.ssub; renderSyllabus(); };
    });
    document.querySelectorAll('[data-unit-num]').forEach((row) => {
      row.onclick = () => ac && openUnitChecklistModal(ac, Number(row.dataset.unitNum));
    });

    const triggerPdf = () => {
      if (!ac) return;
      activeFileUploadSubId = ac.subjectId;
      activeFileUploadKind = 'pdf';
      hiddenPdfInput.click();
    };
    const triggerPhoto = () => {
      if (!ac) return;
      activeFileUploadSubId = ac.subjectId;
      activeFileUploadKind = 'photo';
      hiddenPhotoInput.click();
    };

    document.getElementById('sylUploadQuick').onclick = triggerPdf;
    const pdfCard = document.getElementById('openPdfCard');
    if (pdfCard) pdfCard.onclick = () => { if (pdfs.length) openStoredFile(pdfs[0]); else triggerPdf(); };
    const notesCard = document.getElementById('openNotesCard');
    if (notesCard) notesCard.onclick = () => { state.syllabusMode = 'notes'; renderSyllabus(); };
    const upPdfBtn = document.getElementById('uploadPdfBtn');
    if (upPdfBtn) upPdfBtn.onclick = triggerPdf;
    const upPhotoBtn = document.getElementById('uploadPhotoBtn');
    if (upPhotoBtn) upPhotoBtn.onclick = triggerPhoto;

    document.querySelectorAll('[data-open-file]').forEach((btn) => {
      btn.onclick = () => {
        const f = state.files.find((x) => x.fileId === btn.dataset.openFile);
        if (f) openStoredFile(f);
      };
    });
    const sylFilter = document.getElementById('sylSubFilter');
    if (sylFilter) sylFilter.oninput = () => {
      state.syllabusFilter = sylFilter.value;
      const pos = sylFilter.selectionStart;
      renderSyllabus();
      const again = document.getElementById('sylSubFilter');
      if (again) { again.focus(); try { again.setSelectionRange(pos, pos); } catch (_) {} }
    };
    const sylImportBtn = document.getElementById('sylImportBtn');
    if (sylImportBtn) sylImportBtn.onclick = openImportHubModal;
    const sylAddSlotBtn = document.getElementById('sylAddSlotBtn');
    if (sylAddSlotBtn) sylAddSlotBtn.onclick = () => openSlotEditorModal(null);
    document.querySelectorAll('[data-del-file]').forEach((btn) => {
      btn.onclick = async () => {
        const f = state.files.find((x) => x.fileId === btn.dataset.delFile);
        if (!f) return;
        if (!confirm(`"${f.name}" delete kar dein? Ye offline file hat jayegi.`)) return;
        await E.deleteItem('files', f.fileId);
        state.files = state.files.filter((x) => x.fileId !== f.fileId);
        toast('File deleted ✓'); renderSyllabus();
      };
    });
    document.querySelectorAll('[data-preview-file]').forEach((img) => {
      img.onclick = () => {
        const f = state.files.find((x) => x.fileId === img.dataset.previewFile);
        if (!f) return;
        const url = URL.createObjectURL(f.blob);
        openModal(`
          <div class="modal-header"><h3 class="modal-title" id="modalTitle">${esc(f.name)}</h3>
            <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button></div>
          <img src="${url}" alt="${esc(f.name)}" style="width:100%;max-height:65vh;object-fit:contain;border:1.5px solid var(--ink);border-radius:10px" />
          <button class="sketch-btn btn-block" id="prevDelBtn" type="button" style="border-color:#b91c1c;color:#b91c1c">Delete Photo</button>
        `);
        document.getElementById('mClose').onclick = () => { URL.revokeObjectURL(url); closeModal(); };
        document.getElementById('prevDelBtn').onclick = async () => {
          if (!confirm(`"${f.name}" delete kar dein?`)) return;
          await E.deleteItem('files', f.fileId);
          state.files = state.files.filter((x) => x.fileId !== f.fileId);
          URL.revokeObjectURL(url); closeModal(); toast('Photo deleted ✓'); renderSyllabus();
        };
      };
    });
    const sylMixedPdfBtn = document.getElementById('sylMixedPdfBtn');
    const hiddenMixedSylInput = document.getElementById('hiddenMixedSylInput');
    if (sylMixedPdfBtn && hiddenMixedSylInput) {
      sylMixedPdfBtn.onclick = () => { hiddenMixedSylInput.value = ''; hiddenMixedSylInput.click(); };
      hiddenMixedSylInput.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const isTxt = /\.txt$/i.test(file.name || '') || file.type === 'text/plain';
        if (!isTxt && !(await validatePdfFile(file))) return;
        toast('Scanning Mixed Syllabus for your Dept/Year/Div…');
        try {
          let rawText = '';
          if (isTxt) {
            rawText = await file.text();
          } else {
            const routineIds = (state.routine || []).map((r) => r.subjectId).filter(Boolean);
            const res = await S.scanMixedSyllabusPDF(file, state.settings, routineIds);
            rawText = res.rawText || '';
          }
          if (!rawText.trim()) { toast('No text extracted (may be a scanned image PDF)'); return; }
          state.settings.mixedSyllabusRaw = rawText;
          await E.setSetting('mixedSyllabusRaw', rawText);
          const out = await applyMixedSyllabusText(rawText, state.settings);
          const pd = inferProfileDeptYearDiv(state.settings);
          if (out.matched > 0) {
            toast(`${out.matched} subject(s) auto-added for ${pd.year} ${pd.department} Div ${pd.division} ✓`);
            renderSyllabus();
          } else {
            toast(`No sections matched ${pd.year} ${pd.department} Div ${pd.division}. Check Dept/Year in Profile.`);
          }
        } catch (err) {
          toast('Mixed syllabus scan error. Check the PDF file.');
        }
      };
    }
    const sylAddUnitBtn = document.getElementById('sylAddUnitBtn');
    if (sylAddUnitBtn && ac) {
      sylAddUnitBtn.onclick = async () => {
        const nextNum = (Array.isArray(ac.units) ? ac.units.length : 0) + 1;
        const title = prompt(`Title for Unit ${nextNum}:`, `Unit ${nextNum}`);
        if (!title || !title.trim()) return;
        const unitsArr = Array.isArray(ac.units) ? [...ac.units] : [];
        unitsArr.push({ num: nextNum, title: title.trim(), topics: [] });
        const updated = { ...ac, units: unitsArr };
        await E.putItem('academics', updated);
        state.academics = state.academics.map((x) => x.subjectId === ac.subjectId ? updated : x);
        toast(`Unit ${nextNum} added ✓`);
        renderSyllabus();
      };
    }
  }

  function openStoredFile(rec) {
    const isPdf = rec.kind === 'pdf' || /\.pdf$/i.test(rec.name || '');
    const url = URL.createObjectURL(isPdf ? pdfBlobOf(rec) : rec.blob);
    window.open(url, '_blank');
  }

  /* =====================================================================
   * SCREEN 5: EXAMS (Unit Test / Mid Term / End Term + Prep + Practicals)
   * ===================================================================== */
  function autoSyncExamBlocks() {
    const exams = state.settings.exams || [];
    const blocks = Array.isArray(state.settings.examSchedules) ? state.settings.examSchedules : [];
    let changed = false;
    for (const ex of exams) {
      if (!ex || !ex.date || !/^\d{4}-\d{2}-\d{2}$/.test(ex.date)) continue;
      if (ex.date < state.todayISO) continue;
      const exType = ex.type || 'UT';
      const exists = blocks.some((b) => b && (b.type === exType || b.name === ex.name) && Array.isArray(b.dates) && b.dates.includes(ex.date));
      if (!exists) {
        blocks.push({ id: `exsync_${exType}_${ex.date}`, type: exType, name: ex.name || exType, dates: [ex.date], autoSynced: true });
        changed = true;
      }
    }
    if (changed) {
      state.settings.examSchedules = blocks;
      E.setSetting('examSchedules', blocks).catch(() => {});
    }
  }

  function renderExams() {
    autoSyncExamBlocks();
    const exams = state.settings.exams || [];
    if (!state.examTabTouched) {
      const upcoming = exams.filter((e) => e.date && isValidISODateStr(e.date) && e.date >= state.todayISO)
        .sort((a, b) => a.date.localeCompare(b.date));
      if (upcoming.length) state.examTab = upcoming[0].id;
    }
    const curExam = exams.find((e) => e.id === state.examTab) || exams[0];
    const prepMap = state.settings.examPrep || {};
    const doneSet = new Set(prepMap[curExam ? curExam.id : 'ex_ut'] || []);

    const tasks = curExam ? [
      ...(Array.isArray(curExam.units) ? curExam.units : [1, 2, 3, 4, 5]).map((u) => ({ id: `u${u}`, label: `Revise Unit ${u}` })),
      { id: 'pyq', label: 'Solve PYQs' },
      { id: 'assign', label: 'Complete Assignment' }
    ] : [];

    const prepPct = tasks.length ? Math.round((tasks.filter((t) => doneSet.has(t.id)).length / tasks.length) * 100) : 0;
    const daysLeft = curExam ? getDaysUntil(curExam.date) : 0;
    const practicals = state.settings.practicals || [];
    const assignments = state.settings.assignments || [];
    const pendingAs = assignments.filter((a) => !a.done).length;

    mainView.innerHTML = `
      <div class="screen-title-wrap">
        <h1 class="screen-title"><span class="screen-title-underline">Exams</span> ${SVG.sparks}</h1>
        <div style="display:flex;gap:7px">
          <button class="icon-circle-btn" id="examsQrBtn" type="button" title="Exam Schedule QR" aria-label="Exam Schedule QR">${SVG.qr}</button>
          <button class="icon-circle-btn" id="editExamBtn" type="button" title="Edit Exam Dates" aria-label="Edit Exam Dates">${SVG.cal}</button>
          <button class="icon-circle-btn" id="addExamBtn" type="button" title="Add Exam" aria-label="Add Exam">${SVG.plus}</button>
        </div>
      </div>

      <div class="seg-control">
        ${exams.map((e) => `
          <button class="seg-btn ${e.id === (curExam && curExam.id) ? 'active' : ''}" data-exid="${esc(e.id)}" type="button">
            ${esc(e.name.replace(' Exam', '').replace(' (UT)', ''))}
            <small>${Array.isArray(e.units) && e.units.length ? `U${e.units[0]} – U${e.units[e.units.length - 1]}` : ''}</small>
          </button>
        `).join('')}
      </div>

      ${(() => {
        const conflicts = (typeof E.detectExamConflicts === 'function')
          ? E.detectExamConflicts(exams, state.settings.examSchedules || [])
          : [];
        if (!conflicts.length) return '';
        return `<div class="sketch-card sketch-card-tight" style="border-color:#b91c1c;color:#b91c1c">
          <div style="font-weight:800;font-size:13px">Exam Conflict Detected (${conflicts.length})</div>
          ${conflicts.map((c) => `<div style="font-size:12px;margin-top:3px">• ${esc(c.message)}</div>`).join('')}
        </div>`;
      })()}
      ${!curExam || !curExam.date || !isValidISODateStr(curExam.date) ? `
        <div class="sketch-card" style="display:flex;flex-direction:column;gap:8px">
          <div style="font-weight:800">No exam date set</div>
          <div class="sub-caption">Set a date to enable countdowns and exam-off exclusions.</div>
          <button class="sketch-btn sketch-btn-dark" id="examsEditDateCta" type="button">Edit Exam Date</button>
        </div>
      ` : ''}
      ${curExam ? `
        <div class="sketch-card dog-ear" id="nextExamCard" style="cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div style="display:flex;align-items:center;gap:10px">
            ${SVG.clipboard}
            <div>
              <div class="sub-caption" style="font-size:11px">Next Exam</div>
              <div style="font-family:var(--font-sketch);font-size:26px;font-weight:700;line-height:1">${esc(curExam.name)}</div>
              <div class="sub-caption" style="font-size:11px">${Array.isArray(curExam.units) && curExam.units.length ? `(Units ${curExam.units[0]} – ${curExam.units[curExam.units.length - 1]})` : ''}</div>
            </div>
          </div>
          <div style="text-align:right">
            <div class="num" style="font-weight:800;font-size:14px">${daysLeft >= 0 ? `In ${daysLeft} days` : 'Completed'}</div>
            <div class="sub-caption" style="font-size:11px">${formatShortDate(curExam.date)}</div>
          </div>
        </div>

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
            <span style="font-family:var(--font-sketch);font-size:22px;font-weight:700;font-style:italic">Preparation</span>
            <span class="num" style="font-weight:800">${prepPct}%</span>
          </div>
          <div class="hatch-bar"><div class="hatch-fill" style="width:${prepPct}%"></div></div>
        </div>

        <div class="sketch-card sketch-card-tight">
          ${tasks.map((t) => {
            const checked = doneSet.has(t.id);
            return `
              <div class="check-row" data-ex-task="${esc(t.id)}">
                <div style="display:flex;align-items:center;gap:9px">
                  <span class="sketch-chk ${checked ? 'checked' : ''}">${checked ? '✓' : ''}</span>
                  <span style="font-size:15px">${esc(t.label)}</span>
                </div>
                <span class="muted">›</span>
              </div>
            `;
          }).join('')}
        </div>
      ` : ''}

      <div class="sketch-card sketch-card-tight link-card" id="openPracticalsCard">
        <div style="display:flex;align-items:center;gap:10px">
          ${SVG.flask}
          <div>
            <div style="font-weight:700;font-size:15px">Practicals</div>
            <div class="sub-caption" style="font-size:11px">${practicals.length} items • Tap to update stage</div>
          </div>
        </div>
        <span>›</span>
      </div>

      <div class="sketch-card sketch-card-tight link-card" id="openAssignmentsCard">
        <div style="display:flex;align-items:center;gap:10px">
          ${SVG.clipboard}
          <div>
            <div style="font-weight:700;font-size:15px">Assignments</div>
            <div class="sub-caption" style="font-size:11px">${pendingAs} pending • Tap to manage</div>
          </div>
        </div>
        <span>›</span>
      </div>

      <div class="form-row">
        <button class="sketch-btn sketch-btn-dark" id="uploadExamTimetableBtn" type="button" style="font-size:13.5px">Exam SS</button>
        <button class="sketch-btn" id="uploadAcadCalBtn" type="button" style="font-size:13.5px">Academic Cal</button>
      </div>
      <div class="form-row">
        <button class="sketch-btn sketch-btn-sm" id="examsGpaBtn" type="button" style="font-size:12.5px">CGPA &amp; Internals</button>
        <button class="sketch-btn sketch-btn-sm" id="examsPyqBtn" type="button" style="font-size:12.5px">PYQ Vault</button>
        <button class="sketch-btn sketch-btn-sm" id="examsStudyBtn" type="button" style="font-size:12.5px">Study Plan</button>
      </div>

      ${(() => {
        const blocks = [...(state.settings.examSchedules || [])];
        if (!blocks.length) return '';
        const lastDate = (ex) => (ex.dates && ex.dates.length ? [...ex.dates].sort()[ex.dates.length - 1] : '');
        const upcomingBlocks = blocks.filter((ex) => lastDate(ex) >= state.todayISO).sort((a, b) => lastDate(a).localeCompare(lastDate(b)));
        const pastBlocks = blocks.filter((ex) => lastDate(ex) < state.todayISO).sort((a, b) => lastDate(b).localeCompare(lastDate(a)));
        const row = (ex) => `
            <div class="check-row">
              <div>
                <strong style="font-size:13.5px">${esc(ex.name)} (${esc(ex.type)})</strong>
                <div class="sub-caption" style="font-size:11px">${ex.type === 'END' && ex.dates.length >= 2 ? `${formatShortDate([...ex.dates].sort()[0])} – ${formatShortDate(lastDate(ex))} (full range off)` : `${(ex.dates || []).length} exam date(s) off`}</div>
              </div>
              <button class="sketch-btn sketch-btn-sm" data-del-exsched="${esc(ex.id)}" type="button" style="height:26px;font-size:11px">Remove</button>
            </div>`;
        return `
        <div class="sketch-card sketch-card-tight">
          <div class="sub-caption" style="margin-bottom:5px">Active Exam Blocks (Auto-Removed From Routine &amp; Bunk Calc)</div>
          ${upcomingBlocks.length ? upcomingBlocks.map(row).join('') : '<div class="sub-caption">No upcoming exam blocks.</div>'}
          ${pastBlocks.length ? `<details style="margin-top:6px"><summary class="sub-caption" style="cursor:pointer;font-weight:700">Past (archive) — ${pastBlocks.length}</summary>${pastBlocks.map(row).join('')}</details>` : ''}
        </div>`;
      })()}
    `;

    document.querySelectorAll('[data-exid]').forEach((b) => {
      b.onclick = () => { state.examTab = b.dataset.exid; state.examTabTouched = true; renderExams(); };
    });
    const examsEditDateCta = document.getElementById('examsEditDateCta');
    if (examsEditDateCta) examsEditDateCta.onclick = () => curExam && openEditExamModal(curExam);
    const addExamBtn = document.getElementById('addExamBtn');
    if (addExamBtn) addExamBtn.onclick = async () => {
      const name = (prompt('Exam name (e.g. Viva / Practical):') || '').trim();
      if (!name) return;
      const date = (prompt('Exam date (YYYY-MM-DD):', state.todayISO) || '').trim();
      if (!isValidISODateStr(date)) { toast('Use YYYY-MM-DD date format'); return; }
      const list = [...(state.settings.exams || []), { id: `ex_${Date.now()}`, name, date, units: [1, 2, 3, 4, 5], preset: 'CUSTOM' }];
      state.settings.exams = list;
      await E.setSetting('exams', list);
      state.examTab = list[list.length - 1].id; state.examTabTouched = true;
      toast('Exam added ✓'); renderExams();
    };
    document.querySelectorAll('[data-ex-task]').forEach((row) => {
      row.onclick = async () => {
        if (!curExam) return;
        const tid = row.dataset.exTask;
        const arr = new Set((state.settings.examPrep && state.settings.examPrep[curExam.id]) || []);
        if (arr.has(tid)) arr.delete(tid); else arr.add(tid);
        state.settings.examPrep = Object.assign({}, state.settings.examPrep, { [curExam.id]: [...arr] });
        await E.setSetting('examPrep', state.settings.examPrep);
        renderExams();
      };
    });

    const examsQrBtn = document.getElementById('examsQrBtn');
    if (examsQrBtn) examsQrBtn.onclick = () => openQrHubModal('exams');
    const editBtn = document.getElementById('editExamBtn');
    const examCard = document.getElementById('nextExamCard');
    if (editBtn && curExam) editBtn.onclick = () => openEditExamModal(curExam);
    if (examCard && curExam) examCard.onclick = () => openEditExamModal(curExam);
    document.getElementById('openPracticalsCard').onclick = openPracticalsModal;
    document.getElementById('openAssignmentsCard').onclick = openAssignmentsModal;
    document.getElementById('uploadExamTimetableBtn').onclick = openExamUploadModal;
    const examsGpaBtn = document.getElementById('examsGpaBtn');
    if (examsGpaBtn) examsGpaBtn.onclick = openGpaInternalsModal;
    const examsPyqBtn = document.getElementById('examsPyqBtn');
    if (examsPyqBtn) examsPyqBtn.onclick = openPyqModal;
    const examsStudyBtn = document.getElementById('examsStudyBtn');
    if (examsStudyBtn) examsStudyBtn.onclick = openStudyPlanModal;
    document.getElementById('uploadAcadCalBtn').onclick = () => {
      state.tab = 'routine';
      state.routineMode = 'calendar';
      state.calSubMode = 'academic';
      render();
    };
    document.querySelectorAll('[data-del-exsched]').forEach((btn) => {
      btn.onclick = async () => {
        const blk = (state.settings.examSchedules || []).find((x) => x.id === btn.dataset.delExsched);
        if (!confirm(`Remove exam block "${blk ? blk.name : ''}"? Regular classes on those dates will resume.`)) return;
        const list = (state.settings.examSchedules || []).filter((x) => x.id !== btn.dataset.delExsched);
        state.settings.examSchedules = list;
        await E.setSetting('examSchedules', list);
        toast('Exam block removed ✓');
        renderExams();
      };
    });
  }

  /* =====================================================================
   * MODALS
   * ===================================================================== */
  function openModal(html) {
    const wasOpen = modalBackdrop.classList.contains('open');
    modalSheet.innerHTML = html;
    const titleEl = modalSheet.querySelector ? modalSheet.querySelector('.modal-title') : null;
    if (titleEl && !titleEl.id) titleEl.id = 'modalTitle';
    modalBackdrop.classList.add('open');
    if (window.BnkMotion) window.BnkMotion.setStackReceded(true);
    if (!wasOpen) {
      try { history.pushState({ bnkModal: true }, '', location.href); modalHistoryPushed = true; } catch (_) {}
    }
  }

  function closeModal(fromPopState) {
    if (!modalBackdrop.classList.contains('open')) return;
    try { S.stopQrCamera(); } catch (_) {}
    modalBackdrop.classList.remove('open');
    if (window.BnkMotion) window.BnkMotion.setStackReceded(false);
    modalSheet.innerHTML = '';
    if (modalHistoryPushed && fromPopState !== true) {
      modalHistoryPushed = false;
      suppressPopClose = true;
      try { history.back(); } catch (_) { suppressPopClose = false; }
    } else {
      modalHistoryPushed = false;
    }
  }

  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) closeModal();
  });

  function openUnitChecklistModal(ac, unitNum) {
    if (!Array.isArray(ac.units)) ac.units = [];
    const unit = ac.units.find((u) => (u.num || u.unit) === unitNum);
    if (!unit) { toast('Unit not found'); return; }
    if (!Array.isArray(unit.topics)) unit.topics = [];
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Unit ${unit.num || unitNum}: ${esc(unit.title || '')}</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="sub-caption">College = taught in class • Self = self-revised.</div>
      <div>
        ${unit.topics.length === 0 ? '<div class="sub-caption">No topics yet — add one below.</div>' : unit.topics.map((t, idx) => `
          <div class="check-row">
            <div style="min-width:0"><span>${esc(t.name)}</span></div>
            <span style="display:flex;gap:4px;flex-shrink:0">
              <button class="sketch-btn sketch-btn-sm" data-topic-college="${idx}" type="button" aria-pressed="${!!t.collegeDone}" style="${t.collegeDone ? 'background:var(--ink);color:var(--paper)' : ''}">College ${t.collegeDone ? '✓' : ''}</button>
              <button class="sketch-btn sketch-btn-sm" data-topic-self="${idx}" type="button" aria-pressed="${!!t.selfDone}" style="${t.selfDone ? 'background:var(--ink);color:var(--paper)' : ''}">Self ${t.selfDone ? '✓' : ''}</button>
              <button class="sketch-btn sketch-btn-sm" data-topic-del="${idx}" type="button" aria-label="Delete topic" style="border-color:#b91c1c;color:#b91c1c">✕</button>
            </span>
          </div>
        `).join('')}
      </div>
      <button class="sketch-btn btn-block" id="mAddTopicBtn" type="button">+ Add Topic</button>
      <button class="sketch-btn sketch-btn-dark btn-block" id="mDoneBtn" type="button">Save &amp; Close</button>
    `);
    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('mDoneBtn').onclick = () => { closeModal(); renderSyllabus(); };
    const saveAndRedraw = async () => { await E.putItem('academics', ac); openUnitChecklistModal(ac, unitNum); };
    modalSheet.querySelectorAll('[data-topic-college]').forEach((btn) => {
      btn.onclick = async () => { const t = unit.topics[Number(btn.dataset.topicCollege)]; t.collegeDone = !t.collegeDone; await saveAndRedraw(); };
    });
    modalSheet.querySelectorAll('[data-topic-self]').forEach((btn) => {
      btn.onclick = async () => { const t = unit.topics[Number(btn.dataset.topicSelf)]; t.selfDone = !t.selfDone; await saveAndRedraw(); };
    });
    modalSheet.querySelectorAll('[data-topic-del]').forEach((btn) => {
      btn.onclick = async () => {
        const t = unit.topics[Number(btn.dataset.topicDel)];
        if (!confirm(`Topic "${t.name}" delete kar dein?`)) return;
        unit.topics.splice(Number(btn.dataset.topicDel), 1);
        await saveAndRedraw();
      };
    });
    document.getElementById('mAddTopicBtn').onclick = async () => {
      const name = (prompt('New topic name:') || '').trim();
      if (!name) return;
      unit.topics.push({ id: `${ac.subjectId}_u${unitNum}_t${Date.now()}`, name, collegeDone: false, selfDone: false });
      await saveAndRedraw();
    };
  }

  function openSlotEditorModal(slot, forceNew = false, opts = {}) {
    const isNew = !slot || forceNew;
    const s = slot || {
      slotId: `custom_${Date.now()}`,
      day: state.routineDay,
      start: '09:30',
      end: '10:30',
      subjectId: '',
      subjectName: '',
      room: '',
      faculty: '',
      type: 'theory'
    };

    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">${isNew ? 'Add Class Slot' : 'Edit Slot'}</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      ${!isNew && opts.gridDate ? `
        <div class="form-row">
          <button class="sketch-btn sketch-btn-sm" id="slMoveOneTime" type="button">⇄ Move / Reschedule (1-Time)</button>
          ${opts.rescheduleId ? `<button class="sketch-btn sketch-btn-sm" id="slUndoResched" type="button">↺ Undo Move</button>` : ''}
        </div>
      ` : ''}
      <div class="form-row">
        <div class="field"><label>Day</label>
          <select class="select" id="slDay">${E.DAYS.map((d) => `<option ${d === s.day ? 'selected' : ''}>${d}</option>`).join('')}</select>
        </div>
        <div class="field"><label>Type</label>
          <select class="select" id="slType">
            <option value="theory" ${s.type === 'theory' ? 'selected' : ''}>Theory (1h)</option>
            <option value="lab" ${s.type === 'lab' ? 'selected' : ''}>Lab (2h)</option>
            <option value="optional" ${s.type === 'optional' ? 'selected' : ''}>Optional (Hidden in Compare &amp; Bunk)</option>
            <option value="break" ${s.type === 'break' ? 'selected' : ''}>Break (excluded)</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="field"><label>Start</label><input class="input" id="slStart" type="time" value="${esc(s.start)}" /></div>
        <div class="field"><label>End</label><input class="input" id="slEnd" type="time" value="${esc(s.end)}" /></div>
      </div>
      <div class="form-row">
        <div class="field"><label>Subject Code</label><input class="input" id="slSub" placeholder="DBMS / OS / AI" value="${esc(s.subjectId)}" /></div>
        <div class="field"><label>Week Pattern</label>
          <select class="select" id="slParity">
            <option value="all" ${(!s.weekParity || s.weekParity === 'all') ? 'selected' : ''}>Every Week</option>
            <option value="A" ${s.weekParity === 'A' ? 'selected' : ''}>Week A (Odd)</option>
            <option value="B" ${s.weekParity === 'B' ? 'selected' : ''}>Week B (Even)</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="field"><label>Room / Lab</label><input class="input" id="slRoom" placeholder="ULC 7-13" value="${esc(s.room)}" /></div>
        <div class="field"><label>Faculty</label><input class="input" id="slFac" placeholder="Prof. RK" value="${esc(s.faculty)}" /></div>
      </div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="slSave" type="button">Save Class</button>
      ${!isNew ? `<button class="sketch-btn btn-block" id="slDel" type="button">Delete Slot</button>` : ''}
    `);

    document.getElementById('mClose').onclick = closeModal;
    const mvBtn = document.getElementById('slMoveOneTime');
    if (mvBtn) {
      mvBtn.onclick = () => {
        state.moveSource = { slotId: s.slotId, origDate: opts.gridDate };
        closeModal();
        renderRoutine();
        toast('Now tap any target slot in the Grid to drop ⇄');
      };
    }
    const undoBtn = document.getElementById('slUndoResched');
    if (undoBtn) {
      undoBtn.onclick = () => {
        closeModal();
        undoOneTimeReschedule(opts.rescheduleId);
      };
    }
    document.getElementById('slSave').onclick = async () => {
      const rawCode = document.getElementById('slSub').value.trim();
      if (!rawCode) { toast('Enter subject code'); document.getElementById('slSub').focus(); return; }
      const code = canonId(rawCode);
      let type = document.getElementById('slType').value;
      if (isBreakSub(rawCode) && type !== 'break' && type !== 'optional') {
        if (!confirm(`"${rawCode}" looks like a break. Save as Break so it is excluded from attendance?`)) {
          // user chose to keep chosen type
        } else type = 'break';
      }
      const updated = {
        slotId: s.slotId,
        day: document.getElementById('slDay').value,
        type,
        start: document.getElementById('slStart').value,
        end: document.getElementById('slEnd').value,
        subjectId: code,
        subjectName: (s.subjectId === code && s.subjectName) ? s.subjectName : code,
        room: document.getElementById('slRoom').value.trim(),
        faculty: document.getElementById('slFac').value.trim(),
        weekParity: (document.getElementById('slParity') && document.getElementById('slParity').value) || 'all'
      };
      if (s._origType) updated._origType = s._origType;
      else if (type === 'optional' && s.type && s.type !== 'optional') updated._origType = s.type;
      const slotErr = validateSlotLocal(updated);
      if (slotErr) { toast(slotErr); return; }
      await E.putItem('routine', updated);
      const idx = state.routine.findIndex((x) => x.slotId === updated.slotId);
      if (idx >= 0) state.routine[idx] = updated; else state.routine.push(updated);
      await syncAcademicsFromRoutine();
      closeModal();
      renderRoutine();
      toast('Class saved ✓');
    };
    const delBtn = document.getElementById('slDel');
    if (delBtn) {
      delBtn.onclick = async () => {
        if (!confirm(`Ye slot delete kar dein? (${s.day} ${s.start} ${s.subjectId})`)) return;
        await E.deleteItem('routine', s.slotId);
        state.routine = state.routine.filter((x) => x.slotId !== s.slotId);
        closeModal();
        renderRoutine();
        toast('Slot deleted');
      };
    }
  }

  function openOcrEditorModal(slots, isOnboarding = false, meta = {}) {
    let working = (slots && slots.length ? slots : [
      { slotId: `o_${Date.now()}_0`, day: 'Mon', start: '09:30', end: '10:30', subjectId: '', subjectName: '', room: '', faculty: '', type: 'theory' }
    ]).map((x) => Object.assign({}, x));

    const photoRec = state.files.find((f) => f.fileId === 'timetable_photo');
    let previewUrl = state.onboardingDraft.photoPreviewUrl || null;
    let revokeUrl = false;
    if (!previewUrl && photoRec && photoRec.blob) {
      previewUrl = URL.createObjectURL(photoRec.blob);
      revokeUrl = true;
    }

    const detectedCount = (slots && slots.length) || 0;
    const methodLabel = meta && meta.method === 'grid'
      ? `2D Grid OCR • ${detectedCount} slots`
      : meta && meta.method === 'fallback'
        ? `Text Fallback • ${detectedCount} slots`
        : `${detectedCount} slots ready`;

    function draw() {
      openModal(`
        <div class="modal-header">
          <h3 class="modal-title" id="modalTitle">30-Sec Quick Edit</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <span class="sub-caption">Verify scanned classes or edit below:</span>
          <span class="safe-stamp" style="font-size:11px">${esc(methodLabel)}</span>
        </div>
        ${previewUrl ? `
          <details>
            <summary class="sub-caption" style="cursor:pointer;font-weight:700">View timetable photo</summary>
            <img src="${previewUrl}" alt="Timetable photo" class="upload-preview" style="margin-top:6px;max-height:170px;width:100%;object-fit:contain;border:1.5px solid var(--ink);border-radius:10px" />
          </details>
        ` : ''}
        ${meta && meta.rawText ? `
          <details>
            <summary class="sub-caption" style="cursor:pointer;font-weight:700">View raw OCR text</summary>
            <pre class="ocr-raw-box">${esc(meta.rawText)}</pre>
          </details>
        ` : ''}
        ${(() => {
          const seen = new Set(); let dup = 0;
          for (const r of working) { const k = `${r.day}|${r.start}|${canonId(r.subjectId || '')}`; if (seen.has(k)) dup++; seen.add(k); }
          const bad = working.filter((r) => validateSlotLocal(r)).length;
          return `${dup ? `<div class="bunk-alert-banner"><div class="sub-caption"><b>${dup} duplicate row(s)</b> found (same day/time/subject) — review and remove.</div></div>` : ''}
                  ${bad ? `<div class="bunk-alert-banner is-locked"><div class="sub-caption"><b>${bad} invalid row(s)</b> (empty subject or end ≤ start) — fix highlighted rows to save.</div></div>` : ''}`;
        })()}
        <div style="overflow-x:auto">
          <table class="ocr-table">
            <thead><tr><th>Day</th><th>Start</th><th>End</th><th>Sub</th><th>Room</th><th>Type</th><th></th></tr></thead>
            <tbody>
              ${working.map((r, i) => `
                <tr style="${validateSlotLocal(r) ? 'background:rgba(185,28,28,.12)' : ''}">
                  <td><select style="min-width:58px" data-i="${i}" data-k="day">${E.DAYS.map((d) => `<option ${d === r.day ? 'selected' : ''}>${d}</option>`).join('')}</select></td>
                  <td><input style="min-width:86px" data-i="${i}" data-k="start" type="time" value="${esc(r.start)}" /></td>
                  <td><input style="min-width:86px" data-i="${i}" data-k="end" type="time" value="${esc(r.end)}" /></td>
                  <td><input style="min-width:110px" data-i="${i}" data-k="subjectId" value="${esc(r.subjectId)}" /></td>
                  <td><input style="min-width:78px" data-i="${i}" data-k="room" value="${esc(r.room)}" /></td>
                  <td><select data-i="${i}" data-k="type">
                    <option value="theory" ${r.type === 'theory' ? 'selected' : ''}>T</option>
                    <option value="lab" ${r.type === 'lab' ? 'selected' : ''}>L</option>
                    <option value="optional" ${r.type === 'optional' ? 'selected' : ''}>O</option>
                    <option value="break" ${r.type === 'break' ? 'selected' : ''}>Break</option>
                  </select></td>
                  <td><button type="button" class="sketch-btn sketch-btn-sm" data-ocr-del="${i}" aria-label="Delete row ${i + 1}" style="border-color:#b91c1c;color:#b91c1c">✕</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        <div class="form-row">
          <button class="sketch-btn sketch-btn-sm" id="ocrAddRow" type="button">+ Add Row</button>
          <button class="sketch-btn sketch-btn-sm" id="ocrDelRow" type="button">− Remove Last</button>
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="ocrSaveAll" type="button">
          ${isOnboarding ? 'Finish & Start bnkbud →' : 'Replace Routine & Save'}
        </button>
      `);
      document.getElementById('mClose').onclick = () => {
        if (revokeUrl && previewUrl) URL.revokeObjectURL(previewUrl);
        closeModal();
      };
      modalSheet.querySelectorAll('[data-i]').forEach((el) => {
        el.onchange = () => {
          const idx = Number(el.dataset.i); const key = el.dataset.k;
          if (key === 'subjectId') {
            const oldId = working[idx].subjectId;
            const newId = el.value.trim();
            // Same subject ki saari rows rename karo
            for (const w of working) {
              if (w.subjectId === oldId) { w.subjectId = newId; w.subjectName = newId; }
            }
            if (oldId !== newId) toast(`Updated "${oldId}" → "${newId}" across all rows`);
          } else {
            working[idx][key] = el.value;
          }
          draw();
        };
      });
      modalSheet.querySelectorAll('[data-ocr-del]').forEach((btn) => {
        btn.onclick = () => {
          if (working.length <= 1) { toast('Keep at least 1 row'); return; }
          working.splice(Number(btn.dataset.ocrDel), 1);
          draw();
        };
      });
      document.getElementById('ocrAddRow').onclick = () => {
        working.push({ slotId: `o_${Date.now()}_${working.length}`, day: 'Mon', start: '11:30', end: '12:30', subjectId: 'SUB', subjectName: 'SUB', room: '', faculty: '', type: 'theory' });
        draw();
      };
      document.getElementById('ocrDelRow').onclick = () => {
        if (working.length > 1) { working.pop(); draw(); }
      };
      document.getElementById('ocrSaveAll').onclick = async () => {
        const errors = working.map((w, i) => (!(w.type === 'break' || isBreakSub(w)) && validateSlotLocal(w)) ? `Row ${i + 1}: ${validateSlotLocal(w)}` : '').filter(Boolean);
        if (errors.length) { toast('Could not save — ' + errors[0] + (errors.length > 1 ? ` (+${errors.length - 1} more)` : '')); draw(); return; }
        let cleaned = working.map((w) => Object.assign({}, w, {
          subjectId: canonId(w.subjectId),
          subjectName: canonId(w.subjectId)
        }));
        try {
          if (S && typeof S.canonicalizeSlots === 'function') cleaned = S.canonicalizeSlots(cleaned) || cleaned;
        } catch (_) {}
        const breakRows = cleaned.filter((w) => w.type === 'break' || isBreakSub(w));
        cleaned = cleaned.filter((w) => !(w.type === 'break' || isBreakSub(w)));
        if (!cleaned.length) { toast('No valid class rows left'); return; }
        if (!isOnboarding && (state.routine || []).length &&
            !confirm(`Replace current routine (${state.routine.length} classes) with ${cleaned.length} new classes?`)) return;
        if (breakRows.length) toast(`Removed ${breakRows.length} break row(s)`);
        if (revokeUrl && previewUrl) URL.revokeObjectURL(previewUrl);
        if (isOnboarding) {
          await finishOnboardingWithSlots(cleaned);
        } else {
          await E.clearStore('routine');
          for (const sl of cleaned) await E.putItem('routine', sl);
          state.routine = cleaned;
          await syncAcademicsFromRoutine();
          closeModal();
          renderRoutine();
          toast(`${cleaned.length} classes imported ✓`);
        }
      };
    }
    draw();
  }

  function openLeaveSimModal() {
    const start = E.formatDateISO(new Date());
    const endD = new Date(); endD.setDate(endD.getDate() + 2);
    const end = E.formatDateISO(endD);

    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Simulate Bunk / Leave</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="form-row">
        <div class="field"><label>From</label><input class="input" id="lvFrom" type="date" value="${start}" /></div>
        <div class="field"><label>To</label><input class="input" id="lvTo" type="date" value="${end}" /></div>
      </div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="lvRunBtn" type="button">Calculate Impact</button>
      <div id="lvResult"></div>
    `);

    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('lvRunBtn').onclick = () => {
      const f = document.getElementById('lvFrom').value;
      const t = document.getElementById('lvTo').value;
      if (!isValidISODateStr(f) || !isValidISODateStr(t)) { toast('Enter valid start and end dates'); return; }
      if (t < f) { toast('"To" date cannot be before "From" date'); return; }
      const res = E.simulateLeave(state.routine, state.attendance, state.settings, f, t);
      if (res && res.error) {
        document.getElementById('lvResult').innerHTML = `<div class="bunk-alert-banner is-locked" style="margin-top:6px"><div class="sub-caption"><b>Simulation failed:</b> ${esc(res.error)}</div></div>`;
        toast('Leave simulation failed: ' + res.error);
        return;
      }
      const simSummary = E.calcAttendanceSummary(state.routine, state.attendance, state.settings);
      const simHasData = simSummary.overall.hasData !== false && simSummary.overall.C > 0;
      const simSubHasData = {};
      for (const x of simSummary.subjects) simSubHasData[x.subjectId] = x.hasData !== false && x.C > 0;
      const breachList = (res.perSubject || []).filter((x) => x.breaches);
      document.getElementById('lvResult').innerHTML = `
        <div class="sketch-card sketch-card-tight" style="margin-top:6px">
          <div style="font-weight:700">${res.daysAffected} day(s) • ${res.totalMissed} sessions missed</div>
          <div class="num" style="font-size:20px;font-weight:900;margin:4px 0">
            ${simHasData ? res.beforeOverallPct.toFixed(1) + '%' : '—'} → ${res.afterOverallPct.toFixed(1)}%
          </div>
          <div class="sub-caption">${res.overallBreaches ? '! Below target! Plan recovery classes.' : '✓ Still inside safe zone.'}</div>
          ${(res.perSubject || []).length ? `<div style="margin-top:6px;display:flex;flex-direction:column;gap:3px">
            ${res.perSubject.map((x) => `<div class="sub-caption" style="${x.breaches ? 'font-weight:800' : ''}">${x.breaches ? '✕' : '✓'} ${esc(x.subjectId)}: ${simSubHasData[x.subjectId] ? Number(x.beforePct).toFixed(1) + '%' : '—'} → ${Number(x.afterPct).toFixed(1)}%${x.breaches ? ` — below target! Attend next ${x.needToRecover} classes` : ''}</div>`).join('')}
          </div>` : ''}
          ${breachList.length ? `<div class="sub-caption" style="margin-top:4px;font-weight:800">${breachList.length} subject(s) will drop below target.</div>` : ''}
        </div>
      `;
    };
  }

  function openImportHubModal() {
    const curMode = (state.settings && state.settings.scanMode) || 'smart';
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Smart Scan / Import Timetable</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;gap:8px;flex-wrap:wrap">
        <span class="sub-caption" style="font-weight:700">Scan Mode:</span>
        <span class="scan-ready-pill" id="impOfflineBadge">Checking local OCR…</span>
      </div>
      <div class="scan-mode-bar" id="impModeBar">
        <button class="scan-mode-pill ${curMode === 'quick' ? 'active' : ''}" data-mode="quick" type="button">Quick (1–2x)</button>
        <button class="scan-mode-pill ${curMode === 'smart' ? 'active' : ''}" data-mode="smart" type="button">Smart (Default)</button>
        <button class="scan-mode-pill ${curMode === 'extreme' ? 'active' : ''}" data-mode="extreme" type="button">Extreme (Deep)</button>
      </div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="impPhotoBtn" type="button">${SVG.camera} Smart Scan Timetable Photo / PDF</button>
      <button class="sketch-btn sketch-btn-sm btn-block" id="impCancelScanBtn" type="button" style="display:none">Cancel Active Scan</button>
      <button class="sketch-btn btn-block" id="impQrScanBtn" type="button">${SVG.qr} Scan Any bnkbud QR Code</button>
      <button class="sketch-btn btn-block" id="impQrShowBtn" type="button">${SVG.qr} Individual QR Codes (All)</button>
      <div class="divider-dash"></div>
      <button class="sketch-btn sketch-btn-sm btn-block" id="impManualBtn" type="button">+ Add Classes Manually</button>
    `);
    document.getElementById('mClose').onclick = closeModal;
    let selectedMode = curMode;
    document.querySelectorAll('#impModeBar .scan-mode-pill').forEach((btn) => {
      btn.onclick = async () => {
        selectedMode = btn.getAttribute('data-mode') || 'smart';
        document.querySelectorAll('#impModeBar .scan-mode-pill').forEach((b) => b.classList.toggle('active', b === btn));
        state.settings.scanMode = selectedMode;
        await E.setSetting('scanMode', selectedMode);
      };
    });
    if (typeof S.checkOfflineOcrReadiness === 'function') {
      S.checkOfflineOcrReadiness().then((rep) => {
        const el = document.getElementById('impOfflineBadge');
        if (!el) return;
        el.textContent = rep.ready ? 'Offline OCR: Ready (7/7 local)' : `Offline OCR: ${rep.missing.length} missing`;
      }).catch(() => {});
    }
    const cancelBtn = document.getElementById('impCancelScanBtn');
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        if (typeof S.cancelActiveScan === 'function') S.cancelActiveScan();
        cancelBtn.style.display = 'none';
        toast('Scan cancelled');
      };
    }
    document.getElementById('impPhotoBtn').onclick = () => {
      hiddenOcrInput.value = '';
      hiddenOcrInput.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        if (!validatePhotoFile(file)) return;
        if (cancelBtn) cancelBtn.style.display = 'block';
        toast(`Running Smart Scan (${selectedMode})…`);
        try {
          const compressed = await E.compressImageFile(file, 1600, 0.78);
          const photoRec = {
            fileId: 'timetable_photo',
            kind: 'timetable',
            name: file.name || 'timetable.jpg',
            blob: compressed,
            updatedAt: Date.now()
          };
          await E.putItem('files', photoRec);
          const fIdx = state.files.findIndex((x) => x.fileId === 'timetable_photo');
          if (fIdx >= 0) state.files[fIdx] = photoRec; else state.files.push(photoRec);
          const res = (typeof S.smartScanDocument === 'function')
            ? await S.smartScanDocument(file, {
                mode: selectedMode,
                docType: 'timetable',
                profile: state.settings,
                currentRoutine: state.routine,
                knownSubjects: Array.from(new Set(state.routine.map((x) => x.subjectId))),
                onProgress: (msg) => toast(msg, 4000)
              })
            : await S.scanTimetablePhoto(file, (msg) => toast(msg, 4000));
          if (cancelBtn) cancelBtn.style.display = 'none';
          if (res && res.cancelled) return;
          const slots = (res && (res.draftSlots || res.parsedSlots)) || [];
          openOcrEditorModal(slots, false, {
            rawText: (res && res.rawText) || '',
            method: (res && (res.mode || res.method)) || selectedMode,
            diff: res && res.diff,
            conflicts: res && res.conflicts,
            confidenceSummary: res && res.confidenceSummary
          });
        } catch (_) {
          if (cancelBtn) cancelBtn.style.display = 'none';
          openOcrEditorModal([], false);
        }
      };
      hiddenOcrInput.click();
    };
    document.getElementById('impQrScanBtn').onclick = () => openQrScannerModal(false);
    document.getElementById('impQrShowBtn').onclick = () => openQrHubModal('profile');
    const impManualBtn = document.getElementById('impManualBtn');
    if (impManualBtn) impManualBtn.onclick = () => openOcrEditorModal([], false);
  }

  function renderQrInto(el, payload, size = 140) {
    if (!el) return false;
    el.innerHTML = '';
    if (!payload) {
      el.innerHTML = '<div class="sub-caption" style="padding:10px">QR failed — use Share to Classmate link in Profile.</div>';
      return false;
    }
    try {
      if (window.BnkQR && typeof window.BnkQR.renderToCanvas === 'function') {
        const canvas = document.createElement('canvas');
        window.BnkQR.renderToCanvas(canvas, payload, {
          size: Math.max(size, 320),
          quietZone: 4,
          dark: '#000000',
          light: '#FFFFFF'
        });
        canvas.style.width = `${size}px`;
        canvas.style.height = `${size}px`;
        canvas.style.imageRendering = 'pixelated';
        el.appendChild(canvas);
        return true;
      }
      if (window.QRCode) {
        new window.QRCode(el, {
          text: payload,
          width: size,
          height: size,
          colorDark: '#1B1B1B',
          colorLight: '#FFFFFF',
          correctLevel: window.QRCode.CorrectLevel ? window.QRCode.CorrectLevel.L : undefined
        });
        return true;
      }
      el.innerHTML = '<div class="sub-caption" style="padding:10px">QR engine not loaded</div>';
      return false;
    } catch (err) {
      el.innerHTML = `<div class="sub-caption" style="padding:10px">QR failed: ${esc(err.message || 'too large')} — try Days/Subjects or Share link.</div>`;
      return false;
    }
  }

  function downloadQrCardPng(boxEl, title, subtitle) {
    const qrCanvas = boxEl && boxEl.querySelector('canvas');
    const qrImg = boxEl && boxEl.querySelector('img');
    const drawCard = (source) => {
      const W = 540;
      const H = 660;
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#F7F6F1';
      ctx.fillRect(0, 0, W, H);
      ctx.strokeStyle = '#1B1B1B';
      ctx.lineWidth = 6;
      ctx.strokeRect(18, 18, W - 36, H - 36);
      ctx.fillStyle = '#1B1B1B';
      ctx.textAlign = 'center';
      ctx.font = 'bold 34px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(String(title || 'bnkbud QR').slice(0, 28), W / 2, 74);
      ctx.fillStyle = '#4A4A48';
      ctx.font = '600 18px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(String(subtitle || '').slice(0, 44), W / 2, 108);
      // Crisp white QR frame
      const qrSize = 400;
      const qx = (W - qrSize) / 2;
      const qy = 136;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(qx - 14, qy - 14, qrSize + 28, qrSize + 28);
      ctx.strokeStyle = '#1B1B1B';
      ctx.lineWidth = 3;
      ctx.strokeRect(qx - 14, qy - 14, qrSize + 28, qrSize + 28);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(source, qx, qy, qrSize, qrSize);
      ctx.fillStyle = '#1B1B1B';
      ctx.font = 'italic bold 22px Georgia, serif';
      ctx.fillText('bnkbud • Scan Offline to Import', W / 2, 606);
      const safeName = String(title || 'qr').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
      const a = document.createElement('a');
      a.href = c.toDataURL('image/png');
      a.download = `bnkbud-qr-${safeName || 'card'}.png`;
      a.click();
      toast(`Saved ${title} QR PNG ✓`);
    };
    if (qrCanvas) { drawCard(qrCanvas); return; }
    if (qrImg && qrImg.complete && qrImg.naturalWidth > 0) { drawCard(qrImg); return; }
    toast('QR not ready yet — try again');
  }

  function openQrZoomModal(item, backTab) {
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">${esc(item.title)}</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="sub-caption" style="text-align:center">${esc(item.subtitle)}</div>
      <div class="qr-box" id="qrZoomBox"></div>
      <div class="form-row">
        <button class="sketch-btn sketch-btn-dark" id="qrZoomDlBtn" type="button">↓ Download PNG</button>
        <button class="sketch-btn" id="qrZoomBackBtn" type="button">← All QRs</button>
      </div>
    `);
    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('qrZoomBackBtn').onclick = () => openQrHubModal(backTab);
    const box = document.getElementById('qrZoomBox');
    renderQrInto(box, item.payload, 240);
    document.getElementById('qrZoomDlBtn').onclick = () => downloadQrCardPng(box, item.title, item.subtitle);
  }

  function openQrHubModal(initialTab = 'profile') {
    let activeTab = initialTab || 'profile';
    const profileLabel = getProfileLabel();
    const studentTitle = state.settings.studentName ? `${state.settings.studentName} (${profileLabel})` : profileLabel;

    function safeQrItem(item, encodeFn) {
      try {
        item.payload = encodeFn();
      } catch (err) {
        item.payload = null;
        item.error = err.message || 'QR encode fail';
      }
      return item;
    }
    function buildItemsForTab(tab) {
      if (tab === 'profile') {
        return [safeQrItem({
          id: 'qr_profile',
          full: true,
          title: studentTitle,
          subtitle: `Full Timetable • ${state.routine.length} weekly classes`
        }, () => E.encodeRoutineQR(studentTitle, state.routine))];
      }
      if (tab === 'days') {
        return E.DAYS
          .map((d) => {
            const slots = state.routine.filter((s) => s.day === d);
            if (!slots.length) return null;
            const subs = [...new Set(slots.map((s) => s.subjectId))].slice(0, 3).join(', ');
            return safeQrItem({
              id: `qr_day_${d}`,
              title: `${d} Routine`,
              subtitle: `${slots.length} classes • ${subs}`
            }, () => E.encodeDayQR(profileLabel, d, state.routine));
          })
          .filter(Boolean);
      }
      if (tab === 'subjects') {
        const map = new Map();
        for (const s of state.routine) {
          if (!map.has(s.subjectId)) map.set(s.subjectId, []);
          map.get(s.subjectId).push(s);
        }
        return Array.from(map.entries()).map(([subId, slots], idx) => {
          const daysList = [...new Set(slots.map((x) => x.day))].join(', ');
          return safeQrItem({
            id: `qr_sub_${idx}`,
            title: subId,
            subtitle: `${slots.length}/wk • ${daysList}`
          }, () => E.encodeSubjectQR(profileLabel, subId, state.routine));
        });
      }
      if (tab === 'exams') {
        const exBlocks = state.settings.examSchedules || [];
        const exList = state.settings.exams || [];
        const items = [safeQrItem({
          id: 'qr_exams_all',
          full: true,
          title: 'All Exams Schedule',
          subtitle: `${exList.length} exams • ${exBlocks.length} blocked schedule(s)`
        }, () => E.encodeExamsQR(profileLabel, exBlocks, exList))];
        exBlocks.forEach((b, idx) => {
          items.push(safeQrItem({
            id: `qr_exb_${idx}`,
            title: `${b.name} (${b.type})`,
            subtitle: `${(b.dates || []).length} date(s)`
          }, () => E.encodeExamsQR(profileLabel, [b], [])));
        });
        return items;
      }
      // academic
      const hols = state.settings.holidays || [];
      return [safeQrItem({
        id: 'qr_acad_cal',
        full: true,
        title: 'Academic Calendar',
        subtitle: `${formatShortDate(state.settings.semesterStart)} → ${formatShortDate(state.settings.semesterEnd)} • ${hols.length} holidays`
      }, () => E.encodeAcademicQR(profileLabel, state.settings))];
    }

    function draw() {
      let items = [];
      try {
        items = buildItemsForTab(activeTab);
      } catch (err) {
        toast('QR generation failed: ' + (err.message || err));
        items = [{ id: 'qr_err', full: true, title: 'QR Error', subtitle: String(err.message || err), payload: null, error: String(err.message || err) }];
      }
      const firstErr = items.find((it) => it.error);
      if (firstErr) toast('QR generation failed: ' + firstErr.error);
      const tabs = [
        { id: 'profile', label: 'My Profile' },
        { id: 'days', label: 'Days' },
        { id: 'subjects', label: 'Subjects' },
        { id: 'exams', label: 'Exams' },
        { id: 'academic', label: 'Academic' }
      ];
      openModal(`
        <div class="modal-header">
          <h3 class="modal-title" id="modalTitle">Individual QR Codes</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="qrHubScanBtn" type="button">
          ${SVG.qr} Scan Any bnkbud QR (Friend / Day / Subject / Exam)
        </button>
        <div class="chip-row">
          ${tabs.map((t) => `<button class="sketch-chip ${activeTab === t.id ? 'active' : ''}" data-qrtab="${t.id}" type="button">${t.label}</button>`).join('')}
        </div>
        ${items.length === 0 ? `<div class="sketch-card"><div class="sub-caption" style="text-align:center">No data in this category yet.</div></div>` : `
          <div class="qr-card-grid">
            ${items.map((it) => `
              <div class="qr-mini-card ${it.full ? 'is-full' : ''}">
                <div class="qr-card-title">${esc(it.title)}</div>
                <div class="qr-card-sub">${esc(it.subtitle)}</div>
                ${it.error ? `<div class="sub-caption" style="padding:8px;text-align:center">QR failed: ${esc(it.error)}<br/>Fallback: Profile → Share to Classmate.</div>` : `<div class="qr-mini-box" id="${esc(it.id)}" data-zoom-qr="${esc(it.id)}" title="Tap to enlarge"></div>`}
                <div style="display:flex;gap:5px;width:100%">
                  <button class="sketch-btn sketch-btn-sm" style="flex:1;font-size:11.5px;height:30px" data-zoom-qr="${esc(it.id)}" type="button">Zoom</button>
                  <button class="sketch-btn sketch-btn-sm sketch-btn-dark" style="flex:1;font-size:11.5px;height:30px" data-dl-qr="${esc(it.id)}" type="button">↓ PNG</button>
                </div>
              </div>
            `).join('')}
          </div>
        `}
        ${firstErr ? `<button class="sketch-btn sketch-btn-dark btn-block" id="qrHubShareFallbackBtn" type="button">Share Classmate Link (Fallback)</button>` : ''}
        <div class="sub-caption" style="text-align:center">Tap any QR to zoom for fast scanning or download as PNG card.</div>
      `);

      document.getElementById('mClose').onclick = closeModal;
      document.getElementById('qrHubScanBtn').onclick = () => openQrScannerModal(false);
      const qrFallbackBtn = document.getElementById('qrHubShareFallbackBtn');
      if (qrFallbackBtn) qrFallbackBtn.onclick = openShareClassmateModal;
      modalSheet.querySelectorAll('[data-qrtab]').forEach((b) => {
        b.onclick = () => { activeTab = b.dataset.qrtab; draw(); };
      });

      items.forEach((it) => {
        const box = document.getElementById(it.id);
        renderQrInto(box, it.payload, it.full ? 196 : 124);
      });

      modalSheet.querySelectorAll('[data-zoom-qr]').forEach((el) => {
        el.onclick = () => {
          const it = items.find((x) => x.id === el.dataset.zoomQr);
          if (it && it.error) { toast('QR generation failed: ' + it.error + ' — use Share link fallback'); return; }
          if (it) openQrZoomModal(it, activeTab);
        };
      });
      modalSheet.querySelectorAll('[data-dl-qr]').forEach((el) => {
        el.onclick = () => {
          const it = items.find((x) => x.id === el.dataset.dlQr);
          const box = document.getElementById(el.dataset.dlQr);
          if (it && box) downloadQrCardPng(box, it.title, it.subtitle);
        };
      });
    }
    draw();
  }

  function openShowQrModal() {
    openQrHubModal('profile');
  }

  function openQrScannerModal(isOnboarding = false, opts = {}) {
    const isCompareScan = Boolean(opts && opts.autoSaveAsFriend);
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">${isCompareScan ? 'Scan Friend QR' : 'Scan bnkbud QR'}</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <video class="qr-video" id="qrVideo" autoplay muted playsinline></video>
      <div class="sub-caption" id="qrStatus" style="text-align:center">${isCompareScan ? 'Scan a friend\'s bnkbud Profile QR to build a combined timetable.' : 'Point camera at any bnkbud QR (Routine, Day, Subject, Exam or Academic Cal)…'}</div>
      <input type="file" id="qrImgInput" accept="image/*" style="display:none" />
      <button class="sketch-btn btn-block" id="qrUploadImgBtn" type="button">${SVG.img} Upload QR Image / Screenshot</button>
    `);
    document.getElementById('mClose').onclick = closeModal;

    const handleDecodedText = async (text) => {
      try {
        const decoded = E.decodeAnyQR(text);
        S.stopQrCamera();
        if (decoded.kind === 'routine') {
          if (isOnboarding) {
            if (hasExistingData() && !confirm(`Load ${decoded.routine.length} classes from QR? Current timetable will be replaced.`)) return;
            await finishOnboardingWithSlots(decoded.routine);
            return;
          }
          if (isCompareScan) {
            await addCompareFriend(decoded.profileName, decoded.routine);
            state.tab = 'routine';
            state.routineMode = 'compare';
            closeModal();
            render();
            toast(`Combined timetable ready with ${decoded.profileName} ✓`);
            return;
          }
          openModal(`
            <div class="modal-header">
              <h3 class="modal-title" id="modalTitle">QR Scanned ✓</h3>
              <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
            </div>
            <div class="sketch-card sketch-card-tight">
              <strong style="font-size:16px">${esc(decoded.profileName)}</strong>
              <div class="sub-caption">${decoded.routine.length} weekly classes detected</div>
            </div>
            <button class="sketch-btn sketch-btn-dark btn-block" id="qrActFriend" type="button">Save as Friend (Compare Mode)</button>
            <button class="sketch-btn btn-block" id="qrActReplace" type="button">Replace My Full Routine</button>
          `);
          document.getElementById('mClose').onclick = closeModal;
          document.getElementById('qrActFriend').onclick = async () => {
            await addCompareFriend(decoded.profileName, decoded.routine);
            state.tab = 'routine';
            state.routineMode = 'compare';
            closeModal();
            render();
            toast(`Combined timetable ready with ${decoded.profileName} ✓`);
          };
          document.getElementById('qrActReplace').onclick = async () => {
            if (!confirm(`Replace your routine (${state.routine.length} classes) with ${decoded.profileName}'s ${decoded.routine.length} classes?`)) return;
            await E.clearStore('routine');
            for (const sl of decoded.routine) await E.putItem('routine', sl);
            state.routine = decoded.routine;
            await syncAcademicsFromRoutine();
            closeModal();
            renderRoutine();
            toast(`Imported ${decoded.profileName} ✓`);
          };
          return;
        }

        if (decoded.kind === 'day') {
          const oldDayCount = state.routine.filter((s) => s.day === decoded.day).length;
          if (!confirm(`Replace ${oldDayCount} class(es) on ${decoded.day} with ${decoded.routine.length} from QR?`)) { closeModal(); return; }
          const kept = state.routine.filter((s) => s.day !== decoded.day);
          const merged = [...kept, ...decoded.routine];
          await E.clearStore('routine');
          for (const sl of merged) await E.putItem('routine', sl);
          state.routine = merged;
          await syncAcademicsFromRoutine();
          closeModal();
          state.tab = 'routine';
          state.routineDay = decoded.day;
          render();
          toast(`Imported ${decoded.day} (${decoded.routine.length} classes) ✓`);
          return;
        }

        if (decoded.kind === 'sub') {
          const oldSubCount = state.routine.filter((s) => s.subjectId === decoded.subjectId).length;
          if (!confirm(`Replace ${oldSubCount} slot(s) for ${decoded.subjectId} with ${decoded.routine.length} from QR?`)) { closeModal(); return; }
          const kept = state.routine.filter((s) => s.subjectId !== decoded.subjectId);
          const merged = [...kept, ...decoded.routine];
          await E.clearStore('routine');
          for (const sl of merged) await E.putItem('routine', sl);
          state.routine = merged;
          await syncAcademicsFromRoutine();
          closeModal();
          render();
          toast(`Imported ${decoded.subjectId} (${decoded.routine.length} slots) ✓`);
          return;
        }

        if (decoded.kind === 'ex') {
          const exBlockCount = (decoded.examSchedules || []).length;
          const exCount = (decoded.exams || []).length;
          if (!confirm(`Import ${exBlockCount} exam block(s) and ${exCount} exam date(s) from QR?${exCount ? ' Replaces current exam dates.' : ''}`)) { closeModal(); return; }
          if (decoded.examSchedules && decoded.examSchedules.length) {
            const keyOf = (b) => `${b.type}|${[...(b.dates || [])].sort().join(',')}`;
            const existingKeys = new Set((state.settings.examSchedules || []).map(keyOf));
            const fresh = decoded.examSchedules.filter((b) => !existingKeys.has(keyOf(b)));
            const mergedBlocks = [...(state.settings.examSchedules || []), ...fresh];
            state.settings.examSchedules = mergedBlocks;
            await E.setSetting('examSchedules', mergedBlocks);
            if (fresh.length < decoded.examSchedules.length) toast(`Skipped ${decoded.examSchedules.length - fresh.length} duplicate exam block(s)`);
          }
          if (decoded.exams && decoded.exams.length) {
            state.settings.exams = decoded.exams;
            await E.setSetting('exams', decoded.exams);
          }
          closeModal();
          state.tab = 'exams';
          render();
          toast(`Imported Exam Schedule from ${decoded.profileName} ✓`);
          return;
        }

        if (decoded.kind === 'ac') {
          if (!confirm(`Import Academic Calendar (${decoded.semesterStart || '?'} → ${decoded.semesterEnd || '?'} and ${(decoded.holidays || []).length} holidays)?`)) { closeModal(); return; }
          if (decoded.semesterStart) {
            state.settings.semesterStart = decoded.semesterStart;
            await E.setSetting('semesterStart', decoded.semesterStart);
          }
          if (decoded.semesterEnd) {
            state.settings.semesterEnd = decoded.semesterEnd;
            await E.setSetting('semesterEnd', decoded.semesterEnd);
          }
          const mergedHols = Array.from(new Set([...(state.settings.holidays || []), ...(decoded.holidays || [])])).sort();
          state.settings.holidays = mergedHols;
          await E.setSetting('holidays', mergedHols);
          closeModal();
          state.tab = 'routine';
          state.routineMode = 'calendar';
          state.calSubMode = 'academic';
          render();
          toast(`Imported Academic Calendar (${mergedHols.length} holidays) ✓`);
        }
      } catch (err) {
        const stEl = document.getElementById('qrStatus');
        if (stEl) stEl.textContent = 'Invalid QR: ' + err.message + ' — show a valid bnkbud QR, still scanning…';
        return false; // onInvalid ke saath camera scanning resume karega
      }
    };

    const qrImgBtn = document.getElementById('qrUploadImgBtn');
    const qrImgInput = document.getElementById('qrImgInput');
    if (qrImgBtn && qrImgInput) {
      qrImgBtn.onclick = () => qrImgInput.click();
      qrImgInput.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        if (!validatePhotoFile(file)) return;
        const stEl = document.getElementById('qrStatus');
        if (stEl) stEl.textContent = 'Reading QR image…';
        try {
          const rawText = await S.scanQrImageFile(file);
          await handleDecodedText(rawText);
        } catch (err) {
          if (stEl) stEl.textContent = err.message || 'Could not read QR from this image.';
        }
      };
    }

    const vid = document.getElementById('qrVideo');
    S.startQrCamera(vid, handleDecodedText, (err) => {
      const stEl = document.getElementById('qrStatus');
      if (stEl) stEl.textContent = (err && err.message) || 'Camera unavailable — tap "Upload QR Image / Screenshot" below.';
    }, (err) => {
      const stEl = document.getElementById('qrStatus');
      if (stEl) stEl.textContent = 'Not a bnkbud QR (' + ((err && err.message) || 'invalid') + ') — show a valid QR, still scanning…';
    });
  }

  function openExamUploadModal() {
    let examType = 'UT';
    let examName = 'Unit Test';
    let dates = [];
    let statusText = '';

    function draw() {
      const ruleHint = examType === 'END'
        ? 'End Term: regular classes are off across the entire exam date span.'
        : 'Unit Test / Mid Term: regular classes are off only on exam dates.';
      openModal(`
        <div class="modal-header">
          <h3 class="modal-title" id="modalTitle">Upload Exam Timetable</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
        </div>
        <div class="seg-control">
          <button class="seg-btn ${examType === 'UT' ? 'active' : ''}" data-extype="UT" type="button">Unit Test<small>Exam days only</small></button>
          <button class="seg-btn ${examType === 'MID' ? 'active' : ''}" data-extype="MID" type="button">Mid Term<small>Exam days only</small></button>
          <button class="seg-btn ${examType === 'END' ? 'active' : ''}" data-extype="END" type="button">End Term<small>Full range off</small></button>
        </div>
        <div class="sub-caption">${ruleHint}</div>
        <button class="sketch-btn btn-block" id="exUploadSsBtn" type="button">${SVG.camera} Upload Exam Timetable Screenshot (OCR)</button>
        ${statusText ? `<div class="sub-caption" style="text-align:center">${esc(statusText)}</div>` : ''}
        <div class="field">
          <label>Detected / Selected Exam Dates (${dates.length})</label>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">
            ${dates.length === 0 ? `<span class="sub-caption">No dates yet — upload screenshot or add date below.</span>` : dates.map((d, i) => `
              <span class="exam-date-chip">${formatShortDate(d)} <button type="button" data-rm-exd="${i}" style="border:none;background:none;color:inherit;cursor:pointer;font-weight:900;padding:0 2px">×</button></span>
            `).join('')}
          </div>
        </div>
        <div class="form-row">
          <input class="input" id="exManualDate" type="date" value="${state.todayISO}" />
          <button class="sketch-btn sketch-btn-sm" id="exAddDateBtn" type="button" style="height:41px">+ Add Date</button>
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="exSaveBlockBtn" type="button" ${dates.length === 0 ? 'disabled' : ''}>
          Save &amp; Block Exam Classes (${dates.length})
        </button>
      `);

      document.getElementById('mClose').onclick = closeModal;
      modalSheet.querySelectorAll('[data-extype]').forEach((b) => {
        b.onclick = () => {
          examType = b.dataset.extype;
          examName = examType === 'END' ? 'End Term Exam' : examType === 'MID' ? 'Mid Term Exam' : 'Unit Test';
          draw();
        };
      });
      modalSheet.querySelectorAll('[data-rm-exd]').forEach((b) => {
        b.onclick = () => { dates.splice(Number(b.dataset.rmExd), 1); draw(); };
      });
      document.getElementById('exAddDateBtn').onclick = () => {
        const v = document.getElementById('exManualDate').value;
        if (!isValidISODateStr(v)) { toast('Enter a valid exam date'); return; }
        if (!dates.includes(v)) { dates.push(v); dates.sort(); draw(); }
        else toast('Date already added');
      };
      document.getElementById('exUploadSsBtn').onclick = () => {
        hiddenOcrInput.value = '';
        hiddenOcrInput.onchange = async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          if (!validatePhotoFile(file)) return;
          statusText = 'Scanning exam dates from screenshot…';
          draw();
          try {
            const res = await S.scanExamTimetablePhoto(file, (msg) => { statusText = msg; });
            const merged = new Set([...dates, ...(res.dates || [])]);
            dates = Array.from(merged).sort();
            statusText = res.dates && res.dates.length
              ? `Found ${res.dates.length} exam date(s) ✓ Verify below`
              : 'No dates auto-detected — add them manually below.';
            draw();
          } catch (err) {
            statusText = 'OCR busy — add exam dates manually below.';
            draw();
          }
        };
        hiddenOcrInput.click();
      };
      document.getElementById('exSaveBlockBtn').onclick = async () => {
        if (!dates.length) return;
        const list = Array.isArray(state.settings.examSchedules) ? [...state.settings.examSchedules] : [];
        const dupKey = `${examType}|${[...dates].sort().join(',')}`;
        if (list.some((b) => `${b.type}|${[...(b.dates || [])].sort().join(',')}` === dupKey)) {
          toast('Exam block already saved');
          closeModal(); render(); return;
        }
        list.push({
          id: `exs_${Date.now()}`,
          type: examType,
          name: examName,
          dates: [...dates].sort()
        });
        state.settings.examSchedules = list;
        await E.setSetting('examSchedules', list);
        closeModal();
        render();
        toast(`${examName} classes blocked & Bunk Calc updated ✓`);
      };
    }
    draw();
  }

  function openEditExamModal(exam) {
    const exams = state.settings.exams || [];
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Edit Exam Dates</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="sub-caption">Changing dates auto-syncs exam-off blocks.</div>
      ${exams.map((e, i) => `
        <div class="form-row">
          <div class="field"><label>Exam</label><input class="input" data-ex-name="${i}" value="${esc(e.name)}" /></div>
          <div class="field"><label>Date</label><input class="input" data-ex-date="${i}" type="date" value="${esc(e.date || '')}" /></div>
        </div>`).join('')}
      <button class="sketch-btn sketch-btn-dark btn-block" id="exSave" type="button">Save Dates</button>
    `);
    document.getElementById('mClose').onclick = closeModal;
    document.getElementById('exSave').onclick = async () => {
      const blocks = [...(state.settings.examSchedules || [])];
      for (let i = 0; i < exams.length; i++) {
        const nameEl = modalSheet.querySelector(`[data-ex-name="${i}"]`);
        const dateEl = modalSheet.querySelector(`[data-ex-date="${i}"]`);
        const newName = nameEl.value.trim();
        const newDate = dateEl.value;
        if (!newName) { toast('Enter an exam name'); nameEl.focus(); return; }
        if (!newDate || !isValidISODateStr(newDate)) { toast(`Enter a valid date for "${newName}"`); dateEl.focus(); return; }
        const changed = exams[i].date !== newDate;
        exams[i].name = newName;
        exams[i].date = newDate;
        // Sync examSchedules block for UT/MID/END
        const type = exams[i].preset;
        if (changed && ['UT', 'MID', 'END'].includes(type)) {
          const blk = blocks.find((b) => b.type === type);
          if (!blk) {
            blocks.push({ id: `exs_${Date.now()}_${type}`, type, name: newName, dates: [newDate] });
          } else if (!(blk.dates || []).includes(newDate)) {
            const dates = [...(blk.dates || [])].sort();
            if (dates.length <= 1) blk.dates = [newDate];
            else { dates[0] = newDate; blk.dates = [...new Set(dates)].sort(); }
            blk.name = newName;
          }
        }
      }
      state.settings.exams = exams;
      state.settings.examSchedules = blocks;
      await E.setSetting('exams', exams);
      await E.setSetting('examSchedules', blocks);
      closeModal();
      renderExams();
      toast('Exam dates updated + blocks sync ✓');
    };
  }

  function openPracticalsModal() {
    const stages = ['Not Started', 'Code Done', 'Journal Signed'];
    const list = state.settings.practicals || [];
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Practicals</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="sub-caption">Tap a row to advance stage.</div>
      ${list.map((p, idx) => `
        <div class="check-row" data-pidx="${idx}">
          <div>
            <div style="font-weight:700">${esc(p.title)}</div>
            <div class="sub-caption">${esc(p.subjectId || '')}${p.due ? ' • Due ' + formatShortDate(p.due) : ''}</div>
          </div>
          <span style="display:flex;gap:4px;align-items:center">
            <span class="room-pill">${stages[p.stage || 0]}</span>
            <button class="sketch-btn sketch-btn-sm" data-pedit="${idx}" type="button">Edit</button>
            <button class="sketch-btn sketch-btn-sm" data-pdel="${idx}" type="button" aria-label="Delete practical" style="border-color:#b91c1c;color:#b91c1c">✕</button>
          </span>
        </div>
      `).join('') || '<div class="sub-caption">No practicals yet. Add one below.</div>'}
      <button class="sketch-btn sketch-btn-dark btn-block" id="pAddBtn" type="button">+ Add Practical</button>
    `);
    document.getElementById('mClose').onclick = closeModal;
    const save = async () => { state.settings.practicals = list; await E.setSetting('practicals', list); openPracticalsModal(); };
    modalSheet.querySelectorAll('[data-pidx]').forEach((row) => {
      row.onclick = async (e) => {
        if (e.target.closest('[data-pedit],[data-pdel]')) return;
        const p = list[Number(row.dataset.pidx)];
        p.stage = ((p.stage || 0) + 1) % 3;
        await save();
      };
    });
    modalSheet.querySelectorAll('[data-pedit]').forEach((btn) => {
      btn.onclick = async () => {
        const p = list[Number(btn.dataset.pedit)];
        const name = (prompt('Practical name:', p.title) || '').trim();
        if (!name) return;
        p.title = name; await save();
      };
    });
    modalSheet.querySelectorAll('[data-pdel]').forEach((btn) => {
      btn.onclick = async () => {
        const p = list[Number(btn.dataset.pdel)];
        if (!confirm(`Practical "${p.title}" delete kar dein?`)) return;
        list.splice(Number(btn.dataset.pdel), 1); await save();
      };
    });
    document.getElementById('pAddBtn').onclick = async () => {
      const name = (prompt('Practical name (e.g. DBMS Lab 5):') || '').trim();
      if (!name) return;
      const sub = (prompt('Subject code (optional):') || '').trim();
      list.push({ id: `pr_${Date.now()}`, title: name, subjectId: sub, due: '', stage: 0 });
      await save();
    };
  }

  function openAssignmentsModal() {
    const list = state.settings.assignments || [];
    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Assignments</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div class="sub-caption">Tap a row to toggle done/pending.</div>
      ${list.map((a, idx) => `
        <div class="check-row" data-aidx="${idx}">
          <div style="display:flex;align-items:center;gap:9px">
            <span class="sketch-chk ${a.done ? 'checked' : ''}">${a.done ? '✓' : ''}</span>
            <div>
              <div style="font-weight:700;display:flex;align-items:center;gap:5px;flex-wrap:wrap">
                <span>${esc(a.title)}</span>
                ${a.priority ? `<span style="font-size:10px;padding:1px 5px;border:1.2px solid var(--ink);border-radius:999px;font-weight:800">${esc(String(a.priority).toUpperCase())}</span>` : ''}
                ${(!a.done && a.due && a.due < state.todayISO) ? `<span style="font-size:10px;padding:1px 5px;border:1.2px solid #b91c1c;color:#b91c1c;border-radius:999px;font-weight:800">OVERDUE</span>` : ''}
              </div>
              <div class="sub-caption">${esc(a.subjectId || '')}${a.due ? ' • Due ' + formatShortDate(a.due) : ''}</div>
            </div>
          </div>
          <span style="display:flex;gap:4px">
            <button class="sketch-btn sketch-btn-sm" data-aedit="${idx}" type="button">Edit</button>
            <button class="sketch-btn sketch-btn-sm" data-adel="${idx}" type="button" aria-label="Delete assignment" style="border-color:#b91c1c;color:#b91c1c">✕</button>
          </span>
        </div>
      `).join('') || '<div class="sub-caption">No assignments yet. Add one below.</div>'}
      <div style="border-top:1px dashed var(--ink);margin-top:8px;padding-top:8px;display:flex;flex-direction:column;gap:6px">
        <input class="input" id="aNewTitle" placeholder="Assignment name (e.g. OS Assignment 2)" />
        <div class="form-row">
          <input class="input" id="aNewSub" placeholder="Subject code (optional)" />
          <input class="input" id="aNewDue" type="date" aria-label="Due date" />
          <select class="input" id="aNewPriority" style="max-width:96px">
            <option value="med">Med</option>
            <option value="high">High</option>
            <option value="low">Low</option>
          </select>
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="aAddBtn" type="button">+ Add Assignment</button>
      </div>
    `);
    document.getElementById('mClose').onclick = closeModal;
    const save = async () => { state.settings.assignments = list; await E.setSetting('assignments', list); openAssignmentsModal(); };
    modalSheet.querySelectorAll('[data-aidx]').forEach((row) => {
      row.onclick = async (e) => {
        if (e.target.closest('[data-aedit],[data-adel]')) return;
        const a = list[Number(row.dataset.aidx)];
        a.done = !a.done;
        await save();
      };
    });
    modalSheet.querySelectorAll('[data-aedit]').forEach((btn) => {
      btn.onclick = async () => {
        const a = list[Number(btn.dataset.aedit)];
        const name = (prompt('Assignment name:', a.title) || '').trim();
        if (!name) return;
        const due = (prompt('Due date (YYYY-MM-DD, optional):', a.due || '') || '').trim();
        a.title = name;
        a.due = /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : (due === '' ? '' : (a.due || ''));
        await save();
      };
    });
    modalSheet.querySelectorAll('[data-adel]').forEach((btn) => {
      btn.onclick = async () => {
        const a = list[Number(btn.dataset.adel)];
        if (!confirm(`Assignment "${a.title}" delete kar dein?`)) return;
        list.splice(Number(btn.dataset.adel), 1); await save();
      };
    });
    document.getElementById('aAddBtn').onclick = async () => {
      const name = (document.getElementById('aNewTitle')?.value || '').trim();
      if (!name) { toast('Enter assignment name'); return; }
      const sub = (document.getElementById('aNewSub')?.value || '').trim();
      const due = (document.getElementById('aNewDue')?.value || '').trim();
      const priority = (document.getElementById('aNewPriority')?.value || 'med');
      list.push({ id: `as_${Date.now()}`, title: name, subjectId: sub, due, priority, done: false });
      await save();
    };
  }

  function openOptionalManagerModal() {
    function groupBySubject(slots) {
      const map = new Map();
      for (const s of (slots || [])) {
        const key = s.subjectId || s.subjectName || 'Unknown';
        if (!map.has(key)) map.set(key, { subjectId: key, slots: [], isOptional: true });
        const entry = map.get(key);
        entry.slots.push(s);
        if (s.type !== 'optional') entry.isOptional = false;
      }
      return [...map.values()].sort((a, b) => {
        if (a.isOptional !== b.isOptional) return a.isOptional ? -1 : 1;
        return a.subjectId.localeCompare(b.subjectId);
      });
    }

    async function toggleSubject(owner, subjectId) {
      if (owner === 'me') {
        const matching = (state.routine || []).filter((s) => (s.subjectId || s.subjectName) === subjectId);
        if (!matching.length) return;
        const makeRegular = matching.every((s) => s.type === 'optional');
        for (const sl of matching) {
          if (makeRegular) {
            sl.type = sl._origType || (/lab/i.test(subjectId) ? 'lab' : 'theory');
          } else {
            sl._origType = sl.type === 'optional' ? (sl._origType || 'theory') : sl.type;
            sl.type = 'optional';
          }
          await E.putItem('routine', sl);
        }
        await syncAcademicsFromRoutine();
        toast(makeRegular ? `${subjectId} counted as Regular` : `${subjectId} marked Optional (hidden in Compare)`);
      } else {
        const fr = getActiveCompareFriend();
        if (!fr || !Array.isArray(fr.routine)) return;
        const matching = fr.routine.filter((s) => (s.subjectId || s.subjectName) === subjectId);
        if (!matching.length) return;
        const makeRegular = matching.every((s) => s.type === 'optional');
        for (const sl of matching) {
          if (makeRegular) {
            sl.type = sl._origType || (/lab/i.test(subjectId) ? 'lab' : 'theory');
          } else {
            sl._origType = sl.type === 'optional' ? (sl._origType || 'theory') : sl.type;
            sl.type = 'optional';
          }
        }
        const friends = getCompareFriends().slice();
        const idx = friends.findIndex((f) => f.id === fr.id || f.name === fr.name);
        if (idx >= 0) friends[idx] = fr;
        state.settings.compareFriends = friends;
        await E.setSetting('compareFriends', friends);
        if (state.settings.commuteFriend && (state.settings.commuteFriend.id === fr.id || state.settings.commuteFriend.name === fr.name)) {
          state.settings.commuteFriend = fr;
          await E.setSetting('commuteFriend', fr);
        }
        toast(makeRegular ? `${subjectId} (friend) counted as Regular` : `${subjectId} (friend) marked Optional`);
      }
      render();
      draw();
    }

    function renderSection(title, owner, slots) {
      const items = groupBySubject(slots);
      if (!items.length) {
        return `<div style="font-size:12px;opacity:.65;padding:8px 0">No classes in ${esc(title)}.</div>`;
      }
      return `
        <div style="margin-top:10px">
          <div style="font-weight:700;font-size:13px;margin-bottom:6px">${esc(title)}</div>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${items.map((it) => {
              const label = it.isOptional ? 'Optional' : (it.slots.some((s) => s.type === 'lab') ? 'Lab (Regular)' : 'Regular');
              const badgeStyle = it.isOptional
                ? 'border:1.5px dashed #111;background:#fff;color:#111'
                : 'border:1.5px solid #111;background:#111;color:#fff';
              return `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 10px;border:1.5px solid #111;border-radius:10px;background:#fff">
                  <div style="min-width:0">
                    <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(it.subjectId)}</div>
                    <div style="font-size:11px;opacity:.7">${it.slots.length}/wk · ${it.isOptional ? 'Hidden in Compare' : 'Shown in Compare'}</div>
                  </div>
                  <button type="button" class="sketch-btn sketch-btn-sm opt-toggle-btn" data-owner="${owner}" data-subject="${esc(it.subjectId)}" style="font-size:11px;white-space:nowrap;${badgeStyle}">${label}</button>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }

    function draw() {
      const activeFriend = getActiveCompareFriend();
      openModal(`
        <div class="modal-header">
          <h3 class="modal-title" id="modalTitle">Manage Optional Classes</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
        </div>
        <div style="font-size:12px;opacity:.75;margin-bottom:8px;line-height:1.4">
          Optional classes stay hidden in <b>Compare Mode</b> (Day &amp; Week) until you tap to count them as <b>Regular</b>.
        </div>
        <div style="max-height:55vh;overflow-y:auto;padding-right:2px">
          ${renderSection('Your Routine', 'me', state.routine)}
          ${activeFriend ? renderSection(`Friend: ${activeFriend.name || 'Friend'}`, 'friend', activeFriend.routine || []) : ''}
        </div>
        <div style="margin-top:12px">
          <button type="button" class="sketch-btn sketch-btn-dark btn-block" id="optMgrDoneBtn">Done</button>
        </div>
      `);
      document.getElementById('mClose').onclick = closeModal;
      document.querySelectorAll('.opt-toggle-btn').forEach((btn) => {
        btn.onclick = () => toggleSubject(btn.dataset.owner, btn.dataset.subject);
      });
      const done = document.getElementById('optMgrDoneBtn');
      if (done) done.onclick = closeModal;
    }

    draw();
  }

  function exportBackupDoc() {
    const s = state.settings;
    const daysOrder = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    const byDay = {};
    for (const d of daysOrder) byDay[d] = [];
    for (const sl of (state.routine || [])) {
      if (!byDay[sl.day]) byDay[sl.day] = [];
      byDay[sl.day].push(sl);
    }
    for (const d of Object.keys(byDay)) {
      byDay[d].sort((a, b) => E.toMins(a.start) - E.toMins(b.start));
    }

    const routineRows = daysOrder.filter((d) => byDay[d].length).map((d) => {
      const list = byDay[d].map((sl) =>
        `<tr><td>${esc(d)}</td><td>${esc(sl.start)}–${esc(sl.end)}</td><td><b>${esc(sl.subjectId)}</b></td><td>${esc(sl.type === 'optional' ? 'Optional' : (sl.type === 'lab' ? 'Lab' : 'Regular'))}</td><td>${esc(sl.room || '-')}</td></tr>`
      ).join('');
      return list;
    }).join('');

    const acadHtml = (state.academics || []).map((a) => {
      const unitBlocks = (a.units || []).filter((u) => (u.syllabusText || u.notes || '').trim()).map((u) =>
        `<li><b>${esc(u.title || `Unit ${u.unit || ''}`)}:</b> ${esc(u.syllabusText || '')}${u.notes ? `<br/><i>Notes:</i> ${esc(u.notes)}` : ''}</li>`
      ).join('');
      const hasAny = (a.syllabusText || '').trim() || (a.notes || '').trim() || unitBlocks;
      if (!hasAny) return '';
      return `
        <h3>${esc(a.subjectId)}${a.subjectName && a.subjectName !== a.subjectId ? ` — ${esc(a.subjectName)}` : ''}</h3>
        ${a.syllabusText ? `<p><b>Syllabus:</b><br/>${esc(a.syllabusText).replace(/\n/g, '<br/>')}</p>` : ''}
        ${a.notes ? `<p><b>Notes:</b><br/>${esc(a.notes).replace(/\n/g, '<br/>')}</p>` : ''}
        ${unitBlocks ? `<ul>${unitBlocks}</ul>` : ''}
      `;
    }).join('') || '<p><i>No syllabus or notes text saved yet.</i></p>';

    const examsHtml = (s.examSchedules || []).length
      ? `<ul>${(s.examSchedules || []).map((ex) => `<li><b>${esc(ex.title || ex.type || 'Exam')}</b>: ${esc(ex.startDate || '')} ${ex.endDate ? 'to ' + esc(ex.endDate) : ''}</li>`).join('')}</ul>`
      : '<p><i>No exams added.</i></p>';

    const holidaysHtml = (s.holidays || []).length
      ? `<p>${(s.holidays || []).map((h) => esc(h)).join(', ')}</p>`
      : '<p><i>No holidays added.</i></p>';

    const docHtml = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>bnkbud Backup - ${esc(s.studentName)}</title>
<style>
  body { font-family: Arial, sans-serif; color: #111; line-height: 1.45; }
  h1 { border-bottom: 2px solid #111; padding-bottom: 6px; }
  h2 { margin-top: 22px; border-bottom: 1px solid #888; padding-bottom: 4px; }
  table { border-collapse: collapse; width: 100%; margin-top: 8px; }
  th, td { border: 1px solid #444; padding: 6px 8px; font-size: 12px; text-align: left; }
  th { background: #f0f0f0; }
</style></head>
<body>
  <h1>bnkbud — Student Backup Document</h1>
  <p><b>Name:</b> ${esc(s.studentName || 'Student')} &nbsp;|&nbsp; <b>Class:</b> ${esc(s.className || '')} (${esc(s.division || '')}) &nbsp;|&nbsp; <b>College:</b> ${esc(s.college || '')} &nbsp;|&nbsp; <b>Target Attendance:</b> ${esc(s.targetPct || 75)}%</p>
  <p><small>Exported: ${new Date().toLocaleString()}</small></p>

  <h2>Weekly Timetable (${(state.routine || []).length} classes)</h2>
  <table>
    <thead><tr><th>Day</th><th>Time</th><th>Subject</th><th>Type</th><th>Room</th></tr></thead>
    <tbody>${routineRows || '<tr><td colspan="5">No classes saved.</td></tr>'}</tbody>
  </table>

  <h2>Syllabus &amp; Notes</h2>
  ${acadHtml}

  <h2>Exams</h2>
  ${examsHtml}

  <h2>Academic Calendar</h2>
  <p><b>Semester:</b> ${esc(s.semesterStart || '-')} to ${esc(s.semesterEnd || '-')}</p>
  <p><b>Holidays:</b></p>
  ${holidaysHtml}
</body></html>`;

    const blob = new Blob([docHtml], { type: 'application/msword;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `bnkbud-notes-syllabus-${state.todayISO}.doc`;
    a.click();
    toast('Backup Doc (.doc) downloaded ✓');
  }

  function openShareClassmateModal() {
    let includeNotes = false;

    function buildLink() {
      const token = E.encodeDivisionShare({
        className: state.settings.className,
        division: state.settings.division,
        college: state.settings.college,
        targetPct: state.settings.targetPct,
        semesterStart: state.settings.semesterStart,
        semesterEnd: state.settings.semesterEnd,
        holidays: state.settings.holidays || [],
        examSchedules: state.settings.examSchedules || [],
        exams: state.settings.exams || [],
        labWeightMode: state.settings.labWeightMode || 'hourly',
        reschedules: state.settings.reschedules || [],
        routine: state.routine || [],
        academics: state.academics || [],
        includeNotes
      });
      const baseUrl = location.href.split('#')[0].split('?')[0];
      return { url: `${baseUrl}#share=${token}`, len: token.length };
    }

    function draw() {
      const { url, len } = buildLink();
      const subCount = new Set((state.routine || []).map((r) => r.subjectId)).size;
      const optCount = new Set((state.routine || []).filter((r) => r.type === 'optional').map((r) => r.subjectId)).size;
      const tooLong = len > 12000;

      openModal(`
        <div class="modal-header">
          <h3 class="modal-title" id="modalTitle">Share to Classmate</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
        </div>
        <div style="font-size:12px;opacity:.8;line-height:1.45;margin-bottom:10px">
          Share this link with a classmate in <b>${esc(state.settings.className)} • ${esc(state.settings.division)}</b>. They'll get <b>${(state.routine || []).length} classes</b>, <b>${subCount} subjects</b> (${optCount} optional), syllabus, exams &amp; holidays <b>prefilled</b> — just enter their name and start.
        </div>
        <label style="display:flex;align-items:center;gap:8px;font-size:12px;margin-bottom:10px;cursor:pointer">
          <input type="checkbox" id="shIncludeNotes" ${includeNotes ? 'checked' : ''} />
          Include saved notes text in link
        </label>
        <div class="field">
          <label>Classmate Pre-filled Link (${Math.round(len / 100) / 10} KB)</label>
          <textarea class="input" id="shLinkBox" rows="3" readonly style="font-size:11px;word-break:break-all">${esc(url)}</textarea>
        </div>
        ${tooLong ? `<div style="font-size:11px;color:#b45309;margin-bottom:8px">Link is long — if WhatsApp truncates it, share <b>Download File</b> below.</div>` : ''}
        <div class="form-row" style="margin-top:8px">
          <button class="sketch-btn sketch-btn-dark" id="shCopyBtn" type="button">Copy Link</button>
          <button class="sketch-btn" id="shNativeBtn" type="button">Share Link</button>
        </div>
        <button class="sketch-btn sketch-btn-sm btn-block" id="shDownloadBtn" type="button" style="margin-top:8px;border-style:dashed">
          Download Classmate File (.json)
        </button>
        <input type="file" id="shImportFile" accept=".json,application/json" style="display:none" />
        <button class="sketch-btn sketch-btn-sm btn-block" id="shImportBtn" type="button" style="margin-top:6px">
          Import Classmate File (Join Division)
        </button>
      `);

      document.getElementById('mClose').onclick = closeModal;
      document.getElementById('shIncludeNotes').onchange = (e) => {
        includeNotes = e.target.checked;
        draw();
      };
      document.getElementById('shCopyBtn').onclick = async () => {
        try {
          await navigator.clipboard.writeText(url);
          toast('Classmate link copied ✓');
        } catch (err) {
          const box = document.getElementById('shLinkBox');
          box.select();
          document.execCommand('copy');
          toast('Classmate link copied ✓');
        }
      };
      document.getElementById('shNativeBtn').onclick = async () => {
        if (navigator.share) {
          try {
            await navigator.share({
              title: `bnkbud — ${state.settings.className} ${state.settings.division}`,
              text: `Join our division timetable & syllabus on bnkbud (already filled!):`,
              url
            });
            return;
          } catch (e) {}
        }
        document.getElementById('shCopyBtn').click();
      };
      const shImportFile = document.getElementById('shImportFile');
      document.getElementById('shImportBtn').onclick = () => shImportFile.click();
      shImportFile.onchange = async (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { toast('File too large (max 5 MB)'); return; }
        try {
          const shared = E.decodeDivisionShare(await file.text());
          if (!shared) { toast('Invalid classmate file'); return; }
          openJoinClassmateModal(shared);
        } catch (err) { toast('Import fail: ' + err.message); }
      };
      document.getElementById('shDownloadBtn').onclick = async () => {
        const fname = `bnkbud-${(state.settings.className || 'class').replace(/\s+/g, '-')}-${(state.settings.division || 'div').replace(/\s+/g, '-')}.json`;
        try {
          if (E && typeof E.exportClassmateJSON === 'function') {
            const json = await E.exportClassmateJSON({
              className: state.settings.className,
              division: state.settings.division,
              college: state.settings.college,
              targetPct: state.settings.targetPct,
              semesterStart: state.settings.semesterStart,
              semesterEnd: state.settings.semesterEnd,
              holidays: state.settings.holidays || [],
              examSchedules: state.settings.examSchedules || [],
              exams: state.settings.exams || [],
              labWeightMode: state.settings.labWeightMode || 'hourly',
              reschedules: state.settings.reschedules || [],
              routine: state.routine || [],
              academics: state.academics || [],
              includeNotes
            });
            downloadBlobFile(new Blob([typeof json === 'string' ? json : JSON.stringify(json)], { type: 'application/json' }), fname);
          } else {
            // Fallback: share link text file (personal backup kabhi classmate ko nahi)
            downloadBlobFile(new Blob([url], { type: 'text/plain' }), fname.replace(/\.json$/, '-link.txt'));
          }
          toast('Classmate file downloaded ✓ (personal attendance excluded)');
        } catch (err) { toast('Download fail: ' + err.message); }
      };
    }

    draw();
  }

  function openJoinClassmateModal(shared) {
    const subCount = new Set((shared.routine || []).map((r) => r.subjectId)).size;
    const optCount = new Set((shared.routine || []).filter((r) => r.type === 'optional').map((r) => r.subjectId)).size;
    const sylCount = (shared.academics || []).filter((a) => (a.syllabusText || '').trim() || (a.units || []).some((u) => u.syllabusText)).length;

    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Join Classmate Division</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div style="border:1.5px solid #111;border-radius:12px;padding:10px 12px;background:#fff;margin-bottom:10px">
        <div style="font-weight:700;font-size:15px">${esc(shared.className)} • ${esc(shared.division)}</div>
        <div style="font-size:12px;opacity:.75;margin-top:2px">${esc(shared.college)} • Pre-filled data ready ✓</div>
        <div style="font-size:12px;margin-top:6px;line-height:1.4">
          • <b>${shared.routine.length}</b> weekly classes<br/>
          • <b>${subCount}</b> subjects (${optCount} marked Optional)<br/>
          • <b>${sylCount}</b> syllabus entries • <b>${(shared.examSchedules || []).length}</b> exam blocks • <b>${(shared.exams || []).length}</b> exams • <b>${(shared.holidays || []).length}</b> holidays
        </div>
      </div>
      <div class="field">
        <label for="jcName">Your Name *</label>
        <input class="input" id="jcName" placeholder="e.g. Rahul" autocomplete="given-name" />
      </div>
      <div class="field">
        <label for="jcTarget">Min. Attendance % (Individual)</label>
        <input class="input num" id="jcTarget" type="number" min="50" max="95" value="${esc(shared.targetPct || 75)}" />
      </div>
      ${(state.attendance || []).length > 0 ? `
      <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;margin:8px 0;cursor:pointer">
        <input type="checkbox" id="jcKeepAttendance" checked />
        <span><strong>Keep my existing attendance logs (${state.attendance.length})</strong> — only timetable, syllabus &amp; exams update</span>
      </label>` : ''}
      <button class="sketch-btn sketch-btn-dark btn-block" id="jcJoinBtn" type="button" style="margin-top:4px">
        Join Division &amp; Start →
      </button>
    `);

    document.getElementById('mClose').onclick = () => {
      history.replaceState(null, '', location.pathname + location.search);
      closeModal();
    };
    document.getElementById('jcJoinBtn').onclick = async () => {
      const name = document.getElementById('jcName').value.trim();
      if (!name) {
        toast('Enter your name');
        return;
      }
      const tgt = targetPctValid(document.getElementById('jcTarget'));
      if (tgt === null) return;
      if (hasExistingData() && !confirm(`Existing data found (${state.routine.length} classes, ${state.attendance.length} logs). Joining will replace it. Continue?`)) return;
      const keepAttEl = document.getElementById('jcKeepAttendance');
      const keepAttendance = !!(keepAttEl && keepAttEl.checked);
      await E.clearStore('routine');
      if (!keepAttendance) await E.clearStore('attendance');
      await E.clearStore('academics');
      for (const sl of shared.routine) await E.putItem('routine', sl);
      for (const ac of shared.academics) await E.putItem('academics', ac);
      await E.setSetting('studentName', name);
      await E.setSetting('className', shared.className);
      await E.setSetting('division', shared.division);
      await E.setSetting('college', shared.college);
      await E.setSetting('targetPct', tgt);
      await E.setSetting('profileName', `${shared.className} (${shared.division})`);
      await E.setSetting('semesterStart', shared.semesterStart || '');
      await E.setSetting('semesterEnd', shared.semesterEnd || '');
      await E.setSetting('holidays', shared.holidays || []);
      await E.setSetting('examSchedules', shared.examSchedules || []);
      if (Array.isArray(shared.exams) && shared.exams.length) await E.setSetting('exams', shared.exams);
      if (shared.labWeightMode === 'session' || shared.labWeightMode === 'hourly') await E.setSetting('labWeightMode', shared.labWeightMode);
      if (Array.isArray(shared.reschedules)) await E.setSetting('reschedules', shared.reschedules);
      await E.setSetting('initialized', true);
      await E.setSetting('onboardingComplete', true);
      await E.requestPersistentStorage();
      await loadAllData();
      await syncAcademicsFromRoutine();
      history.replaceState(null, '', location.pathname + location.search);
      state.tab = 'today';
      closeModal();
      render();
      toast(`Welcome ${name}! Division data ready ✓`);
    };
  }

  function openSettingsModal() {
    const hasPhoto = state.files.some((f) => f.fileId === 'timetable_photo');
    const subCount = new Set((state.routine || []).map((r) => r.subjectId)).size;
    const optCount = new Set((state.routine || []).filter((r) => r.type === 'optional').map((r) => r.subjectId)).size;
    const sylCount = (state.academics || []).filter((a) => (a.syllabusText || '').trim() || (a.units || []).some((u) => u.syllabusText)).length;
    const noteCount = (state.files || []).length;

    openModal(`
      <div class="modal-header">
        <h3 class="modal-title" id="modalTitle">Profile &amp; Data Hub</h3>
        <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
      </div>
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px;text-align:center">
        <div style="border:1.5px solid #111;border-radius:10px;padding:6px 4px;background:#fff"><div style="font-weight:700;font-size:15px">${(state.routine || []).length}</div><div style="font-size:10px;opacity:.7">Classes</div></div>
        <div style="border:1.5px solid #111;border-radius:10px;padding:6px 4px;background:#fff"><div style="font-weight:700;font-size:15px">${subCount}</div><div style="font-size:10px;opacity:.7">Subjects</div></div>
        <div style="border:1.5px solid #111;border-radius:10px;padding:6px 4px;background:#fff"><div style="font-weight:700;font-size:15px">${sylCount}</div><div style="font-size:10px;opacity:.7">Syllabus</div></div>
        <div style="border:1.5px solid #111;border-radius:10px;padding:6px 4px;background:#fff"><div style="font-weight:700;font-size:15px">${noteCount}</div><div style="font-size:10px;opacity:.7">Files</div></div>
      </div>
      <div class="field"><label>Name</label><input class="input" id="stName" value="${esc(state.settings.studentName)}" /></div>
      <div class="form-row">
        <div class="field"><label>Class / Branch</label><input class="input" id="stClass" value="${esc(state.settings.className)}" /></div>
        <div class="field"><label>Division</label><input class="input" id="stDiv" value="${esc(state.settings.division)}" /></div>
      </div>
      <div class="field"><label>Min Attendance %</label><input class="input num" id="stTarget" type="number" min="50" max="95" value="${esc(state.settings.targetPct)}" /></div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="stSaveBtn" type="button">Save Profile</button>
      <div class="form-row">
        <button class="sketch-btn sketch-btn-sm" id="stHideOptBtn" type="button" aria-pressed="${!!state.settings.hideOptional}">${state.settings.hideOptional ? 'Optional classes: Hidden' : 'Optional classes: Shown'}</button>
        <button class="sketch-btn sketch-btn-sm" id="stThemeBtn" type="button" aria-pressed="${state.settings.theme === 'chalk'}">${state.settings.theme === 'chalk' ? 'Paper Mode' : 'Chalk Mode'}</button>
      </div>
      <div class="divider-dash"></div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="stShareClassmateBtn" type="button">Share to Classmate (Same Division Link)</button>
      ${hasPhoto ? `<button class="sketch-btn sketch-btn-sm btn-block" id="stViewPhotoBtn" type="button">View Saved Timetable Photo</button>` : ''}
      <button class="sketch-btn sketch-btn-sm btn-block" id="stAcadCalBtn" type="button">Upload / Edit Academic Calendar (Holidays &amp; Sem Dates)</button>
      <button class="sketch-btn sketch-btn-sm btn-block" id="stOptionalBtn" type="button">Manage Optional Classes (${optCount} Optional)</button>
      <div class="divider-dash"></div>
      <div style="font-size:11px;font-weight:700;opacity:.7;margin-bottom:4px">BACKUP &amp; RESTORE</div>
      <button class="sketch-btn sketch-btn-sm btn-block" id="stBackupDocBtn" type="button">Backup Doc (.doc) — Notes, Syllabus &amp; Timetable</button>
      <div class="form-row">
        <button class="sketch-btn sketch-btn-sm" id="stExportBtn" type="button">Backup JSON</button>
        <button class="sketch-btn sketch-btn-sm" id="stImportBtn" type="button">Restore JSON</button>
      </div>
      <div class="divider-dash"></div>
      <button class="sketch-btn sketch-btn-sm btn-block" id="stRerunObBtn" type="button" style="border-style:dashed">
        ↺ Re-run Setup Wizard (Schedule → Subjects → Syllabus)
      </button>
      <button class="sketch-btn sketch-btn-sm btn-block" id="stResetAppBtn" type="button" style="margin-top:6px;border-color:#b91c1c;color:#b91c1c">
        Reset App (Delete All Data &amp; Start Fresh)
      </button>
    `);

    document.getElementById('mClose').onclick = closeModal;
    const stHideOptBtn = document.getElementById('stHideOptBtn');
    if (stHideOptBtn) stHideOptBtn.onclick = async () => {
      state.settings.hideOptional = !state.settings.hideOptional;
      await E.setSetting('hideOptional', state.settings.hideOptional);
      toast(state.settings.hideOptional ? 'Optional classes hidden on Today' : 'Optional classes shown on Today');
      openSettingsModal(); render();
    };
    const stThemeBtn = document.getElementById('stThemeBtn');
    if (stThemeBtn) stThemeBtn.onclick = async () => {
      const next = state.settings.theme === 'chalk' ? 'paper' : 'chalk';
      state.settings.theme = next; applyTheme(next);
      await E.setSetting('theme', next);
      openSettingsModal(); render();
    };
    document.getElementById('stSaveBtn').onclick = async () => {
      const divVal = document.getElementById('stDiv').value.trim();
      if (!divVal) { toast('Enter your division'); document.getElementById('stDiv').focus(); return; }
      const tgtVal = targetPctValid(document.getElementById('stTarget'));
      if (tgtVal === null) return;
      state.settings.studentName = document.getElementById('stName').value.trim() || 'Buddy';
      state.settings.className = document.getElementById('stClass').value.trim() || 'Class';
      state.settings.division = divVal;
      state.settings.targetPct = tgtVal;
      await E.setSetting('studentName', state.settings.studentName);
      await E.setSetting('className', state.settings.className);
      await E.setSetting('division', state.settings.division);
      await E.setSetting('targetPct', state.settings.targetPct);
      closeModal();
      render();
      toast('Profile updated ✓');
    };
    const shareBtn = document.getElementById('stShareClassmateBtn');
    if (shareBtn) shareBtn.onclick = openShareClassmateModal;
    const vpBtn = document.getElementById('stViewPhotoBtn');
    if (vpBtn) {
      vpBtn.onclick = () => {
        const rec = state.files.find((f) => f.fileId === 'timetable_photo');
        if (rec) openStoredFile(rec);
      };
    }
    const acBtn = document.getElementById('stAcadCalBtn');
    if (acBtn) acBtn.onclick = openAcademicCalendarModal;
    const optBtn = document.getElementById('stOptionalBtn');
    if (optBtn) optBtn.onclick = openOptionalManagerModal;
    const docBtn = document.getElementById('stBackupDocBtn');
    if (docBtn) docBtn.onclick = exportBackupDoc;
    document.getElementById('stExportBtn').onclick = exportBackupDownload;
    document.getElementById('stImportBtn').onclick = () => hiddenJsonImport.click();
    document.getElementById('stRerunObBtn').onclick = async () => {
      state.settings.onboardingComplete = false;
      state.onboardingStep = 1;
      state.onboardingDraft.studentName = state.settings.studentName;
      state.onboardingDraft.className = state.settings.className;
      state.onboardingDraft.division = state.settings.division;
      state.onboardingDraft.targetPct = state.settings.targetPct;
      await E.setSetting('onboardingComplete', false);
      closeModal();
      render();
    };
    const stResetBtn = document.getElementById('stResetAppBtn');
    const doFullReset = async () => {
      if (!confirmResetWithBackup()) return;
      await E.resetAllData();
      state.routine = [];
      state.attendance = [];
      state.academics = [];
      state.files = [];
      state.onboardingStep = 1;
      state.onboardingDraft = {
        studentName: '', className: '', division: '', college: '', targetPct: 75,
        labWeightMode: 'hourly', semesterStart: '', semesterEnd: '', customExams: [],
        collegeStart: '09:00', collegeEnd: '16:30', slotDurationMins: 60, lunchStart: '12:30', lunchEnd: '13:30',
        shortlist: [], builderSlots: [], selectedBuilderChip: '',
        photoPreviewUrl: null, rawPhotoFile: null, photoBlob: null, ocrSlots: null
      };
      await loadAllData();
      closeModal();
      render();
      toast('App reset complete. Starting fresh setup.');
    };
    if (stResetBtn) {
      if (window.BnkMotion) {
        window.BnkMotion.wireHoldToConfirm(stResetBtn, doFullReset, {
          durationMs: 1000,
          label: 'Hold 1s to Reset All Data'
        });
      } else {
        stResetBtn.onclick = doFullReset;
      }
    }
  }

  /* ---- Global File Input Listeners ---- */
  hiddenPdfInput.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file || !activeFileUploadSubId) return;
    if (!(await validatePdfFile(file))) return;
    const rec = {
      fileId: `pdf_${activeFileUploadSubId}_${Date.now()}`,
      subjectId: activeFileUploadSubId,
      kind: 'pdf',
      name: file.name,
      blob: new Blob([file], { type: 'application/pdf' }),
      updatedAt: Date.now()
    };
    await E.putItem('files', rec);
    state.files.push(rec);
    toast('PDF saved offline ✓');
    if (!state.settings.onboardingComplete && state.onboardingStep === 4) {
      renderOnboarding();
    } else if (state.tab === 'profile') {
      renderProfile();
    } else {
      renderSyllabus();
    }
  });

  hiddenPhotoInput.addEventListener('change', async (e) => {
    const files = Array.from(e.target.files || []).filter((f) => validatePhotoFile(f));
    if (!files.length || !activeFileUploadSubId) return;
    for (const file of files) {
      const compressed = await E.compressImageFile(file, 1600, 0.75);
      const rec = {
        fileId: `photo_${activeFileUploadSubId}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        subjectId: activeFileUploadSubId,
        kind: 'photo',
        name: file.name,
        blob: compressed,
        updatedAt: Date.now()
      };
      await E.putItem('files', rec);
      state.files.push(rec);
    }
    toast(`${files.length} photo(s) compressed & saved ✓`);
    renderSyllabus();
  });

  hiddenJsonImport.addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 50 * 1024 * 1024) { toast('JSON file too large (max 50 MB)'); return; }
    try {
      const text = await file.text();
      let parsed;
      try { parsed = JSON.parse(text); } catch (_) { toast('Invalid JSON backup file'); return; }
      const cnt = (v) => Array.isArray(v) ? v.length : 0;
      const root = parsed && parsed.data && typeof parsed.data === 'object' ? parsed.data : (parsed || {});
      if (parsed && parsed.app === 'bnkbud-classmate') {
        const shared = E.decodeDivisionShare(text);
        if (!shared) { toast('Invalid classmate file'); return; }
        closeModal();
        openJoinClassmateModal(shared);
        return;
      }
      const preview = `Backup contains ${cnt(root.routine)} classes, ${cnt(root.attendance)} logs, ${cnt(root.academics)} subjects, ${cnt(root.files)} files.\n\nRestore and replace current data?`;
      if (!confirm(preview)) return;
      await E.importBackupJSON(text);
      await loadAllData();
      closeModal();
      render();
      toast('Backup restored ✓');
    } catch (err) {
      toast('Import failed: ' + err.message);
    }
  });

  /* ---- Bottom Nav Binding ---- */
  document.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.tab;
      render();
    });
  });

  function openAcademicCalendarModal() {
    let semStart = state.settings.semesterStart || '2027-01-04';
    let semEnd = state.settings.semesterEnd || '2027-04-30';
    let holidays = [...(state.settings.holidays || [])].sort();
    let parsedExamSchedules = Array.isArray(state.settings.examSchedules) ? [...state.settings.examSchedules] : [];
    let statusText = '';

    function draw() {
      const savedCal = state.files.find((f) => f.fileId === 'academic_calendar');
      openModal(`
        <div class="modal-header">
          <h3 class="modal-title" id="modalTitle">Academic Calendar</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
        </div>
        <div class="sub-caption">Upload your Academic Calendar (Photo or PDF) to auto-sync holidays and semester dates.</div>
        <div class="form-row">
          <button class="sketch-btn sketch-btn-dark" id="acUploadFileBtn" type="button" style="font-size:13px">${SVG.upload} Upload Photo / PDF</button>
          ${savedCal ? `<button class="sketch-btn" id="acViewFileBtn" type="button" style="font-size:13px">Open Saved Cal</button>` : ''}
        </div>
        ${savedCal ? `<div class="sub-caption" style="text-align:center">Saved offline: ${esc(savedCal.name)}</div>` : ''}
        ${statusText ? `<div class="sub-caption" style="text-align:center;font-weight:700">${esc(statusText)}</div>` : ''}
        <div class="divider-dash"></div>
        <div class="form-row">
          <div class="field"><label>Semester Start</label><input class="input" id="acSemStart" type="date" value="${esc(semStart)}" /></div>
          <div class="field"><label>Semester End</label><input class="input" id="acSemEnd" type="date" value="${esc(semEnd)}" /></div>
        </div>
        <div class="field">
          <label>College Holidays (${holidays.length})</label>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:4px">
            ${holidays.length === 0 ? `<span class="sub-caption">No holidays added yet.</span>` : holidays.map((d, i) => `
              <span class="exam-date-chip">${formatShortDate(d)} <button type="button" data-rm-hol="${i}" style="border:none;background:none;color:inherit;cursor:pointer;font-weight:900;padding:0 2px">×</button></span>
            `).join('')}
          </div>
        </div>
        <div class="form-row">
          <input class="input" id="acAddHolDate" type="date" value="${state.todayISO}" />
          <button class="sketch-btn sketch-btn-sm" id="acAddHolBtn" type="button" style="height:41px">+ Add Holiday</button>
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="acSaveAllBtn" type="button">
          Save Semester Dates &amp; Holidays ✓
        </button>
      `);

      document.getElementById('mClose').onclick = closeModal;
      const viewBtn = document.getElementById('acViewFileBtn');
      if (viewBtn && savedCal) viewBtn.onclick = () => openStoredFile(savedCal);

      document.getElementById('acSemStart').onchange = (e) => { semStart = e.target.value; };
      document.getElementById('acSemEnd').onchange = (e) => { semEnd = e.target.value; };

      modalSheet.querySelectorAll('[data-rm-hol]').forEach((b) => {
        b.onclick = () => { holidays.splice(Number(b.dataset.rmHol), 1); draw(); };
      });
      document.getElementById('acAddHolBtn').onclick = () => {
        const v = document.getElementById('acAddHolDate').value;
        if (!isValidISODateStr(v)) { toast('Enter a valid holiday date'); return; }
        if (!holidays.includes(v)) { holidays.push(v); holidays.sort(); draw(); }
        else toast('Holiday already added');
      };

      document.getElementById('acUploadFileBtn').onclick = () => {
        const inp = document.getElementById('hiddenAcadCalInput');
        if (!inp) return;
        inp.value = '';
        inp.onchange = async (e) => {
          const file = e.target.files && e.target.files[0];
          if (!file) return;
          const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '');
          if (isPdf && !(await validatePdfFile(file))) return;
          if (!isPdf && !validatePhotoFile(file)) return;
          try {
            const blobToSave = isPdf ? new Blob([file], { type: 'application/pdf' }) : await E.compressImageFile(file, 1800, 0.8);
            const rec = {
              fileId: 'academic_calendar',
              kind: isPdf ? 'pdf' : 'photo',
              name: file.name || (isPdf ? 'academic-calendar.pdf' : 'academic-calendar.jpg'),
              blob: blobToSave,
              updatedAt: Date.now()
            };
            await E.putItem('files', rec);
            const fIdx = state.files.findIndex((x) => x.fileId === 'academic_calendar');
            if (fIdx >= 0) state.files[fIdx] = rec; else state.files.push(rec);

            if (isPdf) {
              statusText = 'Reading PDF color-grid & dates offline…';
              draw();
              const res = await S.scanAcademicCalendarPDF(file, { term: 'even' });
              if (res && res.semesterStart) semStart = res.semesterStart;
              if (res && res.semesterEnd) semEnd = res.semesterEnd;
              if (res && Array.isArray(res.holidays) && res.holidays.length) {
                holidays = [...res.holidays].sort();
              }
              if (res && Array.isArray(res.examSchedules) && res.examSchedules.length) {
                const kept = parsedExamSchedules.filter((x) => !/^cal_(prac|end)_/.test(x.id || ''));
                parsedExamSchedules = [...kept, ...res.examSchedules];
              }
              const exCnt = (res && res.examSchedules) ? res.examSchedules.length : 0;
              statusText = (res && res.holidays && res.holidays.length)
                ? `PDF parsed (${res.mode}) ✓ ${res.holidays.length} holidays, ${exCnt} exam blocks detected`
                : 'PDF saved offline ✓ Verify sem dates & holidays below.';
              draw();
            } else {
              statusText = 'Scanning Academic Calendar photo for holidays…';
              draw();
              const res = await S.scanAcademicCalendarPhoto(file, (msg) => { statusText = msg; });
              if (res.semesterStart) semStart = res.semesterStart;
              if (res.semesterEnd) semEnd = res.semesterEnd;
              const merged = new Set([...holidays, ...(res.holidays || [])]);
              holidays = Array.from(merged).sort();
              statusText = (res.holidays && res.holidays.length)
                ? `Saved offline & detected ${res.holidays.length} date(s) ✓ Verify below`
                : 'Photo saved offline ✓ Add holidays manually below.';
              draw();
            }
          } catch (err) {
            statusText = 'Saved offline — please verify dates below.';
            draw();
          }
        };
        inp.click();
      };


      document.getElementById('acSaveAllBtn').onclick = async () => {
        semStart = document.getElementById('acSemStart').value || semStart;
        semEnd = document.getElementById('acSemEnd').value || semEnd;
        if (!isValidISODateStr(semStart) || !isValidISODateStr(semEnd)) { toast('Enter valid semester dates'); return; }
        if (semEnd < semStart) { toast('Semester End cannot be before Start'); return; }
        state.settings.semesterStart = semStart;
        state.settings.semesterEnd = semEnd;
        state.settings.holidays = [...holidays].sort();
        state.settings.examSchedules = parsedExamSchedules;
        await E.setSetting('semesterStart', semStart);
        await E.setSetting('semesterEnd', semEnd);
        await E.setSetting('holidays', state.settings.holidays);
        await E.setSetting('examSchedules', parsedExamSchedules);
        closeModal();
        render();
        toast(`Academic Calendar saved (${holidays.length} holidays, ${parsedExamSchedules.length} exam blocks) ✓`);
      };
    }
    draw();
  }

  /* ---- Global UX: install prompt, Escape/back, hash routing, date rollover ---- */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (state.tab === 'profile' && state.settings.onboardingComplete) renderProfile();
  });
  window.addEventListener('appinstalled', () => { deferredInstallPrompt = null; toast('bnkbud installed ✓'); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalBackdrop.classList.contains('open')) closeModal();
  });
  window.addEventListener('popstate', () => {
    if (suppressPopClose) { suppressPopClose = false; return; }
    if (modalBackdrop.classList.contains('open')) { closeModal(true); return; }
    const hash = (location.hash || '').replace('#', '');
    if (['today', 'routine', 'bunk', 'syllabus', 'exams', 'profile'].includes(hash) && hash !== state.tab) {
      state.tab = hash; render();
    }
  });
  window.addEventListener('hashchange', () => {
    if ((location.hash || '').includes('#share=')) return;
    const hash = (location.hash || '').replace('#', '');
    if (['today', 'routine', 'bunk', 'syllabus', 'exams', 'profile'].includes(hash) && hash !== state.tab && state.settings.onboardingComplete) {
      state.tab = hash; render();
    }
  });
  function updateNextClassCountdown() {
    const el = document.getElementById('nextClassCountdown');
    if (!el) return;
    const now = new Date();
    const nowMins = now.getHours() * 60 + now.getMinutes();
    if (el.dataset.date === state.todayISO && el.dataset.start) {
      const diff = E.toMins(el.dataset.start) - nowMins;
      if (diff > 0) el.textContent = diff >= 60 ? `In ${Math.floor(diff / 60)}h ${diff % 60}m` : `In ${diff} min`;
      else if (el.dataset.end && E.toMins(el.dataset.end) > nowMins) el.textContent = 'Live now';
    }
  }
  async function checkDateRollover() {
    const nowISO = E.formatDateISO(new Date());
    if (nowISO !== state.todayISO) {
      state.todayISO = nowISO;
      state.routineWeekAnchor = nowISO;
      state.calSelectedDate = nowISO;
      state.calYear = new Date().getFullYear();
      state.calMonth = new Date().getMonth();
      await loadAllData();
      render();
      toast('New day — today\'s classes ready ✓');
      return;
    }
    updateNextClassCountdown();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) checkDateRollover();
  });
  setInterval(checkDateRollover, 60000);


  /* ================================================================
     v3.1.0 MODALS: Policies, Group Compare, CGPA/Internals/Backlogs,
     PYQ Vault, Study Planner, OCR Aliases, Semester Archive, PIN Lock
     ================================================================ */

  function hashPinLocal(pin) {
    let h = 2166136261;
    const s = 'bnkbud_v28_' + String(pin || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return 'p_' + (h >>> 0).toString(16);
  }

  function showPinLockGate() {
    return new Promise((resolve) => {
      const expected = state.settings && state.settings.pinHash;
      if (!expected) { resolve(true); return; }
      try {
        if (sessionStorage.getItem('bnk_unlocked') === expected) { resolve(true); return; }
      } catch (_) {}
      const overlay = document.createElement('div');
      overlay.id = 'bnkPinOverlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:var(--paper,#f8f5ef);color:var(--ink,#18181b);display:flex;align-items:center;justify-content:center;padding:20px;';
      overlay.innerHTML = `
        <div class="sketch-card" style="width:100%;max-width:320px;text-align:center;padding:22px 18px">
          <div style="font-family:var(--font-sketch);font-size:28px;font-weight:700;margin-bottom:4px">bnkbud Locked</div>
          <div class="sub-caption" style="margin-bottom:12px">Enter your 4-digit PIN</div>
          <input class="input num" id="bnkPinInput" type="password" inputmode="numeric" maxlength="4" placeholder="••••" style="text-align:center;font-size:24px;letter-spacing:10px;margin-bottom:10px" />
          <div id="bnkPinErr" class="sub-caption" style="color:#b91c1c;min-height:16px;margin-bottom:8px"></div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="bnkPinUnlockBtn" type="button">Unlock</button>
        </div>
      `;
      document.body.appendChild(overlay);
      const inp = overlay.querySelector('#bnkPinInput');
      const err = overlay.querySelector('#bnkPinErr');
      const btn = overlay.querySelector('#bnkPinUnlockBtn');
      const tryUnlock = () => {
        const val = (inp.value || '').trim();
        if (hashPinLocal(val) === expected) {
          try { sessionStorage.setItem('bnk_unlocked', expected); } catch (_) {}
          overlay.remove();
          resolve(true);
        } else {
          err.textContent = 'Wrong PIN — try again';
          inp.value = '';
          inp.focus();
        }
      };
      btn.onclick = tryUnlock;
      inp.onkeydown = (e) => { if (e.key === 'Enter') tryUnlock(); };
      setTimeout(() => inp.focus(), 50);
    });
  }

  function openPoliciesModal() {
    const subs = [...new Map((state.routine || []).filter((s) => s && !isBreakSub(s) && s.type !== 'optional').map((s) => [s.subjectId, s.subjectName || s.subjectId])).entries()];
    const curTargets = Object.assign({}, state.settings.subjectTargets || {});
    const condPct = state.settings.condonationPct != null ? state.settings.condonationPct : 65;

    openModal('Targets & College Policy', `
      <div class="sub-caption" style="margin-bottom:10px">Set custom attendance targets per subject and medical condonation threshold.</div>
      <div class="field">
        <label for="polCondPct">Medical / Condonation Min % (0 = off)</label>
        <input class="input num" id="polCondPct" type="number" min="0" max="90" value="${esc(condPct)}" />
      </div>
      <div style="font-weight:700;font-size:13px;margin:10px 0 6px">Per-Subject Target % (blank = global ${esc(state.settings.targetPct || 75)}%)</div>
      <div style="display:flex;flex-direction:column;gap:6px;max-height:240px;overflow:auto">
        ${subs.length ? subs.map(([sid, sname]) => `
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 8px;border:1.5px solid var(--ink);border-radius:8px">
            <span style="font-size:13px;font-weight:700">${esc(sname)}</span>
            <input class="input num" data-sub-target="${esc(sid)}" type="number" min="50" max="100" placeholder="${esc(state.settings.targetPct || 75)}" value="${curTargets[sid] != null ? esc(curTargets[sid]) : ''}" style="width:78px;height:30px;text-align:center" />
          </div>
        `).join('') : '<div class="sub-caption">No regular subjects found.</div>'}
      </div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="polSaveBtn" type="button" style="margin-top:12px">Save Policies</button>
    `);

    document.getElementById('polSaveBtn').onclick = async () => {
      const cVal = Math.max(0, Math.min(90, Number(document.getElementById('polCondPct').value) || 0));
      const nextTargets = {};
      document.querySelectorAll('[data-sub-target]').forEach((inp) => {
        const raw = (inp.value || '').trim();
        if (raw) {
          const n = Math.max(50, Math.min(100, Number(raw)));
          if (Number.isFinite(n)) nextTargets[inp.dataset.subTarget] = n;
        }
      });
      state.settings.condonationPct = cVal;
      state.settings.subjectTargets = nextTargets;
      await E.setSetting('condonationPct', cVal);
      await E.setSetting('subjectTargets', nextTargets);
      closeModal();
      toast('Policies & targets saved ✓');
      render();
    };
  }

  function openGroupCompareModal() {
    const friends = getCompareFriends();
    if (!friends.length) {
      toast('Scan at least 1 friend\'s QR first');
      return;
    }
    const days = state.settings.includeSunday ? ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] : ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    let selDay = days.includes(state.routineDay) ? state.routineDay : 'Mon';
    const selIds = new Set(friends.map((f) => f.id));

    const draw = () => {
      const picked = friends.filter((f) => selIds.has(f.id));
      const grp = E.buildGroupComparison(state.routine, picked, selDay, true);
      const freeHtml = grp.allFreeSlots.length
        ? grp.allFreeSlots.map((w) => `<div class="check-row"><strong>${esc(E.format12h(w.start))} – ${esc(E.format12h(w.end))}</strong><span class="pill-badge">${esc(w.durLabel)} ALL FREE</span></div>`).join('')
        : '<div class="sub-caption">No common free slot for everyone on this day.</div>';
      const segHtml = grp.segments.map((sg) => `
        <div style="padding:6px 8px;border:1.5px solid var(--ink);border-radius:8px;margin-bottom:5px;${sg.allFree ? 'background:rgba(0,0,0,0.06)' : ''}">
          <div style="display:flex;justify-content:space-between;font-size:12.5px">
            <strong>${esc(E.format12h(sg.start))} – ${esc(E.format12h(sg.end))}</strong>
            <span>${sg.allFree ? 'ALL FREE' : `${sg.free.length}/${grp.memberCount} free`}</span>
          </div>
          ${sg.busy.length ? `<div class="sub-caption" style="font-size:11px">Busy: ${sg.busy.map((b) => `${esc(b.name)} (${esc(b.subjectId)})`).join(', ')}</div>` : ''}
        </div>
      `).join('');

      openModal(`Group Free Time (${picked.length + 1} people)`, `
        <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">
          ${friends.map((f) => `<button class="sketch-btn sketch-btn-sm ${selIds.has(f.id) ? 'sketch-btn-dark' : ''}" data-grp-fid="${esc(f.id)}" type="button">${esc(f.name)}</button>`).join('')}
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:10px">
          ${days.map((d) => `<button class="sketch-btn sketch-btn-sm ${d === selDay ? 'sketch-btn-dark' : ''}" data-grp-day="${d}" type="button" style="height:26px;padding:0 8px;font-size:11.5px">${d}</button>`).join('')}
        </div>
        <div style="font-weight:700;font-size:13px;margin-bottom:4px">Common Free Windows (${esc(selDay)})</div>
        <div style="margin-bottom:10px">${freeHtml}</div>
        <details>
          <summary class="sub-caption" style="cursor:pointer;font-weight:700;margin-bottom:6px">Full Timeline (${grp.segments.length} blocks)</summary>
          <div style="max-height:200px;overflow:auto">${segHtml || '<div class="sub-caption">No classes on this day.</div>'}</div>
        </details>
      `);
      document.querySelectorAll('[data-grp-fid]').forEach((b) => {
        b.onclick = () => {
          const id = b.dataset.grpFid;
          if (selIds.has(id) && selIds.size > 1) selIds.delete(id);
          else selIds.add(id);
          draw();
        };
      });
      document.querySelectorAll('[data-grp-day]').forEach((b) => {
        b.onclick = () => { selDay = b.dataset.grpDay; draw(); };
      });
    };
    draw();
  }

  function openGpaInternalsModal() {
    const rec = Object.assign({ semesters: [], internals: [], backlogs: [] }, state.settings.gpaRecords || {});
    let subTab = 'gpa';

    const saveRec = async () => {
      state.settings.gpaRecords = rec;
      await E.setSetting('gpaRecords', rec);
    };

    const draw = () => {
      const totalCr = rec.semesters.reduce((a, x) => a + (Number(x.credits) || 0), 0);
      const weighted = rec.semesters.reduce((a, x) => a + (Number(x.credits) || 0) * (Number(x.sgpa) || 0), 0);
      const cgpa = totalCr > 0 ? (weighted / totalCr).toFixed(2) : '—';

      let body = `
        <div class="seg-control" style="margin-bottom:10px">
          <button class="seg-btn ${subTab === 'gpa' ? 'active' : ''}" data-gpatab="gpa" type="button" style="font-size:12px">CGPA (${cgpa})</button>
          <button class="seg-btn ${subTab === 'int' ? 'active' : ''}" data-gpatab="int" type="button" style="font-size:12px">Internals (${rec.internals.length})</button>
          <button class="seg-btn ${subTab === 'bl' ? 'active' : ''}" data-gpatab="bl" type="button" style="font-size:12px">Backlogs (${rec.backlogs.filter((b) => b.status !== 'Cleared').length})</button>
        </div>
      `;

      if (subTab === 'gpa') {
        body += `
          <div class="sketch-card sketch-card-tight" style="text-align:center;margin-bottom:8px">
            <div style="font-size:11px;opacity:.7">Cumulative CGPA</div>
            <div class="num" style="font-size:28px;font-weight:800">${cgpa}</div>
            <div class="sub-caption">Total Credits: ${totalCr}</div>
          </div>
          <div style="display:flex;flex-direction:column;gap:5px;max-height:160px;overflow:auto;margin-bottom:8px">
            ${rec.semesters.length ? rec.semesters.map((s, idx) => `
              <div class="check-row">
                <div><strong>${esc(s.label)}</strong> <span class="sub-caption num">SGPA ${esc(s.sgpa)} • ${esc(s.credits)} cr</span></div>
                <button class="sketch-btn sketch-btn-sm" data-del-sem="${idx}" type="button" style="height:24px;font-size:11px">×</button>
              </div>
            `).join('') : '<div class="sub-caption">No semester SGPA added yet.</div>'}
          </div>
          <div class="form-row">
            <input class="input" id="gpaSemLbl" placeholder="Sem 3" />
            <input class="input num" id="gpaSemVal" type="number" step="0.01" min="0" max="10" placeholder="SGPA (8.5)" />
            <input class="input num" id="gpaSemCr" type="number" min="1" max="40" placeholder="Credits (22)" />
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="gpaAddSemBtn" type="button" style="margin-top:6px">+ Add Semester SGPA</button>
          <div style="margin-top:10px;padding-top:8px;border-top:1.5px dashed var(--ink)">
            <div style="font-weight:700;font-size:12.5px;margin-bottom:5px">Grade Prediction (Required Next SGPA)</div>
            <div class="form-row" style="margin-bottom:5px">
              <select class="input" id="predScaleSel" style="max-width:128px">
                <option value="10" ${(Number(state.settings.gradeScale || 10) === 10) ? 'selected' : ''}>10.0 Scale</option>
                <option value="4" ${(Number(state.settings.gradeScale) === 4) ? 'selected' : ''}>4.0 Scale</option>
                <option value="100" ${(Number(state.settings.gradeScale) === 100) ? 'selected' : ''}>100% Scale</option>
              </select>
              <input class="input num" id="predTargetCgpa" type="number" step="0.01" min="0" max="100" placeholder="Target" />
              <input class="input num" id="predNextCr" type="number" min="1" max="40" value="22" placeholder="Next Cr" />
              <button class="sketch-btn sketch-btn-sm" id="predCalcBtn" type="button">Check</button>
            </div>
            <div id="predOut" class="sub-caption num" style="margin-top:5px;font-weight:700"></div>
          </div>
        `;
      } else if (subTab === 'int') {
        body += `
          <div style="display:flex;flex-direction:column;gap:5px;max-height:180px;overflow:auto;margin-bottom:8px">
            ${rec.internals.length ? rec.internals.map((it, idx) => `
              <div class="check-row">
                <div><strong>${esc(it.subject)}</strong> <span class="sub-caption num">${esc(it.exam)}: ${esc(it.scored)}/${esc(it.max)}</span></div>
                <button class="sketch-btn sketch-btn-sm" data-del-int="${idx}" type="button" style="height:24px;font-size:11px">×</button>
              </div>
            `).join('') : '<div class="sub-caption">No internal marks added yet.</div>'}
          </div>
          <div class="form-row">
            <input class="input" id="intSub" placeholder="Subject (OS)" />
            <input class="input" id="intExam" placeholder="UT1 / CIE" />
          </div>
          <div class="form-row" style="margin-top:6px">
            <input class="input num" id="intScored" type="number" placeholder="Scored (18)" />
            <input class="input num" id="intMax" type="number" placeholder="Max (20)" />
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="intAddBtn" type="button" style="margin-top:6px">+ Add Marks</button>
        `;
      } else {
        body += `
          <div style="display:flex;flex-direction:column;gap:5px;max-height:180px;overflow:auto;margin-bottom:8px">
            ${rec.backlogs.length ? rec.backlogs.map((bl, idx) => `
              <div class="check-row">
                <div><strong>${esc(bl.subject)}</strong> <span class="sub-caption">${esc(bl.sem || '')} • ${esc(bl.status)}</span></div>
                <div style="display:flex;gap:4px">
                  <button class="sketch-btn sketch-btn-sm" data-tog-bl="${idx}" type="button" style="height:24px;font-size:11px">${bl.status === 'Cleared' ? 'Reopen' : 'Cleared'}</button>
                  <button class="sketch-btn sketch-btn-sm" data-del-bl="${idx}" type="button" style="height:24px;font-size:11px">×</button>
                </div>
              </div>
            `).join('') : '<div class="sub-caption">Zero backlogs — all clear.</div>'}
          </div>
          <div class="form-row">
            <input class="input" id="blSub" placeholder="Subject name" />
            <input class="input" id="blSem" placeholder="Sem (e.g. Sem 2)" />
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="blAddBtn" type="button" style="margin-top:6px">+ Add Backlog</button>
        `;
      }

      openModal('CGPA, Internals & Backlogs', body);
      document.querySelectorAll('[data-gpatab]').forEach((b) => { b.onclick = () => { subTab = b.dataset.gpatab; draw(); }; });

      const predBtn = document.getElementById('predCalcBtn');
      if (predBtn) predBtn.onclick = () => {
        const scale = Number(document.getElementById('predScaleSel')?.value || 10);
        state.settings.gradeScale = scale;
        E.setSetting('gradeScale', scale).catch(() => {});
        const tgt = Number(document.getElementById('predTargetCgpa').value);
        const cr = Number(document.getElementById('predNextCr').value) || 22;
        const r = E.predictRequiredSGPA(rec.semesters, tgt, cr, scale);
        const out = document.getElementById('predOut');
        if (!out) return;
        if (r.requiredSGPA == null) { out.textContent = 'Enter target CGPA'; return; }
        out.textContent = r.alreadyMet
          ? 'Target already achieved!'
          : r.achievable
            ? `Need at least ${r.requiredSGPA} SGPA next sem (${cr} cr).`
            : `Not possible in 1 sem (${r.requiredSGPA} > 10.0 needed).`;
      };
      const addSem = document.getElementById('gpaAddSemBtn');
      if (addSem) addSem.onclick = async () => {
        const label = (document.getElementById('gpaSemLbl').value || '').trim() || `Sem ${rec.semesters.length + 1}`;
        const sgpa = Number(document.getElementById('gpaSemVal').value);
        const credits = Number(document.getElementById('gpaSemCr').value) || 20;
        if (!Number.isFinite(sgpa) || sgpa < 0 || sgpa > 10) { toast('SGPA must be between 0 and 10'); return; }
        rec.semesters.push({ label, sgpa, credits });
        await saveRec(); draw();
      };
      document.querySelectorAll('[data-del-sem]').forEach((b) => {
        b.onclick = async () => { rec.semesters.splice(Number(b.dataset.delSem), 1); await saveRec(); draw(); };
      });

      const addInt = document.getElementById('intAddBtn');
      if (addInt) addInt.onclick = async () => {
        const subject = (document.getElementById('intSub').value || '').trim();
        const exam = (document.getElementById('intExam').value || '').trim() || 'Internal';
        const scored = Number(document.getElementById('intScored').value);
        const max = Number(document.getElementById('intMax').value) || 20;
        if (!subject || !Number.isFinite(scored)) { toast('Enter subject and marks'); return; }
        rec.internals.push({ subject, exam, scored, max });
        await saveRec(); draw();
      };
      document.querySelectorAll('[data-del-int]').forEach((b) => {
        b.onclick = async () => { rec.internals.splice(Number(b.dataset.delInt), 1); await saveRec(); draw(); };
      });

      const addBl = document.getElementById('blAddBtn');
      if (addBl) addBl.onclick = async () => {
        const subject = (document.getElementById('blSub').value || '').trim();
        const sem = (document.getElementById('blSem').value || '').trim();
        if (!subject) { toast('Enter subject name'); return; }
        rec.backlogs.push({ subject, sem, status: 'Active' });
        await saveRec(); draw();
      };
      document.querySelectorAll('[data-tog-bl]').forEach((b) => {
        b.onclick = async () => {
          const item = rec.backlogs[Number(b.dataset.togBl)];
          if (item) item.status = item.status === 'Cleared' ? 'Active' : 'Cleared';
          await saveRec(); draw();
        };
      });
      document.querySelectorAll('[data-del-bl]').forEach((b) => {
        b.onclick = async () => { rec.backlogs.splice(Number(b.dataset.delBl), 1); await saveRec(); draw(); };
      });
    };
    draw();
  }

  function openPyqModal() {
    const items = [...(state.settings.pyqItems || [])];
    const save = async () => { state.settings.pyqItems = items; await E.setSetting('pyqItems', items); };
    const draw = () => {
      openModal('PYQ Vault (Previous Year Papers)', `
        <div class="sub-caption" style="margin-bottom:8px">Save subject-wise PYQs, key questions, and paper links offline.</div>
        <div style="display:flex;flex-direction:column;gap:6px;max-height:210px;overflow:auto;margin-bottom:10px">
          ${items.length ? items.map((p, idx) => `
            <div class="check-row" style="align-items:flex-start">
              <div>
                <strong>${esc(p.subject)} • ${esc(p.year || 'PYQ')}</strong>
                <div class="sub-caption" style="font-size:11.5px">${esc(p.note || '')}</div>
              </div>
              <button class="sketch-btn sketch-btn-sm" data-del-pyq="${idx}" type="button" style="height:24px;font-size:11px">×</button>
            </div>
          `).join('') : '<div class="sub-caption">No PYQ entries yet.</div>'}
        </div>
        <div class="form-row">
          <input class="input" id="pyqSub" placeholder="Subject (DBMS)" />
          <input class="input" id="pyqYear" placeholder="Year (2025 End)" />
        </div>
        <input class="input" id="pyqNote" placeholder="Key questions / paper link / notes" style="margin-top:6px" />
        <button class="sketch-btn sketch-btn-dark btn-block" id="pyqAddBtn" type="button" style="margin-top:8px">+ Save PYQ Entry</button>
      `);
      document.getElementById('pyqAddBtn').onclick = async () => {
        const subject = (document.getElementById('pyqSub').value || '').trim();
        const year = (document.getElementById('pyqYear').value || '').trim() || 'PYQ';
        const note = (document.getElementById('pyqNote').value || '').trim();
        if (!subject || !note) { toast('Enter subject and note/question'); return; }
        items.unshift({ id: 'pyq_' + Date.now(), subject, year, note });
        await save(); draw();
      };
      document.querySelectorAll('[data-del-pyq]').forEach((b) => {
        b.onclick = async () => { items.splice(Number(b.dataset.delPyq), 1); await save(); draw(); };
      });
    };
    draw();
  }

  let _studyTimerHandle = null;
  let _studyTimerSecs = 0;

  function openStudyPlanModal() {
    const plan = [...(state.settings.studyPlan || [])];
    const save = async () => { state.settings.studyPlan = plan; await E.setSetting('studyPlan', plan); };
    const draw = () => {
      const doneCnt = plan.filter((x) => x.done).length;
      openModal(`Study & Revision Planner (${doneCnt}/${plan.length})`, `
        <div style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow:auto;margin-bottom:10px">
          ${plan.length ? plan.map((it, idx) => `
            <div class="check-row">
              <label style="display:flex;align-items:center;gap:8px;cursor:pointer;flex:1">
                <input type="checkbox" data-tog-sp="${idx}" ${it.done ? 'checked' : ''} />
                <span style="${it.done ? 'text-decoration:line-through;opacity:.6' : ''}">
                  <strong>${esc(it.subject)}</strong>: ${esc(it.topic)}
                  ${it.date ? `<span class="sub-caption"> (${esc(it.date)})</span>` : ''}
                </span>
              </label>
              <button class="sketch-btn sketch-btn-sm" data-del-sp="${idx}" type="button" style="height:24px;font-size:11px">×</button>
            </div>
          `).join('') : '<div class="sub-caption">Revision plan is empty — add a topic below.</div>'}
        </div>
        <div class="form-row">
          <input class="input" id="spSub" placeholder="Subject (OS)" />
          <input class="input" id="spDate" type="date" value="${esc(state.todayISO)}" />
        </div>
        <input class="input" id="spTopic" placeholder="Topic (Deadlocks + Unit 2 PYQs)" style="margin-top:6px" />
        <button class="sketch-btn sketch-btn-dark btn-block" id="spAddBtn" type="button" style="margin-top:8px">+ Add Study Task (Spaced Rev)</button>
        <div style="margin-top:10px;padding-top:8px;border-top:1.5px dashed var(--ink)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <strong style="font-size:13px">Study Timer &amp; Hours</strong>
            <span class="num" id="spTimerDisp" style="font-weight:800;font-size:15px">${String(Math.floor(_studyTimerSecs / 60)).padStart(2, '0')}:${String(_studyTimerSecs % 60).padStart(2, '0')}</span>
          </div>
          <div class="form-row">
            <input class="input" id="spLogSub" placeholder="Subject (OS)" />
            <input class="input num" id="spLogMins" type="number" min="1" max="600" placeholder="Mins (45)" />
          </div>
          <div class="form-row" style="margin-top:6px">
            <button class="sketch-btn sketch-btn-sm" id="spTimerToggleBtn" type="button">${_studyTimerHandle ? 'Pause' : 'Start Timer'}</button>
            <button class="sketch-btn sketch-btn-dark sketch-btn-sm" id="spLogSaveBtn" type="button">Log Study Time</button>
          </div>
          ${(() => {
            const logs = state.settings.studyLogs || [];
            const totals = {};
            for (const l of logs) totals[l.subject] = (totals[l.subject] || 0) + (Number(l.mins) || 0);
            const entries = Object.entries(totals).sort((a, b) => b[1] - a[1]);
            if (!entries.length) return '<div class="sub-caption" style="margin-top:5px">No study hours logged yet.</div>';
            const maxM = Math.max(...entries.map((e) => e[1]), 1);
            return '<div style="margin-top:6px;display:flex;flex-direction:column;gap:4px">' + entries.slice(0, 5).map(([sub, m]) => `
              <div style="font-size:11.5px">
                <div style="display:flex;justify-content:space-between"><span>${esc(sub)}</span><span class="num"><strong>${(m / 60).toFixed(1)}h</strong> (${m}m)</span></div>
                <div style="height:6px;border:1px solid var(--ink);border-radius:3px"><div style="height:100%;width:${Math.round((m / maxM) * 100)}%;background:var(--ink)"></div></div>
              </div>
            `).join('') + '</div>';
          })()}
        </div>
      `);
      document.getElementById('spAddBtn').onclick = async () => {
        const subject = (document.getElementById('spSub').value || '').trim();
        const topic = (document.getElementById('spTopic').value || '').trim();
        const date = (document.getElementById('spDate').value || '').trim();
        if (!subject || !topic) { toast('Enter subject and topic'); return; }
        plan.push({ id: 'sp_' + Date.now(), subject, topic, date, done: false });
        await save(); draw();
      };
      document.querySelectorAll('[data-tog-sp]').forEach((cb) => {
        cb.onchange = async () => {
          const item = plan[Number(cb.dataset.togSp)];
          item.done = cb.checked;
          if (cb.checked && typeof E.nextSpacedReviewISO === 'function') {
            item.stage = (Number(item.stage) || 0) + 1;
            item.nextReview = E.nextSpacedReviewISO(item.stage, state.todayISO);
            toast(`Next spaced review: ${item.nextReview}`);
          }
          await save(); draw();
        };
      });
      const tBtn = document.getElementById('spTimerToggleBtn');
      if (tBtn) tBtn.onclick = () => {
        if (_studyTimerHandle) {
          clearInterval(_studyTimerHandle);
          _studyTimerHandle = null;
          tBtn.textContent = 'Start Timer';
        } else {
          _studyTimerHandle = setInterval(() => {
            _studyTimerSecs++;
            const d = document.getElementById('spTimerDisp');
            if (d) d.textContent = `${String(Math.floor(_studyTimerSecs / 60)).padStart(2, '0')}:${String(_studyTimerSecs % 60).padStart(2, '0')}`;
          }, 1000);
          tBtn.textContent = 'Pause';
        }
      };
      const logBtn = document.getElementById('spLogSaveBtn');
      if (logBtn) logBtn.onclick = async () => {
        const sub = (document.getElementById('spLogSub').value || '').trim();
        let mins = Number(document.getElementById('spLogMins').value);
        if (!mins && _studyTimerSecs >= 30) mins = Math.max(1, Math.round(_studyTimerSecs / 60));
        if (!sub || !mins) { toast('Enter subject and minutes (or run timer)'); return; }
        const logs = [...(state.settings.studyLogs || []), { subject: sub, mins, date: state.todayISO }];
        state.settings.studyLogs = logs;
        await E.setSetting('studyLogs', logs);
        if (_studyTimerHandle) { clearInterval(_studyTimerHandle); _studyTimerHandle = null; }
        _studyTimerSecs = 0;
        toast(`${sub}: ${mins} mins logged ✓`);
        draw();
      };
      document.querySelectorAll('[data-del-sp]').forEach((b) => {
        b.onclick = async () => { plan.splice(Number(b.dataset.delSp), 1); await save(); draw(); };
      });
    };
    draw();
  }

  function openOcrAliasesModal() {
    const aliases = Object.assign({}, state.settings.ocrAliases || {});
    const save = async () => {
      state.settings.ocrAliases = aliases;
      await E.setSetting('ocrAliases', aliases);
      try { localStorage.setItem('bnkbud_ocr_aliases', JSON.stringify(aliases)); } catch (_) {}
    };
    const draw = () => {
      const entries = Object.entries(aliases);
      openModal('Learned OCR Aliases', `
        <div class="sub-caption" style="margin-bottom:8px">Save OCR correction rules (e.g. <b>D8MS</b> → <b>DBMS</b>) to auto-fix future scans.</div>
        <div style="display:flex;flex-direction:column;gap:5px;max-height:190px;overflow:auto;margin-bottom:10px">
          ${entries.length ? entries.map(([k, v]) => `
            <div class="check-row">
              <span><strong>${esc(k)}</strong> → <strong>${esc(v)}</strong></span>
              <button class="sketch-btn sketch-btn-sm" data-del-al="${esc(k)}" type="button" style="height:24px;font-size:11px">×</button>
            </div>
          `).join('') : '<div class="sub-caption">No custom OCR aliases saved yet.</div>'}
        </div>
        <div class="form-row">
          <input class="input" id="alFrom" placeholder="OCR text (e.g. O0S)" />
          <input class="input" id="alTo" placeholder="Clean name (OS)" />
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="alAddBtn" type="button" style="margin-top:8px">+ Save OCR Alias</button>
      `);
      document.getElementById('alAddBtn').onclick = async () => {
        const from = (document.getElementById('alFrom').value || '').trim().toLowerCase();
        const to = (document.getElementById('alTo').value || '').trim();
        if (!from || !to) { toast('Dono fields bharo'); return; }
        aliases[from] = to;
        await save(); draw(); renderProfile();
      };
      document.querySelectorAll('[data-del-al]').forEach((b) => {
        b.onclick = async () => { delete aliases[b.dataset.delAl]; await save(); draw(); renderProfile(); };
      });
    };
    draw();
  }

  function openSemesterArchiveModal() {
    const list = [...(state.settings.semesterArchives || [])];
    const save = async () => { state.settings.semesterArchives = list; await E.setSetting('semesterArchives', list); };
    const draw = () => {
      openModal('Multi-Semester Manager', `
        <div class="sub-caption" style="margin-bottom:8px">Save, rename, or switch full semester snapshots (routine, attendance, syllabus &amp; exams).</div>
        <div style="display:flex;flex-direction:column;gap:6px;max-height:210px;overflow:auto;margin-bottom:10px">
          ${list.length ? list.map((ar, idx) => `
            <div style="padding:7px 9px;border:1.5px solid var(--ink);border-radius:10px;display:flex;flex-direction:column;gap:5px">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                <div>
                  <strong>${esc(ar.label)}</strong>
                  <div class="sub-caption num">${esc(ar.savedOn)} • ${esc(ar.overallPct)} • ${ar.classesCount} slots</div>
                </div>
                <button class="sketch-btn sketch-btn-sm" data-del-ar="${idx}" type="button" style="height:24px;font-size:11px">×</button>
              </div>
              <div class="form-row">
                <button class="sketch-btn sketch-btn-sm" data-ren-ar="${idx}" type="button" style="height:28px;font-size:11.5px">Rename</button>
                ${Array.isArray(ar.routine) ? `<button class="sketch-btn sketch-btn-dark sketch-btn-sm" data-rest-ar="${idx}" type="button" style="height:28px;font-size:11.5px">Switch / Restore</button>` : '<span class="sub-caption" style="font-size:10.5px">Summary-only snapshot</span>'}
              </div>
            </div>
          `).join('') : '<div class="sub-caption">No saved semesters yet.</div>'}
        </div>
        <input class="input" id="semArLabel" placeholder="Semester label (e.g. Sem 5 — Winter 2026)" />
        <button class="sketch-btn sketch-btn-dark btn-block" id="semArSaveBtn" type="button" style="margin-top:8px">Save Complete Semester Snapshot</button>
      `);
      const semArSaveBtn = document.getElementById('semArSaveBtn');
      if (semArSaveBtn) {
        semArSaveBtn.onclick = async () => {
          const runSave = async () => {
            const label = (document.getElementById('semArLabel').value || '').trim() || `Semester (${state.todayISO})`;
            const snap = await E.captureFullSemesterSnapshot(label);
            list.unshift(snap);
            await save();
          };
          if (window.BnkMotion) {
            await window.BnkMotion.morphButtonToProgress(semArSaveBtn, runSave);
          } else {
            await runSave();
          }
          toast('Full semester snapshot saved ✓');
          draw(); renderProfile();
        };
      }
      document.querySelectorAll('[data-ren-ar]').forEach((b) => {
        b.onclick = async () => {
          const idx = Number(b.dataset.renAr);
          const next = (prompt('New semester name:', list[idx].label) || '').trim();
          if (!next) return;
          list[idx].label = next;
          await save(); draw();
        };
      });
      document.querySelectorAll('[data-rest-ar]').forEach((b) => {
        b.onclick = async () => {
          const idx = Number(b.dataset.restAr);
          const target = list[idx];
          if (!confirm(`Switch to "${target.label}"? Current semester will auto-save first.`)) return;
          const autoSnap = await E.captureFullSemesterSnapshot(`Auto-saved (${state.todayISO})`);
          list.unshift(autoSnap);
          await save();
          await E.restoreFullSemesterSnapshot(target);
          await loadAllData();
          closeModal();
          toast(`Switched to "${target.label}" ✓`);
          render();
        };
      });
      document.querySelectorAll('[data-del-ar]').forEach((b) => {
        b.onclick = async () => {
          if (!confirm('Delete this semester archive?')) return;
          list.splice(Number(b.dataset.delAr), 1);
          await save(); draw(); renderProfile();
        };
      });
    };
    draw();
  }

  function openDateOverrideModal() {
    let ovDate = state.todayISO;
    const draw = () => {
      const ovAll = Object.assign({}, state.settings.dateOverrides || {});
      const cur = Object.assign({ cancelSlotIds: [], substitutes: [], extras: [] }, ovAll[ovDate] || {});
      const dayName = E.getDayName(ovDate);
      const daySlots = (state.routine || []).filter((s) => s && s.day === dayName && !isBreakSub(s));

      openModal('Extra / Substitute Class & Date Override', `
        <div class="field" style="margin-bottom:8px">
          <label>Select Date (${esc(dayName)})</label>
          <input class="input num" id="ovDateInp" type="date" value="${esc(ovDate)}" />
        </div>
        <div style="font-weight:700;font-size:12.5px;margin-bottom:4px">Add Extra Lecture on ${esc(ovDate)}</div>
        <div class="form-row">
          <input class="input" id="ovExSub" placeholder="Subject (OS)" />
          <select class="select" id="ovExType"><option value="theory">Theory</option><option value="lab">Lab</option></select>
        </div>
        <div class="form-row" style="margin-top:6px">
          <input class="input num" id="ovExStart" type="time" value="16:00" />
          <input class="input num" id="ovExEnd" type="time" value="17:00" />
        </div>
        <button class="sketch-btn sketch-btn-dark btn-block" id="ovAddExBtn" type="button" style="margin-top:6px">+ Add Extra Class</button>
        ${cur.extras.length ? `
          <div style="margin-top:8px">
            <div style="font-weight:700;font-size:12px">Extra Classes (${cur.extras.length})</div>
            ${cur.extras.map((ex, idx) => `<div class="check-row"><span><strong>${esc(ex.subjectId)}</strong> (${esc(ex.start)}–${esc(ex.end)})</span><button class="sketch-btn sketch-btn-sm" data-del-ex="${idx}" type="button" style="height:24px;font-size:11px">×</button></div>`).join('')}
          </div>
        ` : ''}
        <div style="font-weight:700;font-size:12.5px;margin:10px 0 4px">Cancel or Substitute Regular Slots (${esc(dayName)})</div>
        <div style="display:flex;flex-direction:column;gap:5px;max-height:170px;overflow:auto">
          ${daySlots.length ? daySlots.map((sl) => {
            const isCan = cur.cancelSlotIds.includes(sl.slotId);
            const sub = cur.substitutes.find((x) => x.slotId === sl.slotId);
            return `<div class="check-row">
              <div style="font-size:12px"><strong>${esc(sub ? sub.subjectId + ' (Sub)' : sl.subjectId)}</strong> <span class="sub-caption num">${esc(sl.start)}–${esc(sl.end)}</span></div>
              <div style="display:flex;gap:4px">
                <button class="sketch-btn sketch-btn-sm" data-sub-sl="${esc(sl.slotId)}" type="button" style="height:24px;font-size:11px">Sub</button>
                <button class="sketch-btn sketch-btn-sm ${isCan ? 'sketch-btn-dark' : ''}" data-can-sl="${esc(sl.slotId)}" type="button" style="height:24px;font-size:11px">${isCan ? 'Restore' : 'Off'}</button>
              </div>
            </div>`;
          }).join('') : '<div class="sub-caption">No regular classes on this day.</div>'}
        </div>
      `);

      const saveCur = async () => {
        ovAll[ovDate] = cur;
        state.settings.dateOverrides = ovAll;
        await E.setSetting('dateOverrides', ovAll);
      };
      document.getElementById('ovDateInp').onchange = (e) => { ovDate = e.target.value || state.todayISO; draw(); };
      document.getElementById('ovAddExBtn').onclick = async () => {
        const subjectId = (document.getElementById('ovExSub').value || '').trim();
        const type = document.getElementById('ovExType').value;
        const start = document.getElementById('ovExStart').value;
        const end = document.getElementById('ovExEnd').value;
        if (!subjectId || !start || !end || end <= start) { toast('Enter subject and valid start/end time'); return; }
        cur.extras.push({ id: 'ex_' + Date.now(), subjectId, type, start, end, room: 'Extra' });
        await saveCur(); toast('Extra class added ✓'); draw(); render();
      };
      document.querySelectorAll('[data-del-ex]').forEach((b) => {
        b.onclick = async () => { cur.extras.splice(Number(b.dataset.delEx), 1); await saveCur(); draw(); render(); };
      });
      document.querySelectorAll('[data-can-sl]').forEach((b) => {
        b.onclick = async () => {
          const id = b.dataset.canSl;
          const i = cur.cancelSlotIds.indexOf(id);
          if (i >= 0) cur.cancelSlotIds.splice(i, 1); else cur.cancelSlotIds.push(id);
          await saveCur(); draw(); render();
        };
      });
      document.querySelectorAll('[data-sub-sl]').forEach((b) => {
        b.onclick = async () => {
          const id = b.dataset.subSl;
          const nextSub = (prompt('Substitute subject (blank to reset):') || '').trim();
          cur.substitutes = cur.substitutes.filter((x) => x.slotId !== id);
          if (nextSub) cur.substitutes.push({ slotId: id, subjectId: nextSub });
          await saveCur(); draw(); render();
        };
      });
    };
    draw();
  }

  function openSecureBackupModal() {
    openModal('Encrypted & Selective Backup', `
      <div class="sub-caption" style="margin-bottom:8px">Select stores to back up and optionally encrypt with a password (AES-256-GCM).</div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px;font-size:12.5px">
        ${['routine', 'attendance', 'academics', 'files', 'settings'].map((st) => `
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer"><input type="checkbox" class="sb-store" value="${st}" checked /> ${st}</label>
        `).join('')}
      </div>
      <div class="field" style="margin-bottom:10px">
        <label>Optional Encryption Password (blank = plain JSON)</label>
        <input class="input" id="sbPass" type="password" placeholder="Min 4 chars for AES-256 lock" />
      </div>
      <button class="sketch-btn sketch-btn-dark btn-block" id="sbExportBtn" type="button">Download Selective / Encrypted Backup</button>
      <div style="margin-top:12px;padding-top:10px;border-top:1.5px dashed var(--ink)">
        <div style="font-weight:700;font-size:13px;margin-bottom:6px">Restore Encrypted or Selective Backup</div>
        <input type="file" id="sbImportFile" accept=".json,application/json" style="font-size:12px;margin-bottom:8px;width:100%" />
        <button class="sketch-btn btn-block" id="sbImportBtn" type="button">Restore Selected File</button>
      </div>
    `);
    const getPicked = () => [...document.querySelectorAll('.sb-store:checked')].map((c) => c.value);
    document.getElementById('sbExportBtn').onclick = async () => {
      const stores = getPicked();
      if (!stores.length) { toast('Select at least 1 store'); return; }
      try {
        let payload = await E.exportSelectiveBackupJSON(stores);
        const pass = (document.getElementById('sbPass').value || '').trim();
        let fname = `bnkbud-backup-${state.todayISO}.json`;
        if (pass) {
          payload = await E.encryptBackupJSON(payload, pass);
          fname = `bnkbud-encrypted-${state.todayISO}.json`;
        }
        const blob = new Blob([payload], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = fname;
        a.click();
        await E.setSetting('lastBackupAt', new Date().toISOString());
        toast(pass ? 'Encrypted backup downloaded ✓' : 'Selective backup downloaded ✓');
      } catch (e) { toast(e.message || 'Backup failed'); }
    };
    document.getElementById('sbImportBtn').onclick = async () => {
      const f = document.getElementById('sbImportFile').files[0];
      if (!f) { toast('Select a Backup JSON file'); return; }
      try {
        let raw = await f.text();
        const parsed = JSON.parse(raw);
        if (parsed && parsed.bnkbudEncrypted) {
          const pass = prompt('Enter encrypted backup password:');
          if (!pass) return;
          raw = await E.decryptBackupJSON(raw, pass);
        }
        const stores = getPicked();
        if (!confirm(`Selected stores (${stores.join(', ')}) restore karein?`)) return;
        await E.importSelectiveBackupJSON(raw, stores);
        await loadAllData();
        closeModal();
        toast('Backup restored ✓');
        render();
      } catch (e) { toast('Restore failed — wrong password or invalid file'); }
    };
  }

  function openAuditLogModal() {
    const logs = [...(state.settings.auditLog || [])];
    openModal(`Attendance Audit Log (${logs.length})`, `
      <div class="sub-caption" style="margin-bottom:8px">Offline log of recent attendance edits and overrides.</div>
      <div style="display:flex;flex-direction:column;gap:5px;max-height:280px;overflow:auto">
        ${logs.length ? logs.slice(0, 60).map((l) => `
          <div style="padding:6px 8px;border:1.2px solid var(--ink);border-radius:8px;font-size:12px">
            <strong>${esc(l.subjectId)}</strong> • ${esc(l.date)} • ${esc(l.fromStatus || 'none')} → <strong>${esc(l.toStatus)}</strong>
            <div class="sub-caption" style="font-size:10.5px">${esc(l.ts || '')}</div>
          </div>
        `).join('') : '<div class="sub-caption">No audit entries yet.</div>'}
      </div>
    `);
  }

  function openAcademicPdfReport() {
    const s = state.settings;
    const sum = E.calcAttendanceSummary(state.routine, state.attendance, s);
    const rec = Object.assign({ semesters: [], internals: [], backlogs: [] }, s.gpaRecords || {});
    const totalCr = rec.semesters.reduce((a, x) => a + (Number(x.credits) || 0), 0);
    const weighted = rec.semesters.reduce((a, x) => a + (Number(x.credits) || 0) * (Number(x.sgpa) || 0), 0);
    const cgpa = totalCr > 0 ? (weighted / totalCr).toFixed(2) : '—';
    const studyMins = (s.studyLogs || []).reduce((a, x) => a + (Number(x.mins) || 0), 0);

    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>bnkbud Academic Report</title>
    <style>body{font-family:system-ui,sans-serif;max-width:760px;margin:24px auto;color:#111;line-height:1.45}h1,h2{border-bottom:2px solid #111;padding-bottom:4px}table{width:100%;border-collapse:collapse;margin:10px 0 18px}th,td{border:1px solid #111;padding:6px 8px;text-align:left;font-size:13px}.meta{font-size:13px;color:#444;margin-bottom:14px}@media print{button{display:none}}</style></head>
    <body>
      <button onclick="window.print()" style="padding:8px 14px;border:2px solid #111;background:#111;color:#fff;cursor:pointer;float:right">Print / Save as PDF</button>
      <h1>bnkbud Academic Report</h1>
      <div class="meta"><strong>${esc(s.studentName || 'Student')}</strong> • ${esc(s.className || '')} ${esc(s.division || '')} • ${esc(s.college || '')} • Generated ${esc(state.todayISO)}</div>
      <h2>Attendance Summary</h2>
      <p>Overall: <strong>${sum.overall.C > 0 ? sum.overall.pct.toFixed(1) + '%' : '0/0'}</strong> (${sum.overall.A}/${sum.overall.C}) • Target: ${esc(s.targetPct || 75)}% • Safe Now: ${sum.overall.safeBunks} • Sem Left: ${sum.overall.semSafeBunks}</p>
      <table><tr><th>Subject</th><th>Done</th><th>%</th><th>Target</th><th>Safe Now</th><th>Sem Left</th></tr>
      ${sum.subjects.map((sb) => `<tr><td>${esc(sb.subjectName)}</td><td>${sb.A}/${sb.C}</td><td>${sb.C > 0 ? sb.pct.toFixed(1) + '%' : '—'}</td><td>${sb.effectiveTarget || s.targetPct}%</td><td>${sb.safeBunks}</td><td>${sb.semSafeBunks}</td></tr>`).join('')}
      </table>
      <h2>CGPA, Internals &amp; Backlogs</h2>
      <p>Cumulative CGPA: <strong>${cgpa}</strong> (${totalCr} credits) • Total Study Logged: <strong>${(studyMins / 60).toFixed(1)} hrs</strong> • Active Backlogs: <strong>${rec.backlogs.filter((b) => b.status !== 'Cleared').length}</strong></p>
      ${rec.internals.length ? `<table><tr><th>Subject</th><th>Exam</th><th>Score</th></tr>${rec.internals.map((it) => `<tr><td>${esc(it.subject)}</td><td>${esc(it.exam)}</td><td>${esc(it.scored)}/${esc(it.max)}</td></tr>`).join('')}</table>` : ''}
    </body></html>`;
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
    else {
      const blob = new Blob([html], { type: 'text/html' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `bnkbud-academic-report-${state.todayISO}.html`;
      a.click();
      toast('Report downloaded (open & Print to PDF)');
    }
  }

  function openPinLockModal() {
    const hasPin = !!state.settings.pinHash;
    openModal('App PIN Lock (Offline)', `
      <div class="sub-caption" style="margin-bottom:10px">${hasPin ? 'PIN lock is ON. Update or remove your 4-digit PIN.' : 'Set a 4-digit local PIN to lock your data on this device.'}</div>
      <input class="input num" id="pinNewInp" type="password" inputmode="numeric" maxlength="4" placeholder="Enter 4-digit PIN" style="text-align:center;font-size:20px;letter-spacing:8px;margin-bottom:10px" />
      <button class="sketch-btn sketch-btn-dark btn-block" id="pinSaveBtn" type="button">${hasPin ? 'Update PIN' : 'Enable PIN Lock'}</button>
      ${hasPin ? '<button class="sketch-btn btn-block" id="pinRemoveBtn" type="button" style="margin-top:8px;border-color:#b91c1c;color:#b91c1c">Remove PIN Lock</button>' : ''}
    `);
    document.getElementById('pinSaveBtn').onclick = async () => {
      const val = (document.getElementById('pinNewInp').value || '').trim();
      if (!/^\d{4}$/.test(val)) { toast('Enter exactly 4 digits (0-9)'); return; }
      const h = hashPinLocal(val);
      state.settings.pinHash = h;
      await E.setSetting('pinHash', h);
      try { sessionStorage.setItem('bnk_unlocked', h); } catch (_) {}
      closeModal();
      toast('PIN Lock enabled ✓');
      renderProfile();
    };
    const rmBtn = document.getElementById('pinRemoveBtn');
    if (rmBtn) rmBtn.onclick = async () => {
      state.settings.pinHash = '';
      await E.setSetting('pinHash', '');
      try { sessionStorage.removeItem('bnk_unlocked'); } catch (_) {}
      closeModal();
      toast('PIN Lock removed');
      renderProfile();
    };
  }

  // Global keyboard accessibility for [role="button"] elements
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const el = document.activeElement;
    if (!el || el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.tagName === 'BUTTON' || el.tagName === 'A') return;
    if (el.getAttribute && el.getAttribute('role') === 'button') {
      e.preventDefault();
      el.click();
    }
  });

  /* ---- Boot ---- */

  /* =========================================================================
   * SMART NOTICE INBOX, AUTO-SCHEDULER & WHATSAPP SHARE TARGET (v3.7.0)
   * ========================================================================= */
  async function applyParsedNotice(parsed, autoSchedule = true) {
    if (!parsed) return null;
    const notices = Array.isArray(state.settings.notices) ? state.settings.notices.slice() : [];
    let appliedNote = 'Saved to Notices';
    let pendingTimetableSlots = null;

    if (autoSchedule && parsed.action) {
      const act = parsed.action;
      if (act.kind === 'add_holidays' && Array.isArray(act.dates) && act.dates.length) {
        const hols = new Set(Array.isArray(state.settings.holidays) ? state.settings.holidays : []);
        act.dates.forEach((d) => hols.add(d));
        state.settings.holidays = Array.from(hols).sort();
        await E.setSetting('holidays', state.settings.holidays);
        appliedNote = `Holiday set (${act.dates.join(', ')})`;
      } else if (act.kind === 'cancel_subjects' && Array.isArray(act.dates) && Array.isArray(act.subjects)) {
        let count = 0;
        for (const dISO of act.dates) {
          const daySlots = E.getSlotsForDate(state.routine, state.settings, dISO) || [];
          for (const sl of daySlots) {
            const match = act.subjects.some((sub) => String(sl.subjectId || '').toLowerCase() === String(sub).toLowerCase());
            if (match) {
              await E.markAttendance(dISO, sl.slotId, sl.subjectId, 'cancelled', { weight: sl.type === 'lab' ? (state.settings.labWeightMode === 'session' ? 1 : 2) : 1, slotSnapshot: sl });
              count++;
            }
          }
        }
        state.attendance = await E.getAllAttendance();
        appliedNote = count > 0
          ? `Cancelled ${count} class${count === 1 ? '' : 'es'} (${act.subjects.join(', ')})`
          : `Saved off notice for ${act.subjects.join(', ')}`;
      } else if (act.kind === 'add_exam_block' && Array.isArray(act.dates) && act.dates.length) {
        const blocks = Array.isArray(state.settings.examSchedules) ? state.settings.examSchedules.slice() : [];
        blocks.push({
          id: 'exb_' + Date.now(),
          name: act.name || parsed.title || 'Exam',
          type: act.examType || 'Unit Test',
          dates: act.dates.slice().sort()
        });
        state.settings.examSchedules = blocks;
        await E.setSetting('examSchedules', blocks);
        appliedNote = `${act.examType || 'Exam'} block added (${act.dates.length} date${act.dates.length === 1 ? '' : 's'})`;
      } else if (act.kind === 'add_extra_class' && act.date) {
        const ovs = Object.assign({}, state.settings.dateOverrides || {});
        const cur = Object.assign({ extras: [], cancelledSlotIds: [], substitutes: {} }, ovs[act.date] || {});
        cur.extras = (cur.extras || []).concat([{
          slotId: 'ext_' + Date.now(),
          subjectId: act.subjectId || 'EXTRA',
          start: act.start || '10:00',
          end: act.end || '11:00',
          type: 'theory',
          room: 'Notice'
        }]);
        ovs[act.date] = cur;
        state.settings.dateOverrides = ovs;
        await E.setSetting('dateOverrides', ovs);
        appliedNote = `Extra ${act.subjectId} (${act.start}-${act.end}) on ${act.date}`;
      } else if (act.kind === 'update_timetable' && Array.isArray(act.slots) && act.slots.length) {
        pendingTimetableSlots = act.slots;
        appliedNote = `Parsed ${act.slots.length} timetable slots (review opened)`;
      }
    }

    const record = {
      id: parsed.id || ('ntc_' + Date.now()),
      title: parsed.title || 'College Notice',
      body: parsed.body || '',
      category: parsed.category || 'general',
      categoryLabel: parsed.categoryLabel || 'Notice',
      dateISO: parsed.dateISO || state.todayISO,
      dates: parsed.dates || [parsed.dateISO || state.todayISO],
      source: parsed.source || 'paste',
      fileName: parsed.fileName || '',
      applied: Boolean(autoSchedule),
      appliedNote,
      createdAt: parsed.createdAt || Date.now()
    };

    notices.unshift(record);
    notices.sort((a, b) => String(a.dateISO || '').localeCompare(String(b.dateISO || '')));
    state.settings.notices = notices;
    await E.setSetting('notices', notices);
    return { record, pendingTimetableSlots };
  }

  function openNoticesPage(prefill = null) {
    if (prefill) {
      state.noticeDraft = {
        text: prefill.text || '',
        source: prefill.source || 'paste',
        fileName: prefill.fileName || ''
      };
    } else if (!state.noticeDraft) {
      state.noticeDraft = { text: '', source: 'paste', fileName: '' };
    }
    if (modalBackdrop && modalBackdrop.classList.contains('open')) closeModal();
    state.tab = 'notices';
    render();
    if (mainView) mainView.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function openNoticesModal(prefill = null) {
    openNoticesPage(prefill);
  }

  function renderNotices() {
    if (!state.noticeDraft) state.noticeDraft = { text: '', source: 'paste', fileName: '' };
    const filterCat = state.noticeFilter || 'all';
    const knownSubjects = Array.from(new Set((state.routine || []).map((r) => r.subjectId).filter(Boolean)));

    const parseNow = (txt) => {
      if (!String(txt || '').trim()) return null;
      return S.parseCollegeNotice(txt, {
        todayISO: state.todayISO,
        knownSubjects,
        source: state.noticeDraft.source || 'paste',
        fileName: state.noticeDraft.fileName || ''
      });
    };

    const parsed = parseNow(state.noticeDraft.text);
    const list = (Array.isArray(state.settings.notices) ? state.settings.notices.slice() : [])
      .filter((n) => filterCat === 'all' || n.category === filterCat)
      .sort((a, b) => String(a.dateISO || '').localeCompare(String(b.dateISO || '')));
    const upcoming = list.filter((n) => (n.dateISO || '') >= state.todayISO);
    const past = list.filter((n) => (n.dateISO || '') < state.todayISO).reverse();

    const renderRow = (n) => `
      <div class="sketch-card sketch-card-tight" style="margin-bottom:8px">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px">
          <div style="min-width:0;flex:1">
            <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
              <span class="bunk-pill" style="font-size:9.5px">${esc(n.categoryLabel || 'Notice')}</span>
              <span class="num sub-caption" style="font-size:11px;font-weight:700">${formatShortDate(n.dateISO || state.todayISO)}</span>
              ${n.source === 'whatsapp' ? '<span class="sub-caption" style="font-size:10px">• WhatsApp</span>' : ''}
            </div>
            <div style="font-weight:800;font-size:14px;margin-top:4px">${esc(n.title || 'Notice')}</div>
            ${n.body && n.body !== n.title ? `<div class="sub-caption" style="margin-top:3px;white-space:pre-line;max-height:76px;overflow:hidden">${esc(n.body.slice(0, 240))}${n.body.length > 240 ? '…' : ''}</div>` : ''}
            ${n.appliedNote ? `<div class="sub-caption" style="margin-top:5px;font-weight:700">✓ ${esc(n.appliedNote)}</div>` : ''}
          </div>
          <button class="sketch-btn sketch-btn-sm" data-del-ntc="${esc(n.id)}" type="button" style="height:28px;min-height:28px;padding:0 8px" aria-label="Delete notice">✕</button>
        </div>
      </div>
    `;

    mainView.innerHTML = `
      <div class="screen-title-wrap">
        <div class="subpage-back-row" style="margin-bottom:0">
          <button class="icon-circle-btn" id="noticesBackBtn" type="button" title="Back" aria-label="Back">←</button>
          <h1 class="screen-title" style="font-size:28px"><span class="screen-title-underline">Notices</span> ${SVG.sparks}</h1>
        </div>
        <span class="safe-stamp num" style="font-size:12px">${list.length} saved</span>
      </div>

      <div class="sub-caption">Paste a WhatsApp notice or upload a PDF/photo. Class offs, exam dates &amp; timetable updates auto-schedule offline.</div>

      <div class="sketch-card sketch-card-tight" style="display:flex;flex-direction:column;gap:8px">
        <textarea class="input" id="ntcTextInput" rows="3" placeholder="Paste notice here (e.g. 'Tomorrow college closed due to rain' or 'DBMS class cancelled today' or 'Mid Term exams 15-18 Feb')…" style="height:auto;padding:8px 10px;resize:vertical">${esc(state.noticeDraft.text || '')}</textarea>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center">
          <button class="sketch-btn sketch-btn-sm" id="ntcPasteBtn" type="button">Paste from WhatsApp</button>
          <label class="sketch-btn sketch-btn-sm" style="cursor:pointer;margin:0">
            Upload PDF / Photo
            <input type="file" id="ntcFileInput" accept="application/pdf,image/*,text/plain,.pdf,.png,.jpg,.jpeg,.webp,.txt" style="display:none" />
          </label>
          <button class="sketch-btn sketch-btn-sm" id="ntcWaSetupBtn" type="button">WhatsApp Share Setup</button>
          ${state.noticeDraft.fileName ? `<span class="sub-caption" style="font-size:11px">File: ${esc(state.noticeDraft.fileName)}</span>` : ''}
        </div>
        <div id="ntcPreviewBox">
          ${parsed ? `
            <div style="padding:8px 10px;border:1.5px dashed var(--ink);border-radius:10px;background:var(--paper-muted)">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <span class="bunk-pill">${esc(parsed.categoryLabel)}</span>
                <span class="num sub-caption" style="font-weight:700">Date: ${esc(parsed.dates.join(', '))}</span>
              </div>
              <div style="font-size:12px;font-weight:700;margin-top:4px">Auto-Action: ${esc(parsed.action.summary)}</div>
            </div>
          ` : ''}
        </div>
        <div class="form-row">
          <button class="sketch-btn sketch-btn-dark" id="ntcApplyBtn" type="button" ${parsed ? '' : 'disabled style="opacity:.45"'}>Save &amp; Auto-Schedule</button>
          <button class="sketch-btn" id="ntcSaveOnlyBtn" type="button" ${parsed ? '' : 'disabled style="opacity:.45"'}>Save Note Only</button>
        </div>
      </div>

      <div class="chip-row" style="margin:2px 0">
        ${[
          ['all', 'All'],
          ['class_off', 'Class Off'],
          ['exam_dates', 'Exams'],
          ['timetable_update', 'Timetable'],
          ['general', 'Info']
        ].map(([k, lbl]) => `<button class="sketch-chip ${filterCat === k ? 'active' : ''}" data-ntc-cat="${k}" type="button" style="min-height:32px;padding:4px 10px;font-size:12px">${lbl}</button>`).join('')}
      </div>

      <div>
        <div class="sub-caption" style="font-weight:800;margin-bottom:6px">Upcoming (${upcoming.length})</div>
        ${upcoming.length ? upcoming.map(renderRow).join('') : '<div class="sketch-card sketch-card-tight sub-caption" style="margin-bottom:8px">No upcoming notices yet.</div>'}
        ${past.length ? `<div class="sub-caption" style="font-weight:800;margin:10px 0 6px">Past (${past.length})</div>${past.map(renderRow).join('')}` : ''}
      </div>

      <div class="sub-caption" style="font-size:11px;border-top:1px dashed var(--pencil);padding-top:8px">
        <b>Direct WhatsApp Share:</b> Install bnkbud to your Home Screen → tap Share on any WhatsApp message, PDF, or photo → pick <b>bnkbud</b>. Swipe from left or right edge to go back.
      </div>
    `;

    const backBtn = document.getElementById('noticesBackBtn');
    if (backBtn) backBtn.onclick = () => goBack();

    const ta = document.getElementById('ntcTextInput');
    const prevBox = document.getElementById('ntcPreviewBox');
    const applyBtn = document.getElementById('ntcApplyBtn');
    const saveOnlyBtn = document.getElementById('ntcSaveOnlyBtn');
    const refreshPreview = () => {
      state.noticeDraft.text = ta.value;
      const p = parseNow(ta.value);
      if (p) {
        prevBox.innerHTML = `
          <div style="padding:8px 10px;border:1.5px dashed var(--ink);border-radius:10px;background:var(--paper-muted)">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
              <span class="bunk-pill">${esc(p.categoryLabel)}</span>
              <span class="num sub-caption" style="font-weight:700">Date: ${esc(p.dates.join(', '))}</span>
            </div>
            <div style="font-size:12px;font-weight:700;margin-top:4px">Auto-Action: ${esc(p.action.summary)}</div>
          </div>`;
        applyBtn.disabled = false; applyBtn.style.opacity = '';
        saveOnlyBtn.disabled = false; saveOnlyBtn.style.opacity = '';
      } else {
        prevBox.innerHTML = '';
        applyBtn.disabled = true; applyBtn.style.opacity = '0.45';
        saveOnlyBtn.disabled = true; saveOnlyBtn.style.opacity = '0.45';
      }
    };
    ta.oninput = refreshPreview;

    const pasteBtn = document.getElementById('ntcPasteBtn');
    if (pasteBtn) pasteBtn.onclick = async () => {
      try {
        if (!navigator.clipboard || !navigator.clipboard.readText) {
          toast('Tap inside the box and paste your WhatsApp message');
          ta.focus();
          return;
        }
        const clip = await navigator.clipboard.readText();
        if (!String(clip || '').trim()) {
          toast('Clipboard is empty — copy a WhatsApp message first');
          return;
        }
        state.noticeDraft.text = clip.trim();
        state.noticeDraft.source = 'whatsapp';
        ta.value = state.noticeDraft.text;
        refreshPreview();
        const parsedClip = parseNow(state.noticeDraft.text);
        if (parsedClip) {
          const out = await applyParsedNotice(parsedClip, true);
          state.noticeDraft = { text: '', source: 'paste', fileName: '' };
          if (out && out.pendingTimetableSlots) {
            openOcrReviewModal(out.pendingTimetableSlots, 'Notice Timetable Update');
            toast('Timetable parsed — review & save ✓');
          } else {
            toast('WhatsApp notice pasted & auto-sorted ✓');
            renderNotices();
          }
        } else {
          toast('WhatsApp text pasted ✓');
        }
      } catch (_) {
        toast('Allow clipboard access or paste directly in the box');
        ta.focus();
      }
    };

    const waSetupBtn = document.getElementById('ntcWaSetupBtn');
    if (waSetupBtn) waSetupBtn.onclick = () => {
      const shareBase = `${location.origin}/?incoming-notice=1&auto=1&source=whatsapp&text=`;
      openModal(`
        <div class="modal-header">
          <h3 class="modal-title" id="modalTitle">WhatsApp Direct Share Setup</h3>
          <button class="icon-circle-btn" id="mClose" type="button" aria-label="Close">✕</button>
        </div>
        <div class="sketch-card sketch-card-tight" style="display:flex;flex-direction:column;gap:6px">
          <div style="font-weight:800;font-size:13.5px">iPhone (WhatsApp Share Sheet — PDFs &amp; Text)</div>
          <div class="sub-caption" style="font-size:12px;line-height:1.45">
            iOS blocks PWAs from the top app row, so a 30-sec Apple Shortcut puts <b>Send to bnkbud</b> right inside WhatsApp's Share Sheet (under Copy / Print):<br/>
            1. Open <b>Shortcuts</b> → tap <b>+</b> → rename to <b>Send to bnkbud</b>.<br/>
            2. Tap <b>(i)</b> at bottom → enable <b>Show in Share Sheet</b> → select <b>PDFs, Text, Images</b>.<br/>
            3. Add action <b>Get Text from Input</b> (input: <i>Shortcut Input</i>) — reads PDFs &amp; text automatically.<br/>
            4. Add action <b>URL Encode</b> (input: <i>Text</i>).<br/>
            5. Add action <b>Open URLs</b> → paste the URL below + tap <i>URL Encoded Text</i> right after <code>text=</code>.
          </div>
          <button class="sketch-btn sketch-btn-dark btn-block" id="copyWaShareUrlBtn" type="button">Copy iPhone Shortcut URL</button>
        </div>
        <div class="sketch-card sketch-card-tight" style="display:flex;flex-direction:column;gap:6px">
          <div style="font-weight:800;font-size:13.5px">Android (Top App Row Directly)</div>
          <div class="sub-caption" style="font-size:12px;line-height:1.45">
            1. Open this live HTTPS link in <b>Chrome</b> → tap <b>Install App</b>.<br/>
            2. In <b>WhatsApp</b>, tap <b>Share</b> on any message, PDF, or photo → pick <b>bnkbud</b> directly.
          </div>
        </div>
      `);
      document.getElementById('mClose').onclick = closeModal;
      const copyBtn = document.getElementById('copyWaShareUrlBtn');
      if (copyBtn) copyBtn.onclick = async () => {
        try {
          await navigator.clipboard.writeText(shareBase);
          toast('Shortcut URL copied ✓');
        } catch (_) {
          prompt('Copy this URL for your iOS Shortcut:', shareBase);
        }
      };
    };

    const fileInp = document.getElementById('ntcFileInput');
    if (fileInp) fileInp.onchange = async (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      state.noticeDraft.fileName = f.name || 'notice';
      state.noticeDraft.source = f.type === 'application/pdf' ? 'pdf' : 'photo';
      toast('Reading notice file…');
      try {
        const extracted = await S.extractNoticeTextFromFile(f, (msg) => toast(msg));
        state.noticeDraft.text = extracted;
        const parsedFile = parseNow(extracted);
        if (parsedFile) {
          const out = await applyParsedNotice(parsedFile, true);
          state.noticeDraft = { text: '', source: 'paste', fileName: '' };
          if (out && out.pendingTimetableSlots) {
            openOcrReviewModal(out.pendingTimetableSlots, 'Notice Timetable Update');
            toast('Timetable extracted — review & save ✓');
            return;
          }
          renderNotices();
          toast('Notice PDF/photo auto-sorted & scheduled ✓');
          return;
        }
        renderNotices();
        toast('Notice text extracted ✓');
      } catch (err) {
        toast((err && err.message) || 'Could not read notice file');
      }
    };

    const runSave = async (autoSched) => {
      const p = parseNow(ta.value);
      if (!p) return;
      const exec = async () => {
        const out = await applyParsedNotice(p, autoSched);
        state.noticeDraft = { text: '', source: 'paste', fileName: '' };
        return out;
      };
      const btn = autoSched ? applyBtn : saveOnlyBtn;
      const res = window.BnkMotion ? await window.BnkMotion.morphButtonToProgress(btn, exec) : await exec();
      if (res && res.pendingTimetableSlots) {
        openOcrReviewModal(res.pendingTimetableSlots, 'Notice Timetable Update');
        toast('Review parsed timetable slots');
        return;
      }
      toast(autoSched ? 'Notice saved & scheduled ✓' : 'Notice saved ✓');
      renderNotices();
    };

    applyBtn.onclick = () => runSave(true);
    saveOnlyBtn.onclick = () => runSave(false);

    document.querySelectorAll('[data-ntc-cat]').forEach((b) => {
      b.onclick = () => { state.noticeFilter = b.dataset.ntcCat; renderNotices(); };
    });
    document.querySelectorAll('[data-del-ntc]').forEach((b) => {
      b.onclick = async () => {
        const id = b.dataset.delNtc;
        state.settings.notices = (state.settings.notices || []).filter((n) => n.id !== id);
        await E.setSetting('notices', state.settings.notices);
        toast('Notice deleted ✓');
        renderNotices();
      };
    });
  }

  async function checkIncomingSharedNotice() {
    try {
      const qs = new URLSearchParams(location.search || '');
      const hasInbox = qs.get('incoming-notice') === '1';
      const qsText = [qs.get('title'), qs.get('text'), qs.get('notice'), qs.get('whatsapp'), qs.get('url')].filter(Boolean).join('\n').trim();
      let sharedText = qsText;
      let fileName = '';
      let source = 'whatsapp';

      if (hasInbox && 'caches' in window) {
        const box = await caches.open('bnkbud-share-inbox');
        const metaRes = await box.match('./__bnk_shared_meta__');
        if (metaRes) {
          const meta = await metaRes.json().catch(() => null);
          await box.delete('./__bnk_shared_meta__').catch(() => {});
          if (meta) {
            const parts = [meta.title, meta.text, meta.url].filter(Boolean).join('\n').trim();
            if (parts) sharedText = parts;
            fileName = meta.fileName || '';
          }
          const fileRes = await box.match('./__bnk_shared_file__');
          if (fileRes) {
            const blob = await fileRes.blob();
            await box.delete('./__bnk_shared_file__').catch(() => {});
            const sharedFile = new File([blob], fileName || 'whatsapp-notice', { type: blob.type || (meta && meta.fileType) || '' });
            try {
              const extracted = await S.extractNoticeTextFromFile(sharedFile, (msg) => toast(msg));
              sharedText = sharedText ? (sharedText + '\n\n' + extracted) : extracted;
            } catch (err) {
              toast((err && err.message) || 'Shared file received — paste summary if scanned PDF');
            }
          }
        }
      }

      if (hasInbox || qsText) {
        try {
          const cleanUrl = '/' + (location.hash || '#notices');
          history.replaceState(null, '', cleanUrl);
        } catch (_) {}
        if (sharedText || fileName) {
          const autoApply = qs.get('auto') === '1';
          if (autoApply && sharedText && typeof S.parseCollegeNotice === 'function') {
            try {
              const knownSubjects = Array.from(new Set((state.routine || []).map((r) => r.subjectId).filter(Boolean)));
              const parsed = S.parseCollegeNotice(sharedText, { todayISO: state.todayISO, knownSubjects, source, fileName });
              const out = await applyParsedNotice(parsed, true);
              openNoticesPage({ text: '', fileName: '', source: 'paste' });
              if (out && out.pendingTimetableSlots) {
                openOcrReviewModal(out.pendingTimetableSlots, 'Notice Timetable Update');
                toast('Timetable parsed — review & save ✓');
              } else {
                toast('WhatsApp notice auto-sorted & scheduled ✓');
              }
              return;
            } catch (_) {}
          }
          openNoticesModal({ text: sharedText, fileName, source });
          toast('WhatsApp notice received — review & apply ✓');
        }
      }
    } catch (_) {}
  }

  function initFileLaunchQueue() {
    if (!('launchQueue' in window) || !window.launchQueue || typeof window.launchQueue.setConsumer !== 'function') return;
    window.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams || !Array.isArray(launchParams.files) || !launchParams.files.length) return;
      try {
        const handle = launchParams.files[0];
        const file = await handle.getFile();
        if (!file) return;
        toast('Reading opened notice…');
        const extracted = await S.extractNoticeTextFromFile(file, (msg) => toast(msg));
        const knownSubjects = Array.from(new Set((state.routine || []).map((r) => r.subjectId).filter(Boolean)));
        const parsed = S.parseCollegeNotice(extracted, {
          todayISO: state.todayISO,
          knownSubjects,
          source: file.type === 'application/pdf' ? 'pdf' : 'photo',
          fileName: file.name || 'notice'
        });
        if (parsed) {
          const out = await applyParsedNotice(parsed, true);
          openNoticesPage({ text: '', fileName: '', source: 'paste' });
          if (out && out.pendingTimetableSlots) {
            openOcrReviewModal(out.pendingTimetableSlots, 'Notice Timetable Update');
            toast('Timetable parsed — review & save ✓');
          } else {
            toast('Notice file auto-sorted & scheduled ✓');
          }
        } else {
          openNoticesPage({ text: extracted, fileName: file.name || 'notice', source: 'pdf' });
        }
      } catch (_) {
        toast('Could not read opened file');
      }
    });
  }

  async function boot() {
    if ('serviceWorker' in navigator) {
      const hadController = !!navigator.serviceWorker.controller;
      let swUpdatedNotified = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || swUpdatedNotified) return;
        swUpdatedNotified = true;
        toast(`New version available — bnkbud v${APP_VERSION} ready ✓`, 3200);
      });
      navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).then((reg) => {
        if (reg && reg.update) reg.update();
      }).catch(() => {});
    }
    await loadAllData();
    await showPinLockGate();
    const rawHash = location.hash || '';
    if (rawHash.includes('#share=')) {
      const shared = E.decodeDivisionShare(rawHash);
      render();
      if (shared) {
        openJoinClassmateModal(shared);
      } else {
        toast('Invalid or incomplete classmate link');
      }
      return;
    }
    const hash = rawHash.replace('#', '');
    if (['today', 'routine', 'bunk', 'syllabus', 'exams', 'profile', 'notices'].includes(hash)) {
      state.tab = hash;
    }
    render();
    if (window.BnkMotion && typeof window.BnkMotion.initEdgeSwipeBack === 'function') {
      window.BnkMotion.initEdgeSwipeBack(document.querySelector('.app-shell') || document.body, () => goBack());
    }
    initFileLaunchQueue();
    await checkIncomingSharedNotice();
  }

  boot();
})();
