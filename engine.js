/* bnkbud Engine — IndexedDB Vault, 75% Bunk Math, Leave Simulator, Commute Sync & Pilot Presets */
window.BnkEngine = (function () {
  'use strict';

  const DB_NAME = 'bnkbud_db';
  const DB_VERSION = 1;
  const SCHEMA_VERSION = 2;
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const DAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const INDEX_TO_DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const SLOT_TYPES = ['theory', 'lab', 'optional', 'break'];
  const ATTENDANCE_STATUSES = ['present', 'absent', 'bunk', 'cancelled', 'duty_approved', 'duty_pending', 'extra'];
  let uidCounter = 0;
  function genId(prefix) {
    uidCounter += 1;
    return `${prefix}_${Date.now().toString(36)}_${uidCounter.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }
  function cleanStr(v, maxLen = 60) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[<>]/g, '').trim().replace(/\s+/g, ' ').slice(0, maxLen);
  }
  function clampNum(v, lo, hi, fallback) {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(hi, Math.max(lo, n));
  }

  /* ---- Strict validators ---- */
  function isValidISODate(iso) {
    if (typeof iso !== 'string') return false;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (!m) return false;
    const y = Number(m[1]);
    if (y < 1900 || y > 2200) return false;
    const d = new Date(y, Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === y && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
  }
  function isValidHHMM(v) {
    if (typeof v !== 'string') return false;
    const m = /^(\d{1,2}):(\d{2})$/.exec(v.trim());
    if (!m) return false;
    return Number(m[1]) <= 23 && Number(m[2]) <= 59;
  }
  function normHHMM(v) {
    if (!isValidHHMM(v)) return '';
    const [h, m] = v.trim().split(':');
    return `${String(Number(h)).padStart(2, '0')}:${m}`;
  }
  function addDaysISO(iso, n) {
    const d = parseDateISO(iso);
    d.setDate(d.getDate() + n);
    return formatDateISO(d);
  }
  function diffDaysISO(aISO, bISO) {
    const a = parseDateISO(aISO); const b = parseDateISO(bISO);
    return Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) -
      new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
  }

  /* ---- Subject canonicalisation (OCR confusables, break variants) ---- */
  const BREAK_WORDS = new Set([
    'break', 'lunch', 'lunch break', 'tea', 'tea break', 'short break', 'long break',
    'recess', 'tiffin', 'tiffin break', 'nch', 'aunch', 'unch', 'interval',
    'nch break', 'aunch break', 'unch break', 'lunc break', 'lunch brek', 'brek'
  ]);
  function isBreakSubject(name) {
    if (name === null || name === undefined) return false;
    const low = String(name).replace(/[<>]/g, '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[.\-_]+$/g, '');
    if (BREAK_WORDS.has(low)) return true;
    // OCR-cropped break cells: first letters eaten by merged-cell crop
    return /^(l?u?nch|aunch|unch|lunc)\s+bre?a?k$/.test(low) || /^(short|long|tea|tiffin)\s+bre?a?k$/.test(low);
  }
  const OCR_CODE_MAP = {
    '0S': 'OS', 'O0S': 'OS', '00S': 'OS', '0OPS': 'OOPS', 'O0PS': 'OOPS',
    'D8MS': 'DBMS', 'DBM5': 'DBMS', '0BMS': 'DBMS'
  };
  function canonicalSubjectId(name) {
    if (name === null || name === undefined) return '';
    let v = String(name).replace(/[<>]/g, '').trim().replace(/\s+/g, ' ');
    if (!v) return '';
    if (isBreakSubject(v)) return 'Break';
    // Spaced-out letters from OCR: "S P C R" -> "SPCR"
    if (/^[A-Za-z](\s[A-Za-z]){1,}$/.test(v)) v = v.replace(/\s/g, '').toUpperCase();
    // Short-code OCR confusables (whole token only)
    const upper = v.toUpperCase();
    if (OCR_CODE_MAP[upper]) return OCR_CODE_MAP[upper];
    if (/^li$/i.test(v)) return 'Library';
    // Mini Project suffixes: -11 / -1l / -ll -> -II, -1 / -I -> -I
    const proj = /^(mini\s*-?\s*project|project)\s*-?\s*(11|1l|ll|ii|2|1|i)$/i.exec(v);
    if (proj) {
      const isMini = /^mini/i.test(proj[1]);
      const suffix = /^(11|1l|ll|ii|2)$/i.test(proj[2]) ? 'II' : 'I';
      return `${isMini ? 'Mini Project' : 'Project'}-${suffix}`;
    }
    if (/^mini\s*-?\s*project$/i.test(v)) return 'Mini Project';
    return v.slice(0, 60);
  }

  /* ---- Slot validation / cleaning (used by every import path) ---- */
  function detectRoutineOverlaps(slot, existingRoutine) {
    if (!slot || !Array.isArray(existingRoutine) || !isValidHHMM(slot.start) || !isValidHHMM(slot.end)) return [];
    const sA = toMins(normHHMM(slot.start));
    const eA = toMins(normHHMM(slot.end));
    const dayA = String(slot.day || '').slice(0, 3).toLowerCase();
    const batchA = String(slot.batch || '').trim().toUpperCase();
    const parityA = String(slot.weekParity || 'all').toUpperCase();
    const overlaps = [];
    for (const ex of existingRoutine) {
      if (!ex || ex.slotId === slot.slotId) continue;
      if (String(ex.day || '').slice(0, 3).toLowerCase() !== dayA) continue;
      if (isBreakSubject(ex.subjectId) || ex.type === 'break') continue;
      const parityB = String(ex.weekParity || 'all').toUpperCase();
      if (parityA !== 'ALL' && parityB !== 'ALL' && parityA !== parityB) continue;
      const batchB = String(ex.batch || '').trim().toUpperCase();
      if (batchA && batchB && batchA !== batchB) continue;
      if (!isValidHHMM(ex.start) || !isValidHHMM(ex.end)) continue;
      const sB = toMins(normHHMM(ex.start));
      const eB = toMins(normHHMM(ex.end));
      if (sA < eB && sB < eA) {
        overlaps.push({ slotId: ex.slotId, subjectId: ex.subjectId, start: ex.start, end: ex.end, day: ex.day });
      }
    }
    return overlaps;
  }

  function validateSlot(slot, existingRoutine) {
    const errors = [];
    if (!slot || typeof slot !== 'object' || Array.isArray(slot)) {
      return { ok: false, errors: ['slot must be an object'], slot: null };
    }
    const cleaned = {};
    for (const k of Object.keys(slot)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      cleaned[k] = slot[k];
    }
    cleaned.slotId = cleanStr(slot.slotId, 60) || genId('slot');
    const dayRaw = cleanStr(slot.day, 12);
    const dayNorm = { mon: 'Mon', monday: 'Mon', tue: 'Tue', tues: 'Tue', tuesday: 'Tue',
      wed: 'Wed', wednesday: 'Wed', thu: 'Thu', thur: 'Thu', thurs: 'Thu', thursday: 'Thu',
      fri: 'Fri', friday: 'Fri', sat: 'Sat', saturday: 'Sat' }[dayRaw.toLowerCase()];
    if (/^(sun|sunday)$/i.test(dayRaw)) {
      errors.push('Sunday slots are not supported');
      cleaned.day = 'Sun';
    } else if (dayNorm) {
      cleaned.day = dayNorm;
    } else {
      errors.push(`invalid day: ${dayRaw || '(empty)'}`);
      cleaned.day = dayRaw;
    }
    if (isValidHHMM(slot.start)) cleaned.start = normHHMM(slot.start);
    else { errors.push(`invalid start time: ${slot.start}`); cleaned.start = cleanStr(slot.start, 8); }
    if (isValidHHMM(slot.end)) cleaned.end = normHHMM(slot.end);
    else { errors.push(`invalid end time: ${slot.end}`); cleaned.end = cleanStr(slot.end, 8); }
    if (isValidHHMM(cleaned.start) && isValidHHMM(cleaned.end) &&
        toMins(cleaned.end) <= toMins(cleaned.start)) {
      errors.push('end time must be after start time');
    }
    const rawSubject = cleanStr(slot.subjectId, 60) || cleanStr(slot.subjectName, 60);
    cleaned.subjectId = canonicalSubjectId(rawSubject);
    if (!cleaned.subjectId) errors.push('subjectId is required');
    cleaned.subjectName = cleanStr(slot.subjectName, 60) || cleaned.subjectId;
    if (isBreakSubject(cleaned.subjectId) || isBreakSubject(cleaned.subjectName)) {
      cleaned.subjectId = 'Break';
      if (isBreakSubject(cleaned.subjectName)) cleaned.subjectName = 'Break';
      cleaned.type = 'break';
    } else {
      const ty = cleanStr(slot.type, 12).toLowerCase() || 'theory';
      if (SLOT_TYPES.includes(ty)) cleaned.type = ty;
      else { errors.push(`invalid type: ${slot.type}`); cleaned.type = ty; }
    }
    cleaned.room = cleanStr(slot.room, 60);
    cleaned.faculty = cleanStr(slot.faculty, 60);
    if (cleaned._origType !== undefined) {
      const ot = cleanStr(cleaned._origType, 12).toLowerCase();
      if (ot === 'theory' || ot === 'lab') cleaned._origType = ot;
      else delete cleaned._origType;
    }
    const overlaps = Array.isArray(existingRoutine) && cleaned.type !== 'break'
      ? detectRoutineOverlaps(cleaned, existingRoutine)
      : [];
    if (overlaps.length > 0) {
      errors.push(`overlaps with ${overlaps[0].subjectId} (${overlaps[0].start}-${overlaps[0].end})`);
    }
    return { ok: errors.length === 0, errors, overlaps, overlap: overlaps.length > 0, slot: cleaned };
  }
  function cleanSlotList(list, cap) {
    const out = [];
    const seen = new Set();
    for (const raw of (Array.isArray(list) ? list : []).slice(0, cap)) {
      const v = validateSlot(raw);
      if (!v.ok) continue;
      if (seen.has(v.slot.slotId)) v.slot.slotId = genId('sh');
      seen.add(v.slot.slotId);
      out.push(v.slot);
    }
    return out;
  }
  function cleanDateList(list, cap = 200) {
    const seen = new Set(); const out = [];
    for (const d of (Array.isArray(list) ? list : [])) {
      if (isValidISODate(d) && !seen.has(d)) { seen.add(d); out.push(d); }
      if (out.length >= cap) break;
    }
    return out.sort();
  }
  function cleanExamSchedules(list, cap = 50) {
    const out = []; const seen = new Set();
    for (const ex of (Array.isArray(list) ? list : []).slice(0, cap)) {
      if (!ex || typeof ex !== 'object') continue;
      const dates = cleanDateList(ex.dates, 60);
      if (!dates.length) continue;
      let id = cleanStr(ex.id, 60) || genId('exsched');
      if (seen.has(id)) id = genId('exsched');
      seen.add(id);
      const ty = cleanStr(ex.type, 8).toUpperCase();
      out.push({ id, type: ['UT', 'MID', 'END'].includes(ty) ? ty : 'UT',
        name: cleanStr(ex.name, 60) || 'Exam', dates });
    }
    return out;
  }
  function cleanExams(list, cap = 50) {
    const out = []; const seen = new Set();
    for (const ex of (Array.isArray(list) ? list : []).slice(0, cap)) {
      if (!ex || typeof ex !== 'object' || !isValidISODate(ex.date)) continue;
      let id = cleanStr(ex.id, 60) || genId('exam');
      if (seen.has(id)) id = genId('exam');
      seen.add(id);
      const preset = cleanStr(ex.preset || ex.type, 8).toUpperCase();
      out.push({ id, name: cleanStr(ex.name, 60) || 'Exam', date: ex.date,
        units: (Array.isArray(ex.units) ? ex.units : [1, 2]).map(Number)
          .filter((n) => Number.isFinite(n) && n >= 1 && n <= 20).slice(0, 10),
        preset: ['UT', 'MID', 'END'].includes(preset) ? preset : 'UT' });
    }
    return out;
  }
  function cleanReschedules(list, routineIds, cap = 200) {
    const out = [];
    for (const r of (Array.isArray(list) ? list : []).slice(0, cap)) {
      if (!r || typeof r !== 'object') continue;
      if (!isValidISODate(r.origDate) || !isValidISODate(r.newDate)) continue;
      const slotId = cleanStr(r.slotId, 60);
      if (!slotId || (routineIds && !routineIds.has(slotId))) continue;
      const rec = { id: cleanStr(r.id, 60) || genId('rs'), origDate: r.origDate, slotId, newDate: r.newDate };
      if (isValidHHMM(r.newStart)) rec.newStart = normHHMM(r.newStart);
      if (isValidHHMM(r.newEnd)) rec.newEnd = normHHMM(r.newEnd);
      if (rec.newStart && rec.newEnd && toMins(rec.newEnd) <= toMins(rec.newStart)) continue;
      out.push(rec);
    }
    return out;
  }


  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      let req;
      try {
        req = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (err) {
        reject(err);
        return;
      }
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('routine')) {
          db.createObjectStore('routine', { keyPath: 'slotId' });
        }
        if (!db.objectStoreNames.contains('attendance')) {
          db.createObjectStore('attendance', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('academics')) {
          db.createObjectStore('academics', { keyPath: 'subjectId' });
        }
        if (!db.objectStoreNames.contains('files')) {
          db.createObjectStore('files', { keyPath: 'fileId' });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
      req.onblocked = () => {
        // v3.2.0: If another tab holds DB v1 open during v2 upgrade, fall back cleanly to current version so UI never blanks
        try {
          const fallback = indexedDB.open(DB_NAME);
          fallback.onsuccess = () => resolve(fallback.result);
          fallback.onerror = () => reject(fallback.error || new Error('IndexedDB fallback failed'));
        } catch (err) {
          reject(err);
        }
      };
    }).catch((err) => {
      dbPromise = null; // never cache a rejected promise; next call retries
      throw err;
    });
    return dbPromise;
  }

  async function txStore(storeName, mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(storeName, mode);
      } catch (err) {
        reject(err);
        return;
      }
      const store = tx.objectStore(storeName);
      let request;
      try {
        request = fn(store);
      } catch (err) {
        try { tx.abort(); } catch (_) {}
        reject(err);
        return;
      }
      const isRequest = request !== null && typeof request === 'object' && 'result' in request;
      // Resolve request.result even when it is undefined (e.g. get() of a
      // missing key) so callers can distinguish "not found" from the request.
      tx.oncomplete = () => resolve(isRequest ? request.result : request);
      tx.onerror = () => reject(tx.error || (isRequest && request.error) ||
        new Error(`IndexedDB transaction failed (${storeName})`));
      tx.onabort = () => reject(tx.error || (isRequest && request.error) ||
        new Error(`IndexedDB transaction aborted (${storeName})`));
    });
  }

  async function getAll(storeName) {
    return txStore(storeName, 'readonly', (s) => s.getAll());
  }

  async function putItem(storeName, item) {
    return txStore(storeName, 'readwrite', (s) => s.put(item));
  }

  async function deleteItem(storeName, key) {
    return txStore(storeName, 'readwrite', (s) => s.delete(key));
  }

  async function clearStore(storeName) {
    return txStore(storeName, 'readwrite', (s) => s.clear());
  }

  async function getSetting(key, fallback = null) {
    const rec = await txStore('settings', 'readonly', (s) => s.get(key));
    if (!rec || rec.value === undefined) return fallback;
    return rec.value;
  }

  async function setSetting(key, value) {
    return putItem('settings', { key, value });
  }

  async function requestPersistentStorage() {
    if (navigator.storage && navigator.storage.persist) {
      try {
        const persisted = await navigator.storage.persist();
        return persisted;
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  async function checkStorageStatus() {
    let persisted = false;
    let usageMB = 0;
    let quotaMB = 0;
    try {
      if (navigator.storage && navigator.storage.persisted) {
        persisted = await navigator.storage.persisted();
      }
      if (navigator.storage && navigator.storage.estimate) {
        const est = await navigator.storage.estimate();
        usageMB = +(est.usage / (1024 * 1024)).toFixed(2);
        quotaMB = +(est.quota / (1024 * 1024)).toFixed(0);
      }
    } catch (_) {}
    return { persisted, usageMB, quotaMB };
  }

  /* ---- Time & Date Helpers ---- */
  function toMins(hhmm) {
    if (typeof hhmm !== 'string') return 0;
    const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
    if (!m) return 0;
    const h = Math.min(23, Number(m[1]));
    const min = Math.min(59, Number(m[2]));
    return h * 60 + min;
  }

  function format12h(hhmm) {
    if (!isValidHHMM(hhmm)) return '';
    const [h, m] = hhmm.trim().split(':').map(Number);
    const suffix = h >= 12 ? 'PM' : 'AM';
    const hr = h % 12 || 12;
    return `${hr}:${String(m).padStart(2, '0')} ${suffix}`;
  }

  function formatDateISO(d) {
    const dt = d instanceof Date ? d : new Date(d);
    if (isNaN(dt.getTime())) return '';
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const day = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function parseDateISO(iso) {
    if (typeof iso !== 'string') return new Date(NaN);
    const parts = iso.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return new Date(NaN);
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function getDayName(dateObj) {
    const d = dateObj instanceof Date ? dateObj : parseDateISO(dateObj);
    if (isNaN(d.getTime())) return '';
    return INDEX_TO_DAY[d.getDay()];
  }

  /* ---- Image Compression for Offline Syllabus Photo Vault (Max 1600px, ~0.75 JPEG) ---- */
  async function compressImageFile(file, maxWidth = 1600, quality = 0.75) {
    if (!file) throw new Error('No image file selected');
    if (!file.type || !String(file.type).startsWith('image/')) {
      throw new Error('Please choose an image file (JPG/PNG)');
    }
    if (file.size && file.size > 15 * 1024 * 1024) {
      throw new Error('Image too large — please choose a photo under 15 MB');
    }
    const limit = Math.min(1600, Number(maxWidth) > 0 ? Number(maxWidth) : 1600);
    const q = clampNum(quality, 0.1, 1, 0.75);
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        URL.revokeObjectURL(url);
        let w = img.naturalWidth || img.width;
        let h = img.naturalHeight || img.height;
        if (!w || !h) { reject(new Error('Unable to read image file')); return; }
        const scale = Math.min(1, limit / w, limit / h); // cap BOTH dimensions
        w = Math.max(1, Math.round(w * scale));
        h = Math.max(1, Math.round(h * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(
          (blob) => {
            if (!blob) reject(new Error('Image compression failed'));
            else resolve(blob);
          },
          'image/jpeg',
          q
        );
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error('Unable to read image file'));
      };
      img.src = url;
    });
  }

  /* ---- Exact Attendance & Bunk Math (Verified Against Spec Page 7) ---- */
  function getSlotWeight(slotOrType, labWeightMode) {
    let type;
    if (typeof slotOrType === 'string') {
      type = slotOrType.toLowerCase();
    } else if (slotOrType && typeof slotOrType === 'object') {
      if (isBreakSubject(slotOrType.subjectId) || isBreakSubject(slotOrType.subjectName)) return 0;
      type = String(slotOrType.type || '').toLowerCase();
    } else {
      return 0;
    }
    if (type === 'theory') return 1;
    if (type === 'lab') return labWeightMode === 'session' ? 1 : 2;
    return 0; // optional, break, and any unknown type weigh nothing
  }
  function isRegularSlot(slot) {
    return !!slot && (slot.type === 'theory' || slot.type === 'lab') &&
      !isBreakSubject(slot.subjectId) && !isBreakSubject(slot.subjectName);
  }

  /* ---- Exam Timetable Date Blocker (UT/MID = exact dates only, END = full range inclusive) ---- */
  function getExamBlockedDatesMap(settings) {
    const map = new Map();
    const list = (settings && Array.isArray(settings.examSchedules)) ? settings.examSchedules : [];
    for (const ex of list) {
      if (!ex || typeof ex !== 'object') continue;
      const dates = cleanDateList(ex.dates, 366);
      if (!dates.length) continue;
      const ty = String(ex.type || 'UT').toUpperCase();
      if (ty === 'END' && dates.length >= 2) {
        // Whole END range blocked, capped at 120 days so a typo can't
        // wipe out the semester.
        let curISO = dates[0];
        const endISO = dates[dates.length - 1];
        for (let i = 0; i < 120 && curISO <= endISO; i++) {
          map.set(curISO, { type: 'END', name: ex.name || 'End Term', id: ex.id });
          curISO = addDaysISO(curISO, 1);
        }
      } else {
        for (const d of dates) {
          map.set(d, { type: ty, name: ex.name || (ty === 'MID' ? 'Mid Term' : 'Unit Test'), id: ex.id });
        }
      }
    }
    return map;
  }

  /* ---- Date-Specific Schedule Resolver (Holidays + Exam Block + One-Time Reschedules) ---- */
  function getSlotsForDate(routine, dateISO, settings) {
    if (!isValidISODate(dateISO)) return [];
    const holidays = new Set(cleanDateList(settings && settings.holidays, 366));
    const examMap = getExamBlockedDatesMap(settings);
    if (holidays.has(dateISO) || examMap.has(dateISO)) return [];

    const dayName = getDayName(dateISO);
    if (dayName === 'Sun' && settings && settings.sundayBatch === false) return [];
    const reschedules = (settings && Array.isArray(settings.reschedules)) ? settings.reschedules : [];
    const movedOut = new Set(
      reschedules.filter((r) => r && r.origDate === dateISO).map((r) => r.slotId)
    );

    const weekParity = getWeekParity(dateISO, settings);
    const dayOv = (settings && settings.dateOverrides && settings.dateOverrides[dateISO]) || null;
    const cancelIds = new Set((dayOv && Array.isArray(dayOv.cancelSlotIds)) ? dayOv.cancelSlotIds : []);
    const subMap = new Map(((dayOv && Array.isArray(dayOv.substitutes)) ? dayOv.substitutes : []).map((x) => [x.slotId, x]));

    const baseSlots = (Array.isArray(routine) ? routine : [])
      .filter((s) => {
        if (!s || s.day !== dayName || movedOut.has(s.slotId) || cancelIds.has(s.slotId)) return false;
        if (s.weekParity && s.weekParity !== 'all' && s.weekParity !== weekParity) return false;
        return true;
      })
      .map((s) => {
        const copy = Object.assign({}, s);
        const sub = subMap.get(copy.slotId);
        if (sub && sub.subjectId) {
          copy.subjectId = sub.subjectId;
          copy.subjectName = sub.subjectId;
          if (sub.room) copy.room = sub.room;
          copy._substituted = true;
        }
        return copy;
      });

    if (dayOv && Array.isArray(dayOv.extras)) {
      for (const ex of dayOv.extras) {
        if (!ex || !ex.subjectId || !isValidHHMM(ex.start) || !isValidHHMM(ex.end)) continue;
        baseSlots.push({
          slotId: ex.id || `extra_${dateISO}_${ex.start.replace(':', '')}`,
          day: dayName,
          start: normHHMM(ex.start),
          end: normHHMM(ex.end),
          subjectId: ex.subjectId,
          subjectName: ex.subjectId,
          type: ex.type || 'theory',
          room: ex.room || 'Extra',
          faculty: ex.faculty || '',
          _isExtra: true
        });
      }
    }

    const movedIn = reschedules.filter((r) => r && r.newDate === dateISO);
    for (const ov of movedIn) {
      const orig = (Array.isArray(routine) ? routine : []).find((s) => s && s.slotId === ov.slotId);
      if (!orig) continue;
      baseSlots.push(Object.assign({}, orig, {
        day: dayName,
        start: isValidHHMM(ov.newStart) ? normHHMM(ov.newStart) : orig.start,
        end: isValidHHMM(ov.newEnd) ? normHHMM(ov.newEnd) : orig.end,
        _rescheduled: true,
        _rescheduleId: ov.id,
        _origDate: ov.origDate,
        _origStart: orig.start
      }));
    }

    baseSlots.sort((a, b) => (toMins(a.start) - toMins(b.start)) || (toMins(a.end) - toMins(b.end)));
    return baseSlots;
  }

  function getWeekDatesForISO(anchorISO) {
    const anchor = isValidISODate(anchorISO) ? anchorISO : formatDateISO(new Date());
    const d = parseDateISO(anchor);
    const dow = d.getDay(); // 0 Sun .. 6 Sat
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const mon = new Date(d.getFullYear(), d.getMonth(), d.getDate() + diffToMon);
    const map = {};
    for (let i = 0; i < 6; i++) {
      const cur = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
      map[DAYS[i]] = formatDateISO(cur);
    }
    return map;
  }

  /* Next live/upcoming regular class. Searches today, then up to 14 days
     ahead, skipping holidays/exam blocks (via getSlotsForDate), breaks and
     optional slots. state: 'live' | 'next' | 'tomorrow' | null. */
  function getNextSlot(routine, settings, nowDate) {
    let now = nowDate instanceof Date ? nowDate
      : (nowDate ? new Date(nowDate) : new Date());
    if (isNaN(now.getTime())) now = new Date();
    const todayISO = formatDateISO(now);
    const nowMins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const semStart = settings && isValidISODate(settings.semesterStart) ? settings.semesterStart : '';
    const semEnd = settings && isValidISODate(settings.semesterEnd) ? settings.semesterEnd : '';
    for (let offset = 0; offset <= 90; offset++) {
      const dateISO = addDaysISO(todayISO, offset);
      if (semEnd && dateISO > semEnd) break;
      if (semStart && dateISO < semStart) continue;
      const slots = getSlotsForDate(routine, dateISO, settings).filter(isRegularSlot);
      for (const slot of slots) {
        const startM = toMins(slot.start);
        const endM = toMins(slot.end);
        if (offset === 0) {
          if (startM <= nowMins && nowMins < endM) {
            return { slot, dateISO, day: getDayName(dateISO), state: 'live',
              daysAhead: 0, startsInMins: 0, endsInMins: Math.ceil(endM - nowMins) };
          }
          if (startM > nowMins) {
            return { slot, dateISO, day: getDayName(dateISO), state: 'next',
              daysAhead: 0, startsInMins: Math.ceil(startM - nowMins), endsInMins: null };
          }
        } else {
          return { slot, dateISO, day: getDayName(dateISO),
            state: offset === 1 ? 'tomorrow' : 'next', daysAhead: offset,
            startsInMins: Math.round(offset * 1440 + startM - nowMins), endsInMins: null };
        }
      }
    }
    return { slot: null, dateISO: null, day: null, state: null,
      daysAhead: null, startsInMins: null, endsInMins: null };
  }

  /* Upcoming exams from settings.exams + settings.examSchedules, future
     only (>= today), deduped by date+type, sorted by date. */
  function getUpcomingExams(settings, todayISO) {
    const today = isValidISODate(todayISO) ? todayISO : formatDateISO(new Date());
    const out = [];
    const seen = new Set();
    const push = (entry) => {
      const key = `${entry.date}|${String(entry.type || '').toUpperCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      entry.daysLeft = diffDaysISO(today, entry.date);
      out.push(entry);
    };
    for (const ex of cleanExams(settings && settings.exams)) {
      if (ex.date >= today) {
        push({ id: ex.id, name: ex.name, date: ex.date, type: ex.preset,
          units: ex.units, preset: ex.preset, source: 'exams' });
      }
    }
    for (const sched of cleanExamSchedules(settings && settings.examSchedules)) {
      const future = sched.dates.filter((d) => d >= today);
      if (sched.type === 'END' && sched.dates.length >= 2 &&
          sched.dates[0] <= today && today <= sched.dates[sched.dates.length - 1]) {
        push({ id: sched.id, name: sched.name, date: sched.dates[0],
          endDate: sched.dates[sched.dates.length - 1], type: 'END',
          ongoing: true, source: 'examSchedules' });
      } else {
        for (const d of future) {
          push({ id: sched.id, name: sched.name, date: d, type: sched.type,
            source: 'examSchedules' });
        }
      }
    }
    out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 :
      String(a.name).localeCompare(String(b.name))));
    return out;
  }

  /* A=attended weight, C=conducted (marked) weight, R=remaining weight,
     U=unmarked past weight (counts as absent-so-far for semester math).
     targetPct is clamped to 1..100; 100 is handled (recovery impossible
     once anything is missed). Display fields are capped at R; check
     `impossible` / `hasData` before showing needToRecover / pct. */
  function computeMath(A, C, R, targetPct, U = 0) {
    C = Math.max(0, Number(C) || 0);
    R = Math.max(0, Number(R) || 0);
    U = Math.max(0, Number(U) || 0);
    A = Math.min(Math.max(0, Number(A) || 0), C);
    const target = (targetPct === null || targetPct === undefined || targetPct === '' ||
      !Number.isFinite(Number(targetPct))) ? 75 : clampNum(targetPct, 1, 100, 75);
    const T = target / 100;
    const hasData = C > 0;
    const pct = hasData ? (A / C) * 100 : 100;
    const isSafe = !hasData || A / C >= T - 1e-9;

    let safeBunks = 0;
    let needRaw = 0;
    if (hasData && isSafe) {
      // b = floor((A / T) - C), capped at what is actually left
      safeBunks = Math.min(R, Math.max(0, Math.floor(A / T - C + 1e-9)));
    } else if (hasData) {
      // r = ceil((T * C - A) / (1 - T)); at T=100 recovery is impossible
      needRaw = T >= 1 ? Infinity
        : Math.max(0, Math.ceil((T * C - A) / (1 - T) - 1e-9));
    }
    const impossible = needRaw > R;
    const needToRecover = Math.min(needRaw, R);

    // Semester totals include unmarked past classes as absent-so-far
    const S = C + R + U;
    const reqTotal = Math.ceil(T * S - 1e-9);
    const maxAllowedBunks = Math.max(0, S - reqTotal);
    const bunksUsed = Math.max(0, C - A) + U;
    const semSafeBunks = Math.min(R, Math.max(0, R - Math.max(0, reqTotal - A)));
    const maxPossiblePct = S > 0 ? ((A + R) / S) * 100 : 100;

    let alertLevel;
    let alertLabel;
    if (!hasData) {
      alertLevel = 'nodata';
      alertLabel = 'No classes marked yet';
    } else if (R === 0) {
      alertLevel = 'done';
      alertLabel = isSafe && U === 0 ? '✓ Done — target met' : '✕ Done — below target';
    } else if (semSafeBunks <= 0) {
      alertLevel = 'locked';
      alertLabel = '✕ No Safe Bunk';
    } else if (semSafeBunks === 1) {
      alertLevel = 'warn1';
      alertLabel = '! Last 1 Bunk';
    } else if (semSafeBunks === 2) {
      alertLevel = 'warn2';
      alertLabel = '! 2 Bunks Left';
    } else if (semSafeBunks === 3) {
      alertLevel = 'warn3';
      alertLabel = '! 3 Bunks Left';
    } else {
      alertLevel = 'safe';
      alertLabel = `${semSafeBunks} Safe`;
    }

    return {
      A, C, R, U, S,
      pct,
      hasData,
      targetPct: target,
      isSafe,
      safeBunks,
      needToRecover,
      impossible,
      maxAllowedBunks,
      bunksUsed,
      semSafeBunks,
      alertLevel,
      alertLabel,
      maxPossiblePct
    };
  }

  function resolveNow(nowDate) {
    let now = nowDate instanceof Date ? nowDate : (nowDate ? new Date(nowDate) : new Date());
    if (isNaN(now.getTime())) now = new Date();
    return now;
  }

  function countRemainingWeightBySubject(routine, settings, loggedKeysSet, nowDate) {
    const now = resolveNow(nowDate);
    const todayISO = formatDateISO(now);
    const nowMins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const startISO = isValidISODate(settings.semesterStart) ? settings.semesterStart : '2027-01-04';
    const endISO = isValidISODate(settings.semesterEnd) ? settings.semesterEnd : '2027-04-30';
    const labMode = settings.labWeightMode || 'hourly';
    let curISO = todayISO > startISO ? todayISO : startISO;

    const bySubject = Object.create(null);
    const byType = { theory: 0, lab: 0 };

    for (let day = 0; day < 400 && curISO <= endISO; day++) {
      const slots = getSlotsForDate(routine, curISO, settings);
      for (const s of slots) {
        if (!isRegularSlot(s)) continue;
        // Today's already-ended slots are no longer "remaining" — they are
        // unmarked (see calcAttendanceSummary) until the student logs them.
        if (curISO === todayISO && toMins(s.end) <= nowMins) continue;
        const key = `${curISO}_${s.slotId}`;
        if (loggedKeysSet && loggedKeysSet.has(key)) continue;
        const w = getSlotWeight(s.type, labMode);
        bySubject[s.subjectId] = (bySubject[s.subjectId] || 0) + w;
        if (s.type === 'lab') byType.lab += w;
        else byType.theory += w;
      }
      curISO = addDaysISO(curISO, 1);
    }
    return { bySubject, byType };
  }

  /* Subject inclusion follows the CURRENT routine: a subject counts only if
     it still has a regular (theory/lab) slot. Break/optional-only subjects
     and their old logs are excluded; regular subjects count every valid log
     whatever its stored type. Future-dated and unknown-status logs are
     ignored, cancelled is excluded, duty_pending is tracked separately and
     excluded from conducted. Unmarked past classes (semesterStart..today,
     today's ended slots included) are reported and fed into the math as U. */
  function calcAttendanceSummary(routine, attendanceLogs, settings, nowDate) {
    routine = Array.isArray(routine) ? routine : [];
    attendanceLogs = Array.isArray(attendanceLogs) ? attendanceLogs : [];
    settings = settings && typeof settings === 'object' ? settings : {};
    const now = resolveNow(nowDate);
    const todayISO = formatDateISO(now);
    const nowMins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const labMode = settings.labWeightMode || 'hourly';
    const targetPct = settings.targetPct;

    // v3.2.0: Dedupe routine slots by slotId so duplicate slotIds never inflate remaining counts
    const seenRoutineIds = new Set();
    const dedupedRoutine = [];
    for (const s of routine) {
      if (!s || typeof s !== 'object') continue;
      if (s.slotId) {
        if (seenRoutineIds.has(s.slotId)) continue;
        seenRoutineIds.add(s.slotId);
      }
      dedupedRoutine.push(s);
    }
    routine = dedupedRoutine;

    const subjectMeta = Object.create(null);
    const canonToMetaId = Object.create(null);
    const slotMetaById = Object.create(null);
    for (const s of routine) {
      if (s.slotId) slotMetaById[s.slotId] = s;
      if (!isRegularSlot(s)) continue;
      if (!subjectMeta[s.subjectId]) {
        subjectMeta[s.subjectId] = {
          subjectId: s.subjectId,
          name: s.subjectName || s.subjectId,
          type: s.type,
          A: 0, C: 0, dutyPending: 0
        };
      }
      const cKey = canonicalSubjectId(s.subjectId).toLowerCase().replace(/[^a-z0-9]/g, '');
      if (cKey && !canonToMetaId[cKey]) canonToMetaId[cKey] = s.subjectId;
    }

    // Dedupe logs by id (last wins), keep only valid statuses / past dates
    const logById = new Map();
    for (const log of attendanceLogs) {
      if (!log || typeof log !== 'object') continue;
      if (!ATTENDANCE_STATUSES.includes(log.status)) continue;
      let date = isValidISODate(log.date) ? log.date : '';
      if (!date && typeof log.id === 'string' && isValidISODate(log.id.slice(0, 10))) {
        date = log.id.slice(0, 10);
      }
      if (!date || date > todayISO) continue; // future-dated logs ignored
      const slotId = cleanStr(log.slotId, 60) ||
        (typeof log.id === 'string' && log.id.length > 11 ? log.id.slice(11) : '');
      const key = slotId ? `${date}_${slotId}` : cleanStr(log.id, 120);
      if (!key) continue;
      logById.set(key, { log, date, slotId, key });
    }

    const loggedKeys = new Set();
    const loggedCanonKeys = new Set();
    let archivedLogCount = 0;
    let totalA = 0, totalC = 0, totalDutyPending = 0;
    let theoryA = 0, theoryC = 0, labA = 0, labC = 0;

    for (const { log, date, slotId, key } of logById.values()) {
      loggedKeys.add(key);
      const cKey = log.subjectId ? canonicalSubjectId(log.subjectId).toLowerCase().replace(/[^a-z0-9]/g, '') : '';
      const startSig = log.start || (slotId && slotMetaById[slotId] ? slotMetaById[slotId].start : '');
      if (cKey && startSig) loggedCanonKeys.add(`${date}|${cKey}|${startSig}`);
      // v3.2.0: Match by exact subjectId OR canonical subjectId (so 0S log matches OS routine)
      let meta = subjectMeta[log.subjectId] || (cKey && canonToMetaId[cKey] ? subjectMeta[canonToMetaId[cKey]] : null);
      if (!meta) {
        if (isBreakSubject(log.subjectId, log.subjectName) || log.type === 'optional') continue;
        // v3.2.0: Historical attendance protection — keep archived/deleted subject logs in totals
        const archId = cleanStr(log.subjectId, 40) || 'ARCHIVED';
        subjectMeta[archId] = {
          subjectId: archId,
          name: cleanStr(log.subjectName, 80) || archId,
          type: (log.type === 'lab' || log.type === 'theory') ? log.type : 'theory',
          archived: true,
          A: 0, C: 0, dutyPending: 0
        };
        if (cKey && !canonToMetaId[cKey]) canonToMetaId[cKey] = archId;
        meta = subjectMeta[archId];
        if (log.status !== 'cancelled') archivedLogCount += 1;
      }
      if (log.status === 'cancelled') continue;
      const effType = (log.type === 'theory' || log.type === 'lab') ? log.type : meta.type;
      const w = getSlotWeight(effType, labMode);
      if (log.status === 'duty_pending') {
        meta.dutyPending += w;
        totalDutyPending += w;
        continue;
      }
      const isAttended = log.status === 'present' ||
        log.status === 'duty_approved' || log.status === 'extra';
      meta.C += w;
      totalC += w;
      if (isAttended) { meta.A += w; totalA += w; }
      if (effType === 'lab') { labC += w; if (isAttended) labA += w; }
      else { theoryC += w; if (isAttended) theoryA += w; }
    }

    // Unmarked: past regular slots with no log, plus today's ended slots
    const unmarked = { count: 0, weight: 0, bySubject: Object.create(null), items: [] };
    let theoryU = 0, labU = 0;
    const semStart = isValidISODate(settings.semesterStart) ? settings.semesterStart : '';
    const semEnd = isValidISODate(settings.semesterEnd) ? settings.semesterEnd : '';
    if (!semStart || semStart <= todayISO) {
      let curISO = semStart
        ? (semStart > addDaysISO(todayISO, -399) ? semStart : addDaysISO(todayISO, -399))
        : todayISO;
      for (let day = 0; day < 400 && curISO <= todayISO; day++) {
        if (!semEnd || curISO <= semEnd) {
          const slots = getSlotsForDate(routine, curISO, settings);
          for (const s of slots) {
            if (!isRegularSlot(s) || !subjectMeta[s.subjectId]) continue;
            if (curISO === todayISO && toMins(s.end) > nowMins) continue;
            const sCKey = canonicalSubjectId(s.subjectId).toLowerCase().replace(/[^a-z0-9]/g, '');
            if (loggedKeys.has(`${curISO}_${s.slotId}`) || (sCKey && s.start && loggedCanonKeys.has(`${curISO}|${sCKey}|${s.start}`))) continue;
            const w = getSlotWeight(s.type, labMode);
            unmarked.count += 1;
            unmarked.weight += w;
            if (s.type === 'lab') labU += w; else theoryU += w;
            const bs = unmarked.bySubject[s.subjectId] ||
              (unmarked.bySubject[s.subjectId] = { count: 0, weight: 0 });
            bs.count += 1;
            bs.weight += w;
            if (unmarked.items.length < 200) {
              unmarked.items.push({ date: curISO, slotId: s.slotId,
                subjectId: s.subjectId, start: s.start });
            }
          }
        }
        curISO = addDaysISO(curISO, 1);
      }
    }

    const rem = countRemainingWeightBySubject(routine, settings, loggedKeys, now);
    const totalR = rem.byType.theory + rem.byType.lab;

    const subTargets = (settings.subjectTargets && typeof settings.subjectTargets === 'object') ? settings.subjectTargets : {};
    const condPct = Number(settings.condonationPct) || 0;
    const subjects = Object.values(subjectMeta).map((m) => {
      const R = rem.bySubject[m.subjectId] || 0;
      const bs = unmarked.bySubject[m.subjectId];
      const effTarget = Number(subTargets[m.subjectId]) || targetPct;
      const stats = computeMath(m.A, m.C, R, effTarget, bs ? bs.weight : 0);
      const condStats = (condPct >= 50 && condPct < effTarget) ? computeMath(m.A, m.C, R, condPct, bs ? bs.weight : 0) : null;
      return Object.assign({}, m, stats, {
        effectiveTarget: effTarget,
        unmarkedCount: bs ? bs.count : 0,
        condonationEligible: condStats ? (stats.C > 0 && stats.pct < effTarget && stats.pct >= condPct) : false,
        medicalSafeBunks: condStats ? condStats.semSafeBunks : null
      });
    });
    subjects.sort((a, b) => {
      if (a.type !== b.type) return a.type === 'theory' ? -1 : 1;
      return String(a.subjectId).localeCompare(String(b.subjectId));
    });

    const overall = computeMath(totalA, totalC, totalR, targetPct, unmarked.weight);
    overall.dutyPending = totalDutyPending;
    return {
      overall,
      theory: computeMath(theoryA, theoryC, rem.byType.theory, targetPct, theoryU),
      lab: computeMath(labA, labC, rem.byType.lab, targetPct, labU),
      subjects,
      unmarked,
      dutyPending: totalDutyPending,
      archivedLogs: archivedLogCount
    };
  }

  /* ---- Leave ("What-If") Simulator ----
     Uses the real date resolver (holidays, exam blocks, reschedules),
     clamps to [today, semester bounds], skips already-logged slots and
     today's already-ended classes. Invalid/reversed ranges return
     { error, ...zeros } instead of throwing. */
  function simulateLeave(routine, attendanceLogs, settings, leaveStartISO, leaveEndISO, nowDate) {
    routine = Array.isArray(routine) ? routine : [];
    settings = settings && typeof settings === 'object' ? settings : {};
    const now = resolveNow(nowDate);
    const todayISO = formatDateISO(now);
    const nowMins = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    const base = calcAttendanceSummary(routine, attendanceLogs, settings, now);
    const zeroResult = (error) => ({
      error,
      daysAffected: 0,
      totalMissed: 0,
      beforeOverallPct: base.overall.pct,
      afterOverallPct: base.overall.pct,
      overallBreaches: false,
      beforeSemSafe: base.overall.semSafeBunks,
      afterSemSafe: base.overall.semSafeBunks,
      clampedStart: null,
      clampedEnd: null,
      perSubject: []
    });
    if (!isValidISODate(leaveStartISO) || !isValidISODate(leaveEndISO)) {
      return zeroResult('Invalid leave dates');
    }
    if (leaveEndISO < leaveStartISO) {
      return zeroResult('Leave end date is before start date');
    }
    let startISO = leaveStartISO < todayISO ? todayISO : leaveStartISO;
    if (isValidISODate(settings.semesterStart) && startISO < settings.semesterStart) {
      startISO = settings.semesterStart;
    }
    let endISO = leaveEndISO;
    if (isValidISODate(settings.semesterEnd) && endISO > settings.semesterEnd) {
      endISO = settings.semesterEnd;
    }
    if (startISO > endISO) {
      return zeroResult('Leave range is outside the remaining semester');
    }

    const labMode = settings.labWeightMode || 'hourly';
    const loggedKeys = new Set();
    for (const log of (Array.isArray(attendanceLogs) ? attendanceLogs : [])) {
      if (!log || !ATTENDANCE_STATUSES.includes(log.status)) continue;
      const date = isValidISODate(log.date) ? log.date
        : (typeof log.id === 'string' ? log.id.slice(0, 10) : '');
      if (isValidISODate(date) && log.slotId) loggedKeys.add(`${date}_${log.slotId}`);
      else if (log.id) loggedKeys.add(log.id);
    }

    const extraAbsentBySub = Object.create(null);
    let totalMissed = 0;
    let daysAffected = 0;
    let curISO = startISO;
    for (let day = 0; day < 400 && curISO <= endISO; day++) {
      const slots = getSlotsForDate(routine, curISO, settings).filter(isRegularSlot);
      let missedToday = 0;
      for (const s of slots) {
        if (loggedKeys.has(`${curISO}_${s.slotId}`)) continue;
        if (curISO === todayISO && toMins(s.end) <= nowMins) continue;
        const w = getSlotWeight(s.type, labMode);
        extraAbsentBySub[s.subjectId] = (extraAbsentBySub[s.subjectId] || 0) + w;
        totalMissed += w;
        missedToday += w;
      }
      if (missedToday > 0) daysAffected++;
      curISO = addDaysISO(curISO, 1);
    }

    const targetPct = settings.targetPct;
    const afterOverall = computeMath(
      base.overall.A,
      base.overall.C + totalMissed,
      Math.max(0, base.overall.R - totalMissed),
      targetPct,
      base.overall.U
    );

    const perSubject = base.subjects
      .filter((s) => extraAbsentBySub[s.subjectId] > 0)
      .map((s) => {
        const miss = extraAbsentBySub[s.subjectId];
        const after = computeMath(s.A, s.C + miss, Math.max(0, s.R - miss), targetPct, s.U);
        return {
          subjectId: s.subjectId,
          name: s.name,
          type: s.type,
          missedWeight: miss,
          beforePct: s.pct,
          afterPct: after.pct,
          breaches: !after.isSafe,
          needToRecover: after.needToRecover,
          impossible: after.impossible,
          beforeSemSafe: s.semSafeBunks,
          afterSemSafe: after.semSafeBunks
        };
      });

    return {
      error: null,
      daysAffected,
      totalMissed,
      beforeOverallPct: base.overall.pct,
      afterOverallPct: afterOverall.pct,
      overallBreaches: !afterOverall.isSafe,
      beforeSemSafe: base.overall.semSafeBunks,
      afterSemSafe: afterOverall.semSafeBunks,
      clampedStart: startISO,
      clampedEnd: endISO,
      perSubject
    };
  }

  /* ---- Commute / Roommate Sync Comparator (Page 1 & Page 4) ---- */
  function calcCommuteSync(myRoutine, friendRoutine, dayName, hideOptional = true) {
    const filterFn = (s) => s && s.day === dayName && s.type !== 'break' &&
      !isBreakSubject(s.subjectId) && !isBreakSubject(s.subjectName) &&
      isValidHHMM(s.start) && isValidHHMM(s.end) &&
      (!hideOptional || s.type !== 'optional');
    const mine = myRoutine.filter(filterFn).sort((a, b) => toMins(a.start) - toMins(b.start));
    const friend = (friendRoutine || []).filter(filterFn).sort((a, b) => toMins(a.start) - toMins(b.start));

    if (!mine.length && !friend.length) {
      return { hasClasses: false, summary: 'No classes for either of you.' };
    }
    if (!mine.length || !friend.length) {
      return {
        hasClasses: true,
        solo: true,
        summary: mine.length ? 'Only you have college today.' : 'Only your roommate has college today.'
      };
    }

    const myStart = Math.min(...mine.map((s) => toMins(s.start)));
    const myEnd = Math.max(...mine.map((s) => toMins(s.end)));
    const frStart = Math.min(...friend.map((s) => toMins(s.start)));
    const frEnd = Math.max(...friend.map((s) => toMins(s.end)));

    const morningDiff = Math.abs(myStart - frStart);
    const earlierStart = Math.min(myStart, frStart);
    const eveningDiff = Math.abs(myEnd - frEnd);
    const laterEnd = Math.max(myEnd, frEnd);

    // Find shared free windows between max(myStart, frStart) and min(myEnd, frEnd)
    const busyIntervals = [...mine, ...friend]
      .map((s) => [toMins(s.start), toMins(s.end)])
      .sort((a, b) => a[0] - b[0]);

    const merged = [];
    for (const iv of busyIntervals) {
      if (!merged.length || iv[0] > merged[merged.length - 1][1]) {
        merged.push([...iv]);
      } else {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], iv[1]);
      }
    }

    const sharedBreaks = [];
    for (let i = 0; i < merged.length - 1; i++) {
      const gapStart = merged[i][1];
      const gapEnd = merged[i + 1][0];
      if (gapEnd - gapStart >= 30) {
        sharedBreaks.push({
          start: minsToHHMM(gapStart),
          end: minsToHHMM(gapEnd),
          mins: gapEnd - gapStart
        });
      }
    }

    return {
      hasClasses: true,
      solo: false,
      pickupTime: format12h(minsToHHMM(earlierStart)),
      morningGapMins: morningDiff,
      morningNote:
        morningDiff === 0
          ? 'Synced start'
          : myStart < frStart
          ? `You start ${fmtDur(morningDiff)} earlier`
          : `Friend starts ${fmtDur(morningDiff)} earlier`,
      dropTime: format12h(minsToHHMM(laterEnd)),
      eveningGapMins: eveningDiff,
      eveningNote:
        eveningDiff === 0
          ? 'Synced exit'
          : myEnd > frEnd
          ? `Friend waits ${fmtDur(eveningDiff)}`
          : `You wait ${fmtDur(eveningDiff)}`,
      sharedBreaks
    };
  }

  function minsToHHMM(m) {
    const h = Math.floor(m / 60);
    const min = m % 60;
    return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }

  function fmtDur(mins) {
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    const r = mins % 60;
    return r ? `${h}h ${r}m` : `${h}h`;
  }

  /* ---- Combined Timetable Comparison (Any Division / Dept / Year) ---- */
  function buildCombinedComparison(myRoutine, friendRoutine, dayName, hideOptional = true) {
    const filterFn = (s) => s && s.day === dayName && s.type !== 'break' &&
      !isBreakSubject(s.subjectId) && !isBreakSubject(s.subjectName) &&
      isValidHHMM(s.start) && isValidHHMM(s.end) &&
      (!hideOptional || s.type !== 'optional');
    const mine = (myRoutine || []).filter(filterFn).sort((a, b) => toMins(a.start) - toMins(b.start));
    const friend = (friendRoutine || []).filter(filterFn).sort((a, b) => toMins(a.start) - toMins(b.start));
    const sync = calcCommuteSync(myRoutine || [], friendRoutine || [], dayName, hideOptional);

    if (!mine.length && !friend.length) {
      return {
        day: dayName,
        hasClasses: false,
        slices: [],
        commonFree: [],
        bothFreeMins: 0,
        bothBusyCount: 0,
        onlyMeCount: 0,
        onlyFriendCount: 0,
        sync
      };
    }

    const ptsSet = new Set();
    for (const s of [...mine, ...friend]) {
      const a = toMins(s.start);
      const b = toMins(s.end);
      if (b > a) {
        ptsSet.add(a);
        ptsSet.add(b);
      }
    }
    const pts = Array.from(ptsSet).sort((a, b) => a - b);

    const rawSlices = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      if (b - a < 5) continue;
      const mySlot = mine.find((s) => toMins(s.start) < b && toMins(s.end) > a) || null;
      const friendSlot = friend.find((s) => toMins(s.start) < b && toMins(s.end) > a) || null;
      let status = 'both_free';
      if (mySlot && friendSlot) status = 'both_busy';
      else if (mySlot) status = 'only_me';
      else if (friendSlot) status = 'only_friend';

      rawSlices.push({
        startMin: a,
        endMin: b,
        start: minsToHHMM(a),
        end: minsToHHMM(b),
        mins: b - a,
        durLabel: fmtDur(b - a),
        status,
        mySlot,
        friendSlot
      });
    }

    const slices = [];
    for (const sl of rawSlices) {
      const prev = slices[slices.length - 1];
      const sameMy = (prev && prev.mySlot ? prev.mySlot.slotId : null) === (sl.mySlot ? sl.mySlot.slotId : null);
      const sameFr = (prev && prev.friendSlot ? prev.friendSlot.slotId : null) === (sl.friendSlot ? sl.friendSlot.slotId : null);
      if (prev && prev.status === sl.status && sameMy && sameFr && prev.endMin === sl.startMin) {
        prev.endMin = sl.endMin;
        prev.end = sl.end;
        prev.mins = prev.endMin - prev.startMin;
        prev.durLabel = fmtDur(prev.mins);
      } else {
        slices.push(sl);
      }
    }

    const commonFree = slices.filter((s) => s.status === 'both_free');
    const bothFreeMins = commonFree.reduce((acc, s) => acc + s.mins, 0);
    const bothBusyCount = slices.filter((s) => s.status === 'both_busy').length;
    const onlyMeCount = slices.filter((s) => s.status === 'only_me').length;
    const onlyFriendCount = slices.filter((s) => s.status === 'only_friend').length;

    return {
      day: dayName,
      hasClasses: true,
      slices,
      commonFree,
      bothFreeMins,
      bothBusyCount,
      onlyMeCount,
      onlyFriendCount,
      sync
    };
  }

  /* ---- Ultra-Compact v4 Alphanumeric QR Payloads (Pure QR Alphanumeric = ~55% Smaller Grid!) ---- */
  function qrClean(str, maxLen = 18) {
    return String(str || '')
      .toUpperCase()
      .replace(/&/g, '+')
      .replace(/[•|]/g, '-')
      .replace(/[^0-9A-Z .+\-/:]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function packV4Slots(slots) {
    const subs = [];
    const rooms = [];
    // Single base36 char per index => at most 36 subjects / 36 rooms.
    const getSub = (v) => {
      const k = qrClean(v || 'CLASS', 14) || 'CLASS';
      let i = subs.indexOf(k);
      if (i < 0) {
        if (subs.length >= 36) throw new Error('Too many subjects for QR — use share link');
        i = subs.length;
        subs.push(k);
      }
      return i;
    };
    const getRoom = (v) => {
      const k = qrClean(v || '', 11);
      if (!k) return -1;
      let i = rooms.indexOf(k);
      if (i < 0) {
        if (rooms.length >= 36) throw new Error('Too many rooms for QR — use share link');
        i = rooms.length;
        rooms.push(k);
      }
      return i;
    };
    const packable = (slots || []).filter((s) => s &&
      s.type !== 'break' && !isBreakSubject(s.subjectId) && !isBreakSubject(s.subjectName));
    for (const s of packable) {
      if (s.day === 'Sun' || s.day === 'Sunday') {
        throw new Error('Sunday classes are not supported in QR — use share link');
      }
      if (!DAYS.includes(s.day)) throw new Error(`Invalid day for QR: ${s.day}`);
      if (!isValidHHMM(s.start) || !isValidHHMM(s.end) || toMins(s.end) <= toMins(s.start)) {
        throw new Error(`Invalid class time for QR: ${s.start}-${s.end}`);
      }
    }
    const blob = packable.map((s) => {
      const d = DAYS.indexOf(s.day);
      const ty = s.type === 'lab' ? 1 : s.type === 'optional' ? 2 : 0;
      const dt = d * 3 + ty;
      const stM = toMins(s.start);
      const enM = toMins(s.end);
      const st5 = Math.max(0, Math.min(191, Math.round((stM - 420) / 5)));
      const dur5 = Math.max(1, Math.min(72, Math.round(Math.max(5, enM - stM) / 5)));
      const packed = ((dt * 192) + st5) * 72 + (dur5 - 1);
      const p4 = packed.toString(36).toUpperCase().padStart(4, '0');
      const si = getSub(s.subjectId).toString(36).toUpperCase();
      const riNum = getRoom(s.room);
      const ri = riNum < 0 ? '-' : riNum.toString(36).toUpperCase();
      return p4 + si + ri;
    }).join('');
    return { subs, rooms, blob };
  }

  function unpackV4Slots(subsStr, roomsStr, blob, prefix = 'qr') {
    const subs = subsStr ? subsStr.split('%') : [];
    const rooms = roomsStr ? roomsStr.split('%') : [];
    const out = [];
    const cleanBlob = String(blob || '').trim().toUpperCase();
    for (let i = 0; i + 6 <= cleanBlob.length; i += 6) {
      const chunk = cleanBlob.slice(i, i + 6);
      if (!/^[0-9A-Z]{4}[0-9A-Z][0-9A-Z-]$/.test(chunk)) continue;
      const packed = parseInt(chunk.slice(0, 4), 36);
      const si = parseInt(chunk[4], 36);
      const ri = chunk[5] === '-' ? -1 : parseInt(chunk[5], 36);
      if (isNaN(packed) || isNaN(si) || si >= subs.length) continue;
      const dur5 = (packed % 72) + 1;
      const rem = Math.floor(packed / 72);
      const st5 = rem % 192;
      const dt = Math.floor(rem / 192);
      const dayIdx = Math.floor(dt / 3);
      const tyIdx = dt % 3;
      if (dayIdx > 5 || tyIdx > 2) continue;
      const day = DAYS[dayIdx];
      const type = tyIdx === 1 ? 'lab' : tyIdx === 2 ? 'optional' : 'theory';
      const startMins = 420 + st5 * 5;
      const endMins = startMins + dur5 * 5;
      const start = minsToHHMM(startMins);
      const end = minsToHHMM(endMins);
      if (!isValidHHMM(start) || !isValidHHMM(end) || endMins <= startMins) continue;
      const sub = cleanStr(subs[si], 60) || 'CLASS';
      if (isBreakSubject(sub)) continue;
      const room = ri >= 0 ? cleanStr(rooms[ri] || '', 60) : '';
      out.push({
        slotId: `${prefix}_${day}_${start.replace(':', '')}_${out.length}`,
        day,
        start,
        end,
        subjectId: sub,
        subjectName: sub,
        room,
        faculty: '',
        type
      });
    }
    return out;
  }

  function isoTo8(iso) {
    return String(iso || '').replace(/[^0-9]/g, '').slice(0, 8);
  }

  function d8ToIso(d8) {
    const s = String(d8 || '').replace(/[^0-9]/g, '');
    if (s.length !== 8) return '';
    const iso = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
    return isValidISODate(iso) ? iso : '';
  }

  function restoreHHMM(v) {
    const s = String(v || '');
    if (s.includes(':')) return isValidHHMM(s) ? normHHMM(s) : '';
    if (/^\d{4}$/.test(s)) {
      const hhmm = `${s.slice(0, 2)}:${s.slice(2)}`;
      return isValidHHMM(hhmm) ? hhmm : '';
    }
    return '';
  }

  function unpackSlotsFromQR(rows, prefix = 'qr') {
    const out = [];
    for (const row of (rows || [])) {
      if (!Array.isArray(row)) continue;
      const day = DAYS[row[0]];
      const start = restoreHHMM(row[1]);
      const end = restoreHHMM(row[2]);
      const subjectId = cleanStr(row[3], 60);
      if (!day || !start || !end || toMins(end) <= toMins(start) || !subjectId) continue;
      if (isBreakSubject(subjectId)) continue;
      const type = row[6] === 'L' ? 'lab' : row[6] === 'O' ? 'optional' : 'theory';
      out.push({
        slotId: `${prefix}_${day}_${start.replace(':', '')}_${out.length}`,
        day,
        start,
        end,
        subjectId,
        subjectName: subjectId,
        room: cleanStr(row[4], 60),
        faculty: cleanStr(row[5], 60),
        type
      });
    }
    return out;
  }

  function encodeRoutineQR(profileName, routine) {
    const prof = qrClean(profileName || 'BNKBUD', 20);
    const { subs, rooms, blob } = packV4Slots(routine || []);
    return `B4R$${prof}$${subs.join('%')}$${rooms.join('%')}$${blob}`;
  }

  function encodeDayQR(profileName, day, routine) {
    const prof = qrClean(profileName || 'BNKBUD', 20);
    const dayIdx = Math.max(0, DAYS.indexOf(day));
    const filtered = (routine || []).filter((s) => s.day === day);
    const { subs, rooms, blob } = packV4Slots(filtered);
    return `B4D$${prof}$${dayIdx}$${subs.join('%')}$${rooms.join('%')}$${blob}`;
  }

  function encodeSubjectQR(profileName, subjectId, routine) {
    const prof = qrClean(profileName || 'BNKBUD', 20);
    const cleanSub = qrClean(subjectId || 'SUB', 16);
    const filtered = (routine || []).filter((s) => s.subjectId === subjectId);
    const { subs, rooms, blob } = packV4Slots(filtered);
    return `B4S$${prof}$${cleanSub}$${subs.join('%')}$${rooms.join('%')}$${blob}`;
  }

  function encodeExamsQR(profileName, examSchedules, exams) {
    const prof = qrClean(profileName || 'BNKBUD', 20);
    const es = (examSchedules || []).map((x) => {
      const ty = qrClean(x.type || 'UT', 4);
      const nm = qrClean(x.name || 'EXAM', 14).replace(/:/g, ' ');
      const dts = cleanDateList(x.dates, 60).map(isoTo8).filter(Boolean).join('.');
      return `${ty}:${nm}:${dts}`;
    }).join('%');
    const ex = (exams || []).map((x) => {
      const id = qrClean(x.id || 'EX', 8).replace(/:/g, '');
      const nm = qrClean(x.name || 'EXAM', 14).replace(/:/g, ' ');
      const dt = isValidISODate(x.date) ? isoTo8(x.date) : '';
      const un = (Array.isArray(x.units) ? x.units : [1, 2]).join('.');
      const pr = qrClean(x.preset || 'UT', 4);
      return `${id}:${nm}:${dt}:${un}:${pr}`;
    }).join('%');
    return `B4E$${prof}$${es}$${ex}`;
  }

  function encodeAcademicQR(profileName, settings) {
    const prof = qrClean(profileName || 'BNKBUD', 20);
    const st = isoTo8(isValidISODate(settings && settings.semesterStart) ? settings.semesterStart : '2027-01-04');
    const en = isoTo8(isValidISODate(settings && settings.semesterEnd) ? settings.semesterEnd : '2027-04-30');
    const hols = cleanDateList(settings && settings.holidays, 366)
      .map(isoTo8).filter(Boolean).join('.');
    return `B4A$${prof}$${st}$${en}$${hols}`;
  }

  function decodeAnyQR(text) {
    const raw = String(text || '').trim();
    if (!raw) throw new Error('Empty QR payload');
    if (raw.length > 20000) throw new Error('QR payload too large');

    /* v4 Ultra-Compact Alphanumeric Format */
    if (raw.startsWith('B4')) {
      const parts = raw.split('$');
      const tag = parts[0];
      const profileName = cleanStr(parts[1], 60) || 'Imported Profile';

      if (tag === 'B4R') {
        const routine = unpackV4Slots(parts[2] || '', parts[3] || '', parts[4] || '', 'qr');
        if (!routine.length) throw new Error('Empty routine QR');
        return { kind: 'routine', profileName, routine };
      }
      if (tag === 'B4D') {
        const day = DAYS[Number(parts[2])];
        if (!day) throw new Error('Invalid day QR');
        const routine = unpackV4Slots(parts[3] || '', parts[4] || '', parts[5] || '', `qrd_${day}`);
        if (!routine.length) throw new Error('Empty day QR');
        return { kind: 'day', profileName, day, routine };
      }
      if (tag === 'B4S') {
        const subjectId = cleanStr(parts[2], 60) || 'SUB';
        const routine = unpackV4Slots(parts[3] || '', parts[4] || '', parts[5] || '', 'qrs');
        if (!routine.length) throw new Error('Empty subject QR');
        return { kind: 'sub', profileName, subjectId, routine };
      }
      if (tag === 'B4E') {
        const esStr = parts[2] || '';
        const exStr = parts[3] || '';
        const examSchedules = cleanExamSchedules(esStr ? esStr.split('%').filter(Boolean).map((seg, idx) => {
          const [ty, nm, dts] = seg.split(':');
          return {
            id: `qrex_${Date.now()}_${idx}`,
            type: ty || 'UT',
            name: nm || 'Exam',
            dates: dts ? dts.split('.').map(d8ToIso).filter(Boolean) : []
          };
        }) : []);
        const exams = cleanExams(exStr ? exStr.split('%').filter(Boolean).map((seg) => {
          const [id, nm, dt, un, pr] = seg.split(':');
          return {
            id: (id || 'ex_ut').toLowerCase(),
            name: nm || 'Exam',
            date: d8ToIso(dt),
            units: un ? un.split('.').map(Number).filter(Boolean) : [1, 2],
            preset: pr || 'UT'
          };
        }) : []);
        if (!examSchedules.length && !exams.length) throw new Error('Empty exams QR');
        return { kind: 'ex', profileName, examSchedules, exams };
      }
      if (tag === 'B4A') {
        const semesterStart = d8ToIso(parts[2]);
        const semesterEnd = d8ToIso(parts[3]);
        if (!semesterStart || !semesterEnd) throw new Error('Invalid academic calendar QR');
        return {
          kind: 'ac',
          profileName,
          semesterStart,
          semesterEnd,
          holidays: parts[4] ? cleanDateList(parts[4].split('.').map(d8ToIso).filter(Boolean), 366) : []
        };
      }
      throw new Error('Unknown bnkbud v4 QR tag');
    }

    /* Legacy JSON v1 / v2 / v3 Format (Backwards Compatibility) */
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid bnkbud QR payload');
    const profileName = cleanStr(parsed.p, 60) || 'Imported Profile';
    const type = parsed.t || (Array.isArray(parsed.r) ? 'routine' : '');

    if (type === 'routine') {
      if (parsed.v === 3 && typeof parsed.r === 'string') {
        const subs = Array.isArray(parsed.s) ? parsed.s : [];
        const rooms = Array.isArray(parsed.m) ? parsed.m : [];
        const routine = [];
        for (const seg of parsed.r.split(';').filter(Boolean)) {
          const [dStr, stStr, enStr, siStr, riStr, tyStr] = seg.split(',');
          const day = DAYS[Number(dStr)];
          const start = restoreHHMM(stStr);
          const end = restoreHHMM(enStr);
          const sub = cleanStr(subs[Number(siStr)], 60);
          if (!day || !start || !end || toMins(end) <= toMins(start) || !sub) continue;
          if (isBreakSubject(sub)) continue;
          routine.push({
            slotId: `qr_${day}_${start.replace(':', '')}_${routine.length}`,
            day,
            start,
            end,
            subjectId: sub,
            subjectName: sub,
            room: riStr !== '' && riStr != null ? cleanStr(rooms[Number(riStr)], 60) : '',
            faculty: '',
            type: tyStr === 'L' ? 'lab' : tyStr === 'O' ? 'optional' : 'theory'
          });
        }
        if (!routine.length) throw new Error('Empty routine QR');
        return { kind: 'routine', profileName, routine };
      }
      if (!Array.isArray(parsed.r)) throw new Error('Invalid routine QR');
      const routine = unpackSlotsFromQR(parsed.r, 'qr');
      if (!routine.length) throw new Error('Empty routine QR');
      return { kind: 'routine', profileName, routine };
    }
    if (type === 'day') {
      if (!DAYS.includes(parsed.d) || !Array.isArray(parsed.r)) throw new Error('Invalid day QR');
      const routine = unpackSlotsFromQR(parsed.r, `qrd_${parsed.d}`);
      if (!routine.length) throw new Error('Empty day QR');
      return { kind: 'day', profileName, day: parsed.d, routine };
    }
    if (type === 'sub') {
      if (!parsed.s || !Array.isArray(parsed.r)) throw new Error('Invalid subject QR');
      const routine = unpackSlotsFromQR(parsed.r, 'qrs');
      if (!routine.length) throw new Error('Empty subject QR');
      return { kind: 'sub', profileName, subjectId: cleanStr(parsed.s, 60), routine };
    }
    if (type === 'ex') {
      const examSchedules = cleanExamSchedules((Array.isArray(parsed.es) ? parsed.es : [])
        .map((row, idx) => ({
          id: `qrex_${Date.now()}_${idx}`,
          type: Array.isArray(row) ? row[0] : 'UT',
          name: Array.isArray(row) ? row[1] : 'Exam',
          dates: Array.isArray(row) && Array.isArray(row[2]) ? row[2] : []
        })));
      const exams = cleanExams((Array.isArray(parsed.ex) ? parsed.ex : []).map((row) => ({
        id: Array.isArray(row) ? row[0] : 'ex_ut',
        name: Array.isArray(row) ? row[1] : 'Exam',
        date: Array.isArray(row) ? row[2] : '',
        units: Array.isArray(row) && Array.isArray(row[3]) ? row[3] : [1, 2],
        preset: Array.isArray(row) ? row[4] : 'UT'
      })));
      if (!examSchedules.length && !exams.length) throw new Error('Empty exams QR');
      return { kind: 'ex', profileName, examSchedules, exams };
    }
    if (type === 'ac') {
      if (!isValidISODate(parsed.st) || !isValidISODate(parsed.en)) {
        throw new Error('Invalid academic calendar QR');
      }
      return {
        kind: 'ac',
        profileName,
        semesterStart: parsed.st,
        semesterEnd: parsed.en,
        holidays: cleanDateList(parsed.h, 366)
      };
    }
    throw new Error('Unrecognized bnkbud QR format');
  }

  function decodeRoutineQR(text) {
    const res = decodeAnyQR(text);
    if (res.kind !== 'routine') throw new Error('Not a full routine QR');
    return { profileName: res.profileName, routine: res.routine };
  }

  /* ---- Verified ADYPU Even Semester 2026–27 Pilot Presets (Pages 1–2) ---- */
  function makeUnits(subId, titles) {
    return titles.map((t, i) => ({
      num: i + 1,
      title: t.title,
      topics: t.topics.map((name, j) => ({
        id: `${subId}_u${i + 1}_t${j + 1}`,
        name,
        collegeDone: false,
        selfDone: false
      }))
    }));
  }

  function getPresetData(presetKey) {
    if (presetKey === 'ece') {
      // B.Tech ECE (Div A): 13 theory/wk (221 total) + 3 two-hr labs/wk (51 total) = 323 hrs
      const routine = [
        // Mon (starts 11:30 AM — staggered vs AIDS 9:30 AM!)
        { slotId: 'ece_mon_1', day: 'Mon', start: '11:30', end: '12:30', subjectId: 'MEC', subjectName: 'Microelectronics & Circuits', room: 'ULC 5-04', faculty: 'Dr. RK', type: 'theory' },
        { slotId: 'ece_mon_2', day: 'Mon', start: '13:30', end: '14:30', subjectId: 'DSA', subjectName: 'Data Structures & Algorithms', room: 'ULC 5-04', faculty: 'Prof. SM', type: 'theory' },
        { slotId: 'ece_mon_3', day: 'Mon', start: '14:30', end: '16:30', subjectId: 'MEC Lab', subjectName: 'MEC Lab (2 Hr)', room: 'ECE Lab 1', faculty: 'Dr. RK', type: 'lab' },
        // Tue
        { slotId: 'ece_tue_1', day: 'Tue', start: '09:30', end: '10:30', subjectId: 'SPA', subjectName: 'Signal Processing & Analysis', room: 'ULC 5-06', faculty: 'Prof. AD', type: 'theory' },
        { slotId: 'ece_tue_2', day: 'Tue', start: '10:30', end: '11:30', subjectId: 'MM', subjectName: 'Microprocessors & Microcontrollers', room: 'ULC 5-06', faculty: 'Prof. VP', type: 'theory' },
        { slotId: 'ece_tue_3', day: 'Tue', start: '14:30', end: '15:30', subjectId: 'MEC', subjectName: 'Microelectronics & Circuits', room: 'ULC 5-06', faculty: 'Dr. RK', type: 'theory' },
        { slotId: 'ece_tue_4', day: 'Tue', start: '15:30', end: '16:30', subjectId: 'Library', subjectName: 'Library / Self Study', room: 'Central Lib', faculty: '-', type: 'optional' },
        // Wed (starts 2:30 PM — staggered vs AIDS 9:30 AM!)
        { slotId: 'ece_wed_1', day: 'Wed', start: '14:30', end: '15:30', subjectId: 'DSA', subjectName: 'Data Structures & Algorithms', room: 'ULC 5-04', faculty: 'Prof. SM', type: 'theory' },
        { slotId: 'ece_wed_2', day: 'Wed', start: '15:30', end: '17:30', subjectId: 'DSA Lab', subjectName: 'DSA Lab (2 Hr)', room: 'Comp Lab 2', faculty: 'Prof. SM', type: 'lab' },
        // Thu (1 hr lunch window 12:30-13:30)
        { slotId: 'ece_thu_1', day: 'Thu', start: '09:30', end: '10:30', subjectId: 'MEC', subjectName: 'Microelectronics & Circuits', room: 'ULC 5-04', faculty: 'Dr. RK', type: 'theory' },
        { slotId: 'ece_thu_2', day: 'Thu', start: '10:30', end: '11:30', subjectId: 'SPA', subjectName: 'Signal Processing & Analysis', room: 'ULC 5-04', faculty: 'Prof. AD', type: 'theory' },
        { slotId: 'ece_thu_3', day: 'Thu', start: '11:30', end: '12:30', subjectId: 'MM', subjectName: 'Microprocessors & Microcontrollers', room: 'ULC 5-04', faculty: 'Prof. VP', type: 'theory' },
        { slotId: 'ece_thu_4', day: 'Thu', start: '13:30', end: '14:30', subjectId: 'DSA', subjectName: 'Data Structures & Algorithms', room: 'ULC 5-04', faculty: 'Prof. SM', type: 'theory' },
        { slotId: 'ece_thu_5', day: 'Thu', start: '14:30', end: '16:30', subjectId: 'MM Lab', subjectName: 'MM Lab (2 Hr)', room: 'Embedded Lab', faculty: 'Prof. VP', type: 'lab' },
        // Fri
        { slotId: 'ece_fri_1', day: 'Fri', start: '09:30', end: '10:30', subjectId: 'MEC', subjectName: 'Microelectronics & Circuits', room: 'ULC 5-04', faculty: 'Dr. RK', type: 'theory' },
        { slotId: 'ece_fri_2', day: 'Fri', start: '10:30', end: '11:30', subjectId: 'SPA', subjectName: 'Signal Processing & Analysis', room: 'ULC 5-04', faculty: 'Prof. AD', type: 'theory' },
        { slotId: 'ece_fri_3', day: 'Fri', start: '11:30', end: '12:30', subjectId: 'MM', subjectName: 'Microprocessors & Microcontrollers', room: 'ULC 5-04', faculty: 'Prof. VP', type: 'theory' },
        { slotId: 'ece_fri_4', day: 'Fri', start: '14:00', end: '16:00', subjectId: 'Mini Project Lab', subjectName: 'Mini Project Lab', room: 'Project Bay', faculty: 'Mentor', type: 'optional' },
        { slotId: 'ece_fri_5', day: 'Fri', start: '16:00', end: '17:00', subjectId: 'SPCR', subjectName: 'Expert Session / SPCR', room: 'Auditorium', faculty: 'T&P', type: 'optional' }
      ];

      const academics = [
        { subjectId: 'MEC', name: 'Microelectronics & Circuits', shortCode: 'MEC', units: makeUnits('MEC', [
          { title: 'MOSFET Physics & Models', topics: ['MOS Capacitance & Threshold', 'Small-Signal Model', 'Body Effect'] },
          { title: 'Single-Stage Amplifiers', topics: ['Common Source Stage', 'Source Follower', 'Cascode Topology'] },
          { title: 'Differential Amplifiers', topics: ['Basic Diff Pair', 'CMRR & Active Loads', 'Gilbert Cell Intro'] },
          { title: 'Frequency Response & Feedback', topics: ['Miller Theorem', 'Feedback Topologies', 'Stability & Phase Margin'] },
          { title: 'Op-Amp Design & Oscillators', topics: ['Two-Stage CMOS Op-Amp', 'RC & LC Oscillators', 'Bandgap Reference'] }
        ]) },
        { subjectId: 'DSA', name: 'Data Structures & Algorithms', shortCode: 'DSA', units: makeUnits('DSA', [
          { title: 'Complexity & Linear Structures', topics: ['Asymptotic Analysis', 'Linked Lists', 'Stacks & Queues'] },
          { title: 'Trees & Balanced BSTs', topics: ['Binary Trees & Traversals', 'AVL Rotations', 'Heaps & Priority Queues'] },
          { title: 'Hashing & Sorting', topics: ['Collision Resolution', 'Merge & Quick Sort', 'Radix & Counting Sort'] },
          { title: 'Graphs & Shortest Paths', topics: ['BFS & DFS', 'Dijkstra & Bellman-Ford', 'MST (Prim & Kruskal)'] },
          { title: 'Dynamic Programming & Greedy', topics: ['Memoization vs Tabulation', 'Knapsack & LCS', 'Greedy Interval Scheduling'] }
        ]) },
        { subjectId: 'SPA', name: 'Signal Processing & Analysis', shortCode: 'SPA', units: makeUnits('SPA', [
          { title: 'Discrete-Time Signals & Systems', topics: ['LTI Properties', 'Convolution Sum', 'Difference Equations'] },
          { title: 'Z-Transform & Stability', topics: ['ROC Properties', 'Inverse Z-Transform', 'Pole-Zero Analysis'] },
          { title: 'DFT & FFT Algorithms', topics: ['DFT Properties', 'Radix-2 DIT FFT', 'Circular Convolution'] },
          { title: 'IIR Filter Design', topics: ['Butterworth & Chebyshev', 'Bilinear Transform', 'Impulse Invariance'] },
          { title: 'FIR Filter Design', topics: ['Windowing Techniques', 'Linear Phase FIR', 'Filter Realization Structures'] }
        ]) },
        { subjectId: 'MM', name: 'Microprocessors & Microcontrollers', shortCode: 'MM', units: makeUnits('MM', [
          { title: '8086 Architecture', topics: ['BIU & EU', 'Segmented Memory', 'Addressing Modes'] },
          { title: 'Assembly & Interrupts', topics: ['Instruction Set', 'Macros & Procedures', '8259 Interrupt Controller'] },
          { title: '8051 Microcontroller', topics: ['Internal RAM & SFRs', 'Timers & Counters', 'Serial Communication'] },
          { title: 'Peripheral Interfacing', topics: ['8255 PPI', 'ADC / DAC Interfacing', 'LCD & Keypad Driver'] },
          { title: 'ARM Cortex-M Overview', topics: ['RISC Pipeline', 'NVIC & GPIO', 'Embedded RTOS Basics'] }
        ]) }
      ];

      return {
        profileName: 'B.Tech ECE (Div A) • ADYPU',
        routine,
        academics,
        exams: [
          { id: 'ex_ut', name: 'Unit Test (UT)', date: '2027-02-15', units: [1, 2], preset: 'UT' },
          { id: 'ex_mid', name: 'Mid Term Exam', date: '2027-03-18', units: [3, 4, 5], preset: 'MID' },
          { id: 'ex_end', name: 'End Term Exam', date: '2027-05-05', units: [1, 2, 3, 4, 5], preset: 'END' }
        ],
        practicals: [
          { id: 'pr_1', subjectId: 'MEC Lab', title: 'Exp 1: Common Source MOSFET Amplifier', stage: 2, due: '2027-01-25' },
          { id: 'pr_2', subjectId: 'DSA Lab', title: 'Exp 2: AVL Tree & Graph BFS/DFS', stage: 1, due: '2027-02-02' },
          { id: 'pr_3', subjectId: 'MM Lab', title: 'Exp 1: 8051 Timer & LED Interfacing', stage: 0, due: '2027-02-08' }
        ],
        assignments: [
          { id: 'as_1', subjectId: 'MEC', title: 'Assignment 1: Small-Signal Equivalent Circuits', due: '2027-01-28', done: false },
          { id: 'as_2', subjectId: 'DSA', title: 'Assignment 1: Time Complexity & Tree Problems', due: '2027-02-04', done: true }
        ]
      };
    }

    // Default: ADYPU SY AIDS (Div C) Even Semester 2026-27 (W.E.F. 4/1/2027, Ver 3)
    // 11 Theory/wk (OS x2, AI x3, CM x3, DBMS x3) + 2 two-hr Labs/wk (DBMS Lab, OS Lab)
    const routine = [
      // Monday
      { slotId: 'aids_mon_1', day: 'Mon', start: '09:30', end: '11:30', subjectId: 'Mini Project-II', subjectName: 'Mini Project-II', room: '', faculty: '-', type: 'optional' },
      { slotId: 'aids_mon_2', day: 'Mon', start: '11:30', end: '12:30', subjectId: 'CM', subjectName: 'Computational Mathematics', room: 'ULC 6-109', faculty: 'Dr. Vishal Ingale (VI)', type: 'theory' },
      { slotId: 'aids_mon_3', day: 'Mon', start: '13:30', end: '15:30', subjectId: 'MDMC Minor', subjectName: 'MDMC- Minor', room: '', faculty: 'AAK/PK/YM/PP/AG/RA', type: 'optional' },
      { slotId: 'aids_mon_4', day: 'Mon', start: '15:30', end: '17:30', subjectId: 'DBMS Lab', subjectName: 'DBMS Lab (2 Hr)', room: 'Computer Lab', faculty: 'Mr. IP (IP)', type: 'lab' },
      // Tuesday
      { slotId: 'aids_tue_1', day: 'Tue', start: '09:30', end: '10:30', subjectId: 'OS', subjectName: 'Operating System & System Programming', room: 'ULC 1-608', faculty: 'Dr. Pradip Salve (PS)', type: 'theory' },
      { slotId: 'aids_tue_2', day: 'Tue', start: '10:30', end: '11:30', subjectId: 'AI', subjectName: 'Artificial Intelligence', room: 'ULC 1-608', faculty: 'Dr. Ajitkumar Pundge (AP)', type: 'theory' },
      { slotId: 'aids_tue_3', day: 'Tue', start: '11:30', end: '12:30', subjectId: 'CM', subjectName: 'Computational Mathematics', room: 'ULC 1-608', faculty: 'Dr. Vishal Ingale (VI)', type: 'theory' },
      { slotId: 'aids_tue_4', day: 'Tue', start: '13:30', end: '15:30', subjectId: 'MDMC Minor', subjectName: 'MDMC- Minor', room: '', faculty: 'AAK/PK/YM/PP/AG/RA', type: 'optional' },
      { slotId: 'aids_tue_5', day: 'Tue', start: '15:30', end: '16:30', subjectId: 'DBMS', subjectName: 'Database System & Application', room: 'ULC 1-608', faculty: 'Mr. IP (IP)', type: 'theory' },
      { slotId: 'aids_tue_6', day: 'Tue', start: '16:30', end: '17:30', subjectId: 'Library', subjectName: 'Library', room: 'Central Lib', faculty: '-', type: 'optional' },
      // Wednesday
      { slotId: 'aids_wed_1', day: 'Wed', start: '09:30', end: '12:30', subjectId: 'Mini Project-II', subjectName: 'Mini Project-II', room: '', faculty: '-', type: 'optional' },
      { slotId: 'aids_wed_2', day: 'Wed', start: '14:30', end: '15:30', subjectId: 'AI', subjectName: 'Artificial Intelligence', room: 'ULC 1-505', faculty: 'Dr. Ajitkumar Pundge (AP)', type: 'theory' },
      { slotId: 'aids_wed_3', day: 'Wed', start: '15:30', end: '16:30', subjectId: 'DBMS', subjectName: 'Database System & Application', room: 'ULC 1-505', faculty: 'Mr. IP (IP)', type: 'theory' },
      { slotId: 'aids_wed_4', day: 'Wed', start: '16:30', end: '17:30', subjectId: 'Library', subjectName: 'Library', room: 'Central Lib', faculty: '-', type: 'optional' },
      // Thursday
      { slotId: 'aids_thu_1', day: 'Thu', start: '09:30', end: '11:30', subjectId: 'OS Lab', subjectName: 'OS Lab (2 Hr)', room: 'Computer Lab', faculty: 'Dr. Pradip Salve (PS)', type: 'lab' },
      { slotId: 'aids_thu_2', day: 'Thu', start: '11:30', end: '12:30', subjectId: 'CM', subjectName: 'Computational Mathematics', room: 'ULC 7-13', faculty: 'Dr. Vishal Ingale (VI)', type: 'theory' },
      { slotId: 'aids_thu_3', day: 'Thu', start: '13:30', end: '14:30', subjectId: 'AI', subjectName: 'Artificial Intelligence', room: 'ULC 7-13', faculty: 'Dr. Ajitkumar Pundge (AP)', type: 'theory' },
      { slotId: 'aids_thu_4', day: 'Thu', start: '14:30', end: '15:30', subjectId: 'OS', subjectName: 'Operating System & System Programming', room: 'ULC 7-13', faculty: 'Dr. Pradip Salve (PS)', type: 'theory' },
      { slotId: 'aids_thu_5', day: 'Thu', start: '15:30', end: '16:30', subjectId: 'DBMS', subjectName: 'Database System & Application', room: 'ULC 7-13', faculty: 'Mr. IP (IP)', type: 'theory' },
      { slotId: 'aids_thu_6', day: 'Thu', start: '16:30', end: '17:30', subjectId: 'Library', subjectName: 'Library', room: 'Central Lib', faculty: '-', type: 'optional' },
      // Friday
      { slotId: 'aids_fri_1', day: 'Fri', start: '09:30', end: '12:30', subjectId: 'Expert Session', subjectName: 'Expert Session', room: '', faculty: '-', type: 'optional' },
      { slotId: 'aids_fri_2', day: 'Fri', start: '13:30', end: '17:30', subjectId: 'SPCR / Project', subjectName: 'SPCR / Technical Activity / Project', room: '', faculty: '-', type: 'optional' }
    ];

    const academics = [
      { subjectId: 'DBMS', name: 'Database System & Application', shortCode: 'DBMS', units: makeUnits('DBMS', [
        { title: 'Introduction & ER Model', topics: ['Introduction to DBMS & File Systems', 'ER Diagrams, Entities & Attributes'] },
        { title: 'Relational Model & SQL', topics: ['Relational Algebra, DDL, DML', 'Complex SQL Queries & Subqueries'] },
        { title: 'Normalization & Transactions', topics: ['Functional Dependencies (1NF, 2NF, 3NF)', 'BCNF & 4NF Normalization', 'Transaction Management & ACID', 'Concurrency Control & Locking'] },
        { title: 'Query Processing & NoSQL', topics: ['Query Optimization & Indexing', 'B+ Trees & Hashing', 'Document & Key-Value NoSQL'] },
        { title: 'Recovery & Database Security', topics: ['Log-Based Recovery & Checkpoints', 'SQL Injection & Access Control'] }
      ]) },
      { subjectId: 'OS', name: 'Operating Systems', shortCode: 'OS', units: makeUnits('OS', [
        { title: 'OS Architecture & Processes', topics: ['Kernel Modes & System Calls', 'Process States & PCB', 'Threads & Multithreading'] },
        { title: 'CPU Scheduling & Sync', topics: ['FCFS, SJF, RR & Priority', 'Critical Section & Semaphores', 'Classic Sync Problems'] },
        { title: 'Deadlocks', topics: ['Coffman Conditions', 'Banker\'s Algorithm', 'Detection & Recovery'] },
        { title: 'Memory Management', topics: ['Paging & Segmentation', 'Virtual Memory & Page Replacement', 'Thrashing & Working Sets'] },
        { title: 'File Systems & Disk I/O', topics: ['Allocation Methods', 'Disk Scheduling (SCAN, C-SCAN)', 'Linux File Permissions'] }
      ]) },
      { subjectId: 'CM', name: 'Computational Mathematics', shortCode: 'CM', units: makeUnits('CM', [
        { title: 'Linear Algebra Foundations', topics: ['Eigenvalues & Eigenvectors', 'SVD & Matrix Decomposition'] },
        { title: 'Numerical Methods', topics: ['Newton-Raphson & Bisection', 'Gauss-Seidel & LU Factorization'] },
        { title: 'Probability Distributions', topics: ['Bayes Theorem', 'Normal, Poisson & Binomial'] },
        { title: 'Statistical Inference', topics: ['Hypothesis Testing (t, chi-square)', 'ANOVA & Confidence Intervals'] },
        { title: 'Optimization Techniques', topics: ['Gradient Descent', 'Simplex Method & Convexity'] }
      ]) },
      { subjectId: 'AI', name: 'Artificial Intelligence', shortCode: 'AI', units: makeUnits('AI', [
        { title: 'Intelligent Agents & Search', topics: ['PEAS & Agent Types', 'Uninformed Search (BFS/DFS/UCS)'] },
        { title: 'Heuristic & Adversarial Search', topics: ['A* & Admissible Heuristics', 'Minimax & Alpha-Beta Pruning'] },
        { title: 'Knowledge Representation', topics: ['Propositional & First-Order Logic', 'Resolution & Unification'] },
        { title: 'Probabilistic Reasoning', topics: ['Bayesian Networks', 'Hidden Markov Models'] },
        { title: 'Planning & Learning Intro', topics: ['STRIPS & Planning Graphs', 'Reinforcement Learning Basics'] }
      ]) }
    ];

    return {
      profileName: 'SY AIDS (Div C) • ADYPU',
      routine,
      academics,
      exams: [
        { id: 'ex_ut', name: 'Unit Test (UT)', date: '2027-02-15', units: [1, 2], preset: 'UT' },
        { id: 'ex_mid', name: 'Mid Term Exam', date: '2027-03-18', units: [3, 4, 5], preset: 'MID' },
        { id: 'ex_end', name: 'End Term Exam', date: '2027-05-05', units: [1, 2, 3, 4, 5], preset: 'END' }
      ],
      practicals: [
        { id: 'pr_1', subjectId: 'DBMS Lab', title: 'Exp 1: ER to Relational Schema & DDL', stage: 2, due: '2027-01-22' },
        { id: 'pr_2', subjectId: 'DBMS Lab', title: 'Exp 2: Joins, Views & Nested SQL Queries', stage: 1, due: '2027-01-29' },
        { id: 'pr_3', subjectId: 'OS Lab', title: 'Exp 1: Linux System Calls (fork, exec, wait)', stage: 1, due: '2027-02-03' },
        { id: 'pr_4', subjectId: 'OS Lab', title: 'Exp 2: CPU Scheduling Simulator in C', stage: 0, due: '2027-02-10' }
      ],
      assignments: [
        { id: 'as_1', subjectId: 'DBMS', title: 'Assignment 1: Normalization up to BCNF', due: '2027-01-30', done: false },
        { id: 'as_2', subjectId: 'OS', title: 'Assignment 1: Process Synchronization Problems', due: '2027-02-05', done: false },
        { id: 'as_3', subjectId: 'AI', title: 'Assignment 1: A* & Alpha-Beta Trace', due: '2027-02-08', done: true }
      ]
    };
  }

  async function loadPreset(presetKey, seedSampleAttendance = false) {
    const data = getPresetData(presetKey);
    const friendKey = presetKey === 'ece' ? 'aids' : 'ece';
    const friendData = getPresetData(friendKey);

    await clearStore('routine');
    await clearStore('academics');
    await clearStore('attendance');
    await clearStore('files');

    for (const slot of data.routine) await putItem('routine', slot);
    for (const ac of data.academics) {
      await putItem('academics', Object.assign({}, ac, { subjectName: ac.subjectName || ac.name || ac.subjectId }));
    }

    await setSetting('initialized', true);
    await setSetting('presetKey', presetKey);
    await setSetting('profileName', data.profileName);
    await setSetting('semesterStart', '2027-01-04');
    await setSetting('semesterEnd', '2027-04-30');
    await setSetting('targetPct', 75);
    await setSetting('labWeightMode', 'hourly');
    await setSetting('hideOptional', false);
    await setSetting('holidays', ['2027-01-26', '2027-02-19', '2027-03-24', '2027-04-14']);
    await setSetting('exams', data.exams);
    // Derived exam blocks so exam days actually block classes/bunk math
    await setSetting('examSchedules', data.exams.map((ex) => ({
      id: `sched_${ex.id}`,
      type: ex.preset || 'UT',
      name: ex.name,
      dates: [ex.date]
    })));
    await setSetting('practicals', data.practicals);
    await setSetting('assignments', data.assignments);
    // Clear stale per-user state from whatever was loaded before
    await setSetting('reschedules', []);
    await setSetting('compareFriends', []);
    await setSetting('examPrep', {});
    await setSetting('commuteFriend', {
      name: friendData.profileName,
      routine: friendData.routine
    });

    if (seedSampleAttendance) {
      // Optional demo logs from Week 1 of semester (4 Jan – 8 Jan 2027) so Bunk Calc shows live math immediately
      const demoDates = ['2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'];
      let idx = 0;
      for (const iso of demoDates) {
        const day = getDayName(iso);
        const slots = data.routine.filter((s) => s.day === day && s.type !== 'optional');
        for (const s of slots) {
          idx++;
          const status = idx % 6 === 0 ? 'bunk' : 'present';
          await putItem('attendance', {
            id: `${iso}_${s.slotId}`,
            date: iso,
            slotId: s.slotId,
            subjectId: s.subjectId,
            subjectName: s.subjectName,
            type: s.type,
            status,
            weight: getSlotWeight(s.type, 'hourly')
          });
        }
      }
    }
  }

  /* ---- Same-Division Classmate Share Link (BNK1 Base64URL) ---- */
  function utf8ToBase64Url(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToUtf8(b64url) {
    let b64 = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodeDivisionShare(data) {
    data = data && typeof data === 'object' ? data : {};
    const st = data.settings && typeof data.settings === 'object' ? data.settings : {};
    const pick = (k) => (data[k] !== undefined ? data[k] : st[k]);
    const routine = cleanSlotList(data.routine, 200);
    const routineIds = new Set(routine.map((s) => s.slotId));
    const payload = {
      v: 1,
      c: cleanStr(pick('className'), 60),
      d: cleanStr(pick('division'), 60),
      col: cleanStr(pick('college'), 60) || 'ADYPU',
      t: clampNum(pick('targetPct'), 1, 100, 75),
      ss: isValidISODate(pick('semesterStart')) ? pick('semesterStart') : '',
      se: isValidISODate(pick('semesterEnd')) ? pick('semesterEnd') : '',
      h: cleanDateList(pick('holidays'), 200),
      ex: cleanExamSchedules(pick('examSchedules')),
      // Extra fields (v stays 1; older decoders ignore them)
      exm: cleanExams(pick('exams')),
      lw: pick('labWeightMode') === 'session' ? 'session' : 'hourly',
      rs: cleanReschedules(pick('reschedules'), routineIds),
      r: routine.map((s) => {
        const item = {
          id: s.slotId,
          dy: s.day,
          st: s.start,
          en: s.end,
          sid: s.subjectId,
          sn: s.subjectName || s.subjectId,
          rm: s.room || '',
          fc: s.faculty || '',
          ty: s.type || 'theory'
        };
        if (s._origType) item.ot = s._origType;
        return item;
      }),
      ac: (Array.isArray(data.academics) ? data.academics : []).slice(0, 60)
        .filter((a) => a && typeof a === 'object' && cleanStr(a.subjectId, 60))
        .map((a) => {
          const item = {
            id: canonicalSubjectId(a.subjectId),
            n: cleanStr(a.subjectName || a.name || a.subjectId, 60),
            u: (Array.isArray(a.units) ? a.units : []).slice(0, 20).map((u) => ({
              t: cleanStr(u && u.title, 120),
              c: data.includeNotes ? String((u && (u.notes || u.content)) || '').slice(0, 20000) : '',
              s: String((u && u.syllabusText) || '').slice(0, 20000),
              tp: (Array.isArray(u && u.topics) ? u.topics : []).slice(0, 100).map((t) => ({
                id: cleanStr(t && t.id, 60),
                n: cleanStr(t && (t.name || t.title), 120),
                cd: t && t.collegeDone ? 1 : 0,
                sd: t && t.selfDone ? 1 : 0
              })).filter((t) => t.n)
            })),
            sy: String(a.syllabusText || '').slice(0, 20000)
          };
          if (data.includeNotes && a.notes) item.nt = String(a.notes).slice(0, 20000);
          return item;
        })
    };
    return 'BNK1.' + utf8ToBase64Url(JSON.stringify(payload));
  }

  /* Classmate file: ONLY the share payload — never personal attendance,
     settings, files or compare friends. decodeDivisionShare() accepts
     this JSON string directly, so import = decode + join flow. */
  function exportClassmateJSON(data) {
    return JSON.stringify({
      app: 'bnkbud-classmate',
      version: 1,
      exportedAt: new Date().toISOString(),
      share: encodeDivisionShare(data)
    }, null, 2);
  }

  function decodeDivisionShare(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let token = raw.trim();
    if (token.length > 200000) return null;
    // Classmate JSON file wrapper { app:'bnkbud-classmate', share:'BNK1...' }
    if (token.startsWith('{')) {
      try {
        const wrapper = JSON.parse(token);
        if (wrapper && wrapper.app === 'bnkbud-classmate' && typeof wrapper.share === 'string') {
          token = wrapper.share.trim();
        } else {
          return null;
        }
      } catch (e) {
        return null;
      }
    }
    const hashIdx = token.indexOf('#share=');
    if (hashIdx >= 0) token = token.slice(hashIdx + 7);
    if (token.startsWith('share=')) token = token.slice(6);
    token = token.split(/[#&\s]/)[0];
    if (!token.startsWith('BNK1.') || token.length > 200000) return null;
    try {
      const obj = JSON.parse(base64UrlToUtf8(token.slice(5)));
      if (!obj || typeof obj !== 'object' || obj.v !== 1 || !Array.isArray(obj.r)) return null;
      if (obj.r.length > 200) return null;
      const routine = cleanSlotList(obj.r.map((x) => {
        if (!x || typeof x !== 'object') return x;
        const sl = {
          slotId: x.id,
          day: x.dy,
          start: x.st,
          end: x.en,
          subjectId: x.sid,
          subjectName: x.sn || x.sid,
          room: x.rm || '',
          faculty: x.fc || '',
          type: x.ty || 'theory'
        };
        if (x.ot) sl._origType = x.ot;
        return sl;
      }), 200);
      if (!routine.length) return null;
      const routineIds = new Set(routine.map((s) => s.slotId));
      const academics = (Array.isArray(obj.ac) ? obj.ac : []).slice(0, 60)
        .filter((a) => a && typeof a === 'object' && cleanStr(a.id, 60))
        .map((a) => {
          const subjectId = canonicalSubjectId(a.id);
          const name = cleanStr(a.n, 60) || subjectId;
          const rec = {
            subjectId,
            name,
            subjectName: name,
            syllabusText: String(a.sy || '').slice(0, 20000),
            units: (Array.isArray(a.u) ? a.u : []).slice(0, 20).map((u, i) => ({
              num: i + 1,
              unit: i + 1,
              title: cleanStr(u && u.t, 120) || `Unit ${i + 1}`,
              syllabusText: String((u && u.s) || '').slice(0, 20000),
              notes: String((u && u.c) || '').slice(0, 20000),
              topics: (Array.isArray(u && u.tp) ? u.tp : (Array.isArray(u && u.topics) ? u.topics : []))
                .slice(0, 100)
                .map((t, k) => ({
                  id: cleanStr(t && t.id, 60) || `${subjectId}_u${i + 1}_t${k + 1}`,
                  name: cleanStr(t && (t.n || t.name || t.title), 120),
                  collegeDone: !!(t && (t.cd || t.collegeDone)),
                  selfDone: !!(t && (t.sd || t.selfDone))
                }))
                .filter((t) => t.name),
              status: 'todo'
            }))
          };
          if (a.nt) rec.notes = String(a.nt).slice(0, 20000);
          return rec;
        });
      return {
        className: cleanStr(obj.c, 60) || 'Class',
        division: cleanStr(obj.d, 60) || 'Div A',
        college: cleanStr(obj.col, 60) || 'ADYPU',
        targetPct: clampNum(obj.t, 1, 100, 75),
        semesterStart: isValidISODate(obj.ss) ? obj.ss : '',
        semesterEnd: isValidISODate(obj.se) ? obj.se : '',
        holidays: cleanDateList(obj.h, 200),
        examSchedules: cleanExamSchedules(obj.ex),
        exams: cleanExams(obj.exm),
        labWeightMode: obj.lw === 'session' ? 'session' : 'hourly',
        reschedules: cleanReschedules(obj.rs, routineIds),
        routine,
        academics
      };
    } catch (e) {
      return null;
    }
  }

  /* ---- Attendance CSV export ---- */
  function attendanceCSV(logs) {
    const esc = (v) => {
      const str = v === null || v === undefined ? '' : String(v);
      return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const rows = (Array.isArray(logs) ? logs : [])
      .filter((l) => l && typeof l === 'object')
      .slice()
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) ||
        String(a.slotId || '').localeCompare(String(b.slotId || '')));
    const lines = ['date,slotId,subjectId,subjectName,type,status,weight'];
    for (const l of rows) {
      const weight = Number.isFinite(Number(l.weight)) && l.weight !== undefined && l.weight !== null
        ? Number(l.weight) : getSlotWeight(l.type || 'theory');
      lines.push([l.date || '', l.slotId || '', l.subjectId || '',
        l.subjectName || l.subjectId || '', l.type || '', l.status || '', weight]
        .map(esc).join(','));
    }
    return lines.join('\n') + '\n';
  }

  /* ---- Merge a duplicate/OCR subject into the canonical one ----
     Updates routine, attendance, academics and files. Academics content
     (syllabus/notes/unit topics) is merged, not dropped. */
  async function mergeSubjects(fromId, toId) {
    fromId = cleanStr(fromId, 60);
    toId = cleanStr(toId, 60);
    if (!fromId || !toId) throw new Error('mergeSubjects needs both subject ids');
    if (fromId === toId) throw new Error('Cannot merge a subject into itself');
    const [routine, attendance, academics, files] = await Promise.all([
      getAll('routine'), getAll('attendance'), getAll('academics'), getAll('files')
    ]);
    const fromAc = academics.find((a) => a.subjectId === fromId);
    const toAc = academics.find((a) => a.subjectId === toId);
    const fromName = (fromAc && (fromAc.subjectName || fromAc.name)) ||
      (routine.find((s) => s.subjectId === fromId) || {}).subjectName || '';
    const toName = (toAc && (toAc.subjectName || toAc.name)) ||
      (routine.find((s) => s.subjectId === toId) || {}).subjectName ||
      (fromName && fromName !== fromId ? fromName : toId);

    let routineUpdated = 0;
    for (const slot of routine) {
      if (slot.subjectId !== fromId) continue;
      slot.subjectId = toId;
      slot.subjectName = toName;
      await putItem('routine', slot);
      routineUpdated++;
    }
    let attendanceUpdated = 0;
    for (const log of attendance) {
      if (log.subjectId !== fromId) continue;
      log.subjectId = toId;
      log.subjectName = toName;
      await putItem('attendance', log);
      attendanceUpdated++;
    }
    let filesUpdated = 0;
    for (const f of files) {
      if (f.subjectId !== fromId) continue;
      f.subjectId = toId; // fileId intentionally unchanged (unique key)
      await putItem('files', f);
      filesUpdated++;
    }
    let academicsMerged = false;
    if (fromAc && toAc) {
      const joinText = (a, b) => {
        a = String(a || '').trim(); b = String(b || '').trim();
        if (!a) return b;
        if (!b || a === b) return a;
        return `${a}\n\n${b}`;
      };
      toAc.syllabusText = joinText(toAc.syllabusText, fromAc.syllabusText);
      toAc.notes = joinText(toAc.notes, fromAc.notes);
      toAc.name = toName;
      toAc.subjectName = toName;
      const toUnits = Array.isArray(toAc.units) ? toAc.units : [];
      const fromUnits = Array.isArray(fromAc.units) ? fromAc.units : [];
      for (const fu of fromUnits) {
        const num = fu.num || fu.unit;
        let tu = toUnits.find((u) => (u.num || u.unit) === num);
        if (!tu) { toUnits.push(fu); continue; }
        if (!tu.title && fu.title) tu.title = fu.title;
        tu.syllabusText = joinText(tu.syllabusText, fu.syllabusText);
        tu.notes = joinText(tu.notes, fu.notes);
        const seenTopics = new Set((Array.isArray(tu.topics) ? tu.topics : [])
          .map((t) => String(t.name || t.title || '').toLowerCase()));
        tu.topics = Array.isArray(tu.topics) ? tu.topics : [];
        for (const t of (Array.isArray(fu.topics) ? fu.topics : [])) {
          const key = String(t.name || t.title || '').toLowerCase();
          if (key && !seenTopics.has(key)) { tu.topics.push(t); seenTopics.add(key); }
        }
      }
      toAc.units = toUnits;
      await putItem('academics', toAc);
      await deleteItem('academics', fromId);
      academicsMerged = true;
    } else if (fromAc) {
      const rec = Object.assign({}, fromAc, { subjectId: toId, name: toName, subjectName: toName });
      await putItem('academics', rec);
      await deleteItem('academics', fromId);
      academicsMerged = true;
    }
    return { fromId, toId, toName, routineUpdated, attendanceUpdated, filesUpdated, academicsMerged };
  }

  async function resetAllData() {
    await Promise.all([
      clearStore('routine'),
      clearStore('attendance'),
      clearStore('academics'),
      clearStore('files'),
      clearStore('settings')
    ]);
  }

  /* ---- Full JSON Backup & Restore (v2: includes files as base64) ---- */
  async function blobToBase64(blob) {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const CHUNK = 0x8000;
    for (let k = 0; k < bytes.length; k += CHUNK) {
      bin += String.fromCharCode.apply(null, bytes.subarray(k, k + CHUNK));
    }
    return btoa(bin);
  }
  function base64ToBlob(b64, mimeType) {
    const clean = String(b64 || '').replace(/\s/g, '');
    if (clean && (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean) || clean.length % 4 !== 0)) {
      throw new Error('Invalid base64 file data in backup');
    }
    const bin = clean ? atob(clean) : '';
    const bytes = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
    return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
  }

  async function exportBackupJSON() {
    const [routine, attendance, academics, files, settingsRaw] = await Promise.all([
      getAll('routine'),
      getAll('attendance'),
      getAll('academics'),
      getAll('files'),
      getAll('settings')
    ]);
    const settings = {};
    for (const rec of settingsRaw) settings[rec.key] = rec.value;
    const filesOut = [];
    for (const f of files) {
      const { blob, data, ...rest } = f;
      let dataBase64 = '';
      let mimeType = f.mimeType || 'application/octet-stream';
      const raw = blob !== undefined ? blob : data;
      if (raw && typeof raw.arrayBuffer === 'function') {
        dataBase64 = await blobToBase64(raw);
        mimeType = raw.type || mimeType;
      } else if (typeof raw === 'string') {
        dataBase64 = raw;
      } else if (typeof f.dataBase64 === 'string') {
        dataBase64 = f.dataBase64;
      }
      filesOut.push(Object.assign({}, rest, {
        mimeType,
        size: raw && typeof raw.size === 'number' ? raw.size : undefined,
        dataBase64
      }));
    }
    return JSON.stringify(
      {
        app: 'bnkbud',
        version: 2,
        exportedAt: new Date().toISOString(),
        counts: {
          routine: routine.length,
          attendance: attendance.length,
          academics: academics.length,
          files: filesOut.length,
          settings: Object.keys(settings).length
        },
        routine,
        attendance,
        academics,
        files: filesOut,
        settings
      },
      null,
      2
    );
  }

  /* Validates the ENTIRE payload first; the database is only touched once
     everything checks out, then all 5 stores are replaced in one
     transaction. Accepts v1 backups (no files) and v2 (files base64). */
  async function importBackupJSON(jsonString) {
    if (typeof jsonString !== 'string') throw new Error('Invalid bnkbud backup file');
    if (jsonString.length > 50 * 1024 * 1024) throw new Error('Backup file too large (max 50 MB)');
    let payload;
    try {
      payload = JSON.parse(jsonString);
    } catch (e) {
      throw new Error('Invalid bnkbud backup file (not JSON)');
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('Invalid bnkbud backup file');
    }
    if (payload.app !== undefined && payload.app !== 'bnkbud') {
      throw new Error(payload.app === 'bnkbud-classmate'
        ? 'This is a classmate share file, not a full backup — open it via Join Division'
        : 'Invalid bnkbud backup file (wrong app)');
    }
    if (payload.version !== undefined && payload.version !== 1 && payload.version !== 2) {
      throw new Error(`Unsupported backup version: ${payload.version}`);
    }
    const caps = { routine: 500, attendance: 20000, academics: 200, files: 500 };
    for (const key of Object.keys(caps)) {
      if (payload[key] !== undefined && !Array.isArray(payload[key])) {
        throw new Error(`Invalid backup: ${key} must be a list`);
      }
      if (Array.isArray(payload[key]) && payload[key].length > caps[key]) {
        throw new Error(`Invalid backup: too many ${key} records (max ${caps[key]})`);
      }
    }
    if (!Array.isArray(payload.routine)) throw new Error('Invalid bnkbud backup file');
    if (payload.settings !== undefined &&
        (typeof payload.settings !== 'object' || payload.settings === null ||
         Array.isArray(payload.settings))) {
      throw new Error('Invalid backup: settings must be an object');
    }

    // --- validate + clean everything BEFORE touching the DB ---
    const routine = [];
    const seenSlotIds = new Set();
    payload.routine.forEach((raw, idx) => {
      const v = validateSlot(raw);
      if (!v.ok) throw new Error(`Invalid backup: routine[${idx}] ${v.errors.join('; ')}`);
      if (seenSlotIds.has(v.slot.slotId)) v.slot.slotId = genId('slot');
      seenSlotIds.add(v.slot.slotId);
      routine.push(v.slot);
    });

    const attendance = [];
    const seenLogIds = new Set();
    (payload.attendance || []).forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`Invalid backup: attendance[${idx}] must be an object`);
      }
      const id = cleanStr(raw.id, 160);
      const date = isValidISODate(raw.date) ? raw.date
        : (isValidISODate(id.slice(0, 10)) ? id.slice(0, 10) : '');
      if (!id || !date) throw new Error(`Invalid backup: attendance[${idx}] missing id/date`);
      if (!ATTENDANCE_STATUSES.includes(raw.status)) {
        throw new Error(`Invalid backup: attendance[${idx}] unknown status "${raw.status}"`);
      }
      const subjectId = cleanStr(raw.subjectId, 60);
      if (!subjectId) throw new Error(`Invalid backup: attendance[${idx}] missing subjectId`);
      const ty = cleanStr(raw.type, 12).toLowerCase() || 'theory';
      if (!SLOT_TYPES.includes(ty)) {
        throw new Error(`Invalid backup: attendance[${idx}] invalid type "${raw.type}"`);
      }
      if (seenLogIds.has(id)) return; // duplicate id: keep first
      seenLogIds.add(id);
      attendance.push(Object.assign({}, raw, {
        id, date, subjectId,
        subjectName: cleanStr(raw.subjectName, 60) || subjectId,
        slotId: cleanStr(raw.slotId, 60),
        type: ty,
        status: raw.status
      }));
    });

    const academicsById = new Map();
    (payload.academics || []).forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`Invalid backup: academics[${idx}] must be an object`);
      }
      const subjectId = cleanStr(raw.subjectId, 60);
      if (!subjectId) throw new Error(`Invalid backup: academics[${idx}] missing subjectId`);
      if (raw.units !== undefined && !Array.isArray(raw.units)) {
        throw new Error(`Invalid backup: academics[${idx}].units must be a list`);
      }
      for (const u of (raw.units || [])) {
        if (!u || typeof u !== 'object' || (u.topics !== undefined && !Array.isArray(u.topics))) {
          throw new Error(`Invalid backup: academics[${idx}] has an invalid unit`);
        }
      }
      const name = cleanStr(raw.subjectName || raw.name, 60) || subjectId;
      academicsById.set(subjectId, Object.assign({}, raw, {
        subjectId, name, subjectName: name,
        units: Array.isArray(raw.units) ? raw.units : []
      }));
    });
    const academics = Array.from(academicsById.values());

    const files = [];
    const seenFileIds = new Set();
    (payload.files || []).forEach((raw, idx) => {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new Error(`Invalid backup: files[${idx}] must be an object`);
      }
      const fileId = cleanStr(raw.fileId, 120);
      if (!fileId) throw new Error(`Invalid backup: files[${idx}] missing fileId`);
      if (raw.dataBase64 !== undefined && typeof raw.dataBase64 !== 'string') {
        throw new Error(`Invalid backup: files[${idx}].dataBase64 must be a string`);
      }
      const mimeType = cleanStr(raw.mimeType, 100) || 'application/octet-stream';
      const blob = base64ToBlob(raw.dataBase64 || '', mimeType); // throws if invalid
      if (seenFileIds.has(fileId)) return;
      seenFileIds.add(fileId);
      const { dataBase64, data, ...rest } = raw;
      files.push(Object.assign({}, rest, {
        fileId,
        subjectId: raw.subjectId !== undefined ? cleanStr(raw.subjectId, 60) : undefined,
        kind: cleanStr(raw.kind, 30) || 'file',
        name: cleanStr(raw.name, 120) || fileId,
        mimeType,
        blob
      }));
    });

    const settings = {};
    for (const [k, v] of Object.entries(payload.settings || {})) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      settings[cleanStr(k, 60) || k] = v;
    }
    if (settings.semesterStart !== undefined && !isValidISODate(settings.semesterStart)) {
      settings.semesterStart = '';
    }
    if (settings.semesterEnd !== undefined && !isValidISODate(settings.semesterEnd)) {
      settings.semesterEnd = '';
    }
    if (settings.holidays !== undefined) settings.holidays = cleanDateList(settings.holidays, 366);
    if (settings.targetPct !== undefined) settings.targetPct = clampNum(settings.targetPct, 1, 100, 75);
    if (settings.examSchedules !== undefined) {
      if (!Array.isArray(settings.examSchedules)) throw new Error('Invalid backup: settings.examSchedules must be a list');
      settings.examSchedules = cleanExamSchedules(settings.examSchedules);
    }
    if (settings.exams !== undefined) {
      if (!Array.isArray(settings.exams)) throw new Error('Invalid backup: settings.exams must be a list');
      settings.exams = cleanExams(settings.exams);
    }
    if (settings.reschedules !== undefined) {
      if (!Array.isArray(settings.reschedules)) throw new Error('Invalid backup: settings.reschedules must be a list');
      settings.reschedules = cleanReschedules(settings.reschedules, seenSlotIds);
    }
    for (const key of ['compareFriends', 'practicals', 'assignments']) {
      if (settings[key] !== undefined && !Array.isArray(settings[key])) {
        throw new Error(`Invalid backup: settings.${key} must be a list`);
      }
    }
    settings.initialized = true;

    // --- single transaction: replace all 5 stores atomically ---
    const db = await openDB();
    await new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(['routine', 'attendance', 'academics', 'files', 'settings'], 'readwrite');
      } catch (err) {
        reject(err);
        return;
      }
      try {
        for (const name of ['routine', 'attendance', 'academics', 'files', 'settings']) {
          tx.objectStore(name).clear();
        }
        for (const r of routine) tx.objectStore('routine').put(r);
        for (const a of attendance) tx.objectStore('attendance').put(a);
        for (const ac of academics) tx.objectStore('academics').put(ac);
        for (const f of files) tx.objectStore('files').put(f);
        for (const [k, v] of Object.entries(settings)) {
          tx.objectStore('settings').put({ key: k, value: v });
        }
      } catch (err) {
        try { tx.abort(); } catch (_) {}
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Backup restore failed'));
      tx.onabort = () => reject(tx.error || new Error('Backup restore aborted'));
    });
    return {
      routine: routine.length,
      attendance: attendance.length,
      academics: academics.length,
      files: files.length,
      settings: Object.keys(settings).length
    };
  }


  /* ---- v3.2.0 Bunk Intelligence, Analytics & Group Compare ---- */
  function simulateSingleLectures(A, C, R, targetPct, extraAttend = 0, extraBunk = 0) {
    const addA = Math.max(0, Number(extraAttend) || 0);
    const addB = Math.max(0, Number(extraBunk) || 0);
    const usedR = addA + addB;
    const newA = (Number(A) || 0) + addA;
    const newC = (Number(C) || 0) + usedR;
    const newR = Math.max(0, (Number(R) || 0) - usedR);
    return computeMath(newA, newC, newR, targetPct, 0);
  }

  function calcWeeklyTrend(attendanceLogs, settings, weeks = 6) {
    const logs = Array.isArray(attendanceLogs) ? attendanceLogs : [];
    const labMode = (settings && settings.labWeightMode) || 'hourly';
    const todayISO = formatDateISO(new Date());
    const buckets = [];
    for (let w = weeks - 1; w >= 0; w--) {
      const endISO = addDaysISO(todayISO, -w * 7);
      const startISO = addDaysISO(endISO, -6);
      buckets.push({ label: w === 0 ? 'Now' : `-${w}w`, startISO, endISO, A: 0, C: 0, pct: null });
    }
    for (const log of logs) {
      if (!log || !log.date || log.status === 'cancelled' || log.status === 'duty_pending') continue;
      if (isBreakSubject(log.subjectId)) continue;
      const b = buckets.find((x) => log.date >= x.startISO && log.date <= x.endISO);
      if (!b) continue;
      const w = getSlotWeight(log.type || 'theory', labMode);
      b.C += w;
      if (log.status === 'present' || log.status === 'duty_approved' || log.status === 'extra') b.A += w;
    }
    for (const b of buckets) {
      b.pct = b.C > 0 ? Math.round((b.A / b.C) * 100) : null;
    }
    return buckets;
  }

  function buildGroupComparison(myRoutine, friendsList, dayName, hideOptional = true) {
    const allRoutines = [
      { name: 'You', slots: Array.isArray(myRoutine) ? myRoutine : [] },
      ...(Array.isArray(friendsList) ? friendsList : []).map((f) => ({
        name: f.name || 'Friend',
        slots: Array.isArray(f.routine) ? f.routine : []
      }))
    ];
    const filtered = allRoutines.map((p) => ({
      name: p.name,
      slots: p.slots.filter((s) =>
        s && s.day === dayName &&
        !isBreakSubject(s.subjectId || s.subjectName) &&
        (!hideOptional || s.type !== 'optional')
      )
    }));
    const pts = new Set();
    for (const p of filtered) {
      for (const s of p.slots) {
        const a = toMins(s.start), b = toMins(s.end);
        if (b > a) { pts.add(a); pts.add(b); }
      }
    }
    const sorted = [...pts].sort((a, b) => a - b);
    const segments = [];
    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i], b = sorted[i + 1];
      if (b <= a) continue;
      const busy = [];
      const free = [];
      for (const p of filtered) {
        const hit = p.slots.find((s) => toMins(s.start) < b && toMins(s.end) > a);
        if (hit) busy.push({ name: p.name, subjectId: hit.subjectId });
        else free.push(p.name);
      }
      segments.push({
        startMins: a,
        endMins: b,
        start: `${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`,
        end: `${String(Math.floor(b / 60)).padStart(2, '0')}:${String(b % 60).padStart(2, '0')}`,
        durMins: b - a,
        durLabel: fmtDur(b - a),
        allFree: busy.length === 0,
        busy,
        free
      });
    }
    return {
      day: dayName,
      memberCount: filtered.length,
      segments,
      allFreeSlots: segments.filter((x) => x.allFree)
    };
  }


  /* ---- v3.2.0: Alternate-Week Parity (Week A / Week B) ---- */
  function getWeekParity(dateISO, settings) {
    if (!isValidISODate(dateISO)) return 'A';
    const startISO = (settings && isValidISODate(settings.semesterStart)) ? settings.semesterStart : '2026-01-05';
    const d1 = parseDateISO(startISO);
    const d2 = parseDateISO(dateISO);
    const diffDays = Math.floor((d2.getTime() - d1.getTime()) / 86400000);
    const weekIdx = Math.floor(Math.max(0, diffDays) / 7);
    return (weekIdx % 2 === 0) ? 'A' : 'B';
  }

  /* ---- v3.2.0: Smart Bunk Planner ---- */
  function buildSmartBunkPlan(routine, attendanceLogs, settings, dateISO, friendsList) {
    const iso = isValidISODate(dateISO) ? dateISO : formatDateISO(new Date());
    const summary = calcAttendanceSummary(routine, attendanceLogs, settings);
    const slots = getSlotsForDate(routine, iso, settings)
      .filter((s) => s && s.type !== 'optional' && !isBreakSubject(s.subjectId || s.subjectName));
    const labMode = (settings && settings.labWeightMode) || 'hourly';
    const globalTarget = Number(settings && settings.targetPct) || 75;
    const dayName = getDayName(iso);
    const friends = Array.isArray(friendsList) ? friendsList : [];

    const subMap = new Map((summary.subjects || []).map((sb) => [canonicalSubjectId(sb.subjectId), sb]));
    const items = [];
    let mustAttendCount = 0;
    let safeCount = 0;

    for (const sl of slots) {
      const cid = canonicalSubjectId(sl.subjectId || sl.subjectName);
      const sub = subMap.get(cid);
      const weight = getSlotWeight(sl.type || 'theory', labMode);
      const target = (sub && sub.effectiveTarget) || globalTarget;
      const pct = (sub && sub.hasData) ? Number(sub.pct.toFixed(1)) : null;
      const safeNow = sub ? sub.safeBunks : 0;
      const semSafe = sub ? sub.semSafeBunks : 0;
      const needRec = sub ? sub.needToRecover : 0;
      const unmarked = sub ? (sub.unmarkedCount || 0) : 0;

      // Simulate bunking just this slot
      const simIfBunk = sub ? simulateSingleLectures(sub.A, sub.C, sub.R, target, 0, weight) : null;
      const afterPct = (simIfBunk && simIfBunk.C > 0) ? Number(simIfBunk.pct.toFixed(1)) : null;

      let status = 'Attend recommended';
      let tier = 'caution';
      let reason = '';

      if (!sub || !sub.hasData) {
        status = sl.type === 'lab' && weight > 1 ? 'Check lab weight' : 'Attend recommended';
        tier = 'caution';
        reason = unmarked > 0 ? `${unmarked} unmarked class pending` : 'No done classes yet';
      } else if (needRec > 0) {
        status = 'Must attend to recover';
        tier = 'danger';
        reason = `Attend next ${needRec} to reach ${target}%`;
        mustAttendCount++;
      } else if (safeNow < weight || semSafe < weight) {
        status = 'Attend recommended';
        tier = 'caution';
        reason = `Bunking drops below ${target}% (to ${afterPct}%)`;
      } else if (sl.type === 'lab' && weight > 1) {
        status = 'Check lab weight';
        tier = 'warn';
        reason = `Counts as ${weight}h • Safe now: ${safeNow}`;
        safeCount++;
      } else if ((afterPct != null && afterPct < target + 3) || (safeNow - weight) <= 0) {
        status = 'Attend recommended';
        tier = 'caution';
        reason = `Tight margin: drops to ${afterPct}% if bunked`;
      } else {
        status = 'Safe to bunk';
        tier = 'safe';
        reason = `Stays at ${afterPct}% (${safeNow - weight} safe left after)`;
        safeCount++;
      }

      // Check which saved friends are free during this slot
      const sStart = toMins(sl.start), sEnd = toMins(sl.end);
      const freeFriends = [];
      for (const fr of friends) {
        const fSlots = (fr && Array.isArray(fr.routine)) ? fr.routine : [];
        const busy = fSlots.some((fs) =>
          fs && fs.day === dayName &&
          fs.type !== 'optional' &&
          !isBreakSubject(fs.subjectId || fs.subjectName) &&
          toMins(fs.start) < sEnd && toMins(fs.end) > sStart
        );
        if (!busy && fr && fr.name) freeFriends.push(fr.name);
      }

      items.push({
        slotId: sl.slotId,
        subjectId: sl.subjectId,
        subjectName: sl.subjectName || sl.subjectId,
        start: sl.start,
        end: sl.end,
        type: sl.type || 'theory',
        weight,
        pct,
        afterPct,
        target,
        status,
        tier,
        reason,
        freeFriends
      });
    }

    const fullDaySafe = items.length > 0 && mustAttendCount === 0 && items.every((x) => x.tier === 'safe' || x.tier === 'warn');
    const dayVerdict = items.length === 0
      ? 'No regular classes scheduled on this date.'
      : fullDaySafe
        ? `Full-day leave safe — all ${items.length} classes stay above target.`
        : mustAttendCount > 0
          ? `Do not skip full day — ${mustAttendCount} critical class(es) must be attended.`
          : `Partial bunk possible — ${safeCount} safe, attend tight-margin classes.`;

    return {
      dateISO: iso,
      dayName,
      weekParity: getWeekParity(iso, settings),
      items,
      fullDaySafe,
      mustAttendCount,
      safeCount,
      dayVerdict
    };
  }

  /* ---- v3.2.0: Exam Timetable Conflict Detection ---- */
  function detectExamConflicts(exams, examSchedules) {
    const conflicts = [];
    const byDate = new Map();
    for (const ex of (Array.isArray(exams) ? exams : [])) {
      if (!ex || !isValidISODate(ex.date)) continue;
      if (!byDate.has(ex.date)) byDate.set(ex.date, []);
      byDate.get(ex.date).push(ex.name || ex.id);
    }
    for (const [dt, names] of byDate.entries()) {
      if (names.length > 1) {
        conflicts.push({ date: dt, kind: 'same-day', message: `Same-day exams on ${dt}: ${names.join(' & ')}` });
      }
    }
    const blocks = Array.isArray(examSchedules) ? examSchedules : [];
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        const aDates = new Set(blocks[i].dates || []);
        const overlap = (blocks[j].dates || []).filter((d) => aDates.has(d));
        if (overlap.length > 0) {
          conflicts.push({
            date: overlap[0],
            kind: 'block-overlap',
            message: `Exam blocks overlap (${blocks[i].name} & ${blocks[j].name}) on ${overlap.join(', ')}`
          });
        }
      }
    }
    return conflicts;
  }

  /* ---- v3.2.0: Grade Prediction Calculator ---- */
  function predictRequiredSGPA(semesters, targetCGPA, nextCredits, maxScale) {
    const scale = Number(maxScale) > 0 ? Number(maxScale) : 10;
    const list = Array.isArray(semesters) ? semesters : [];
    const target = Number(targetCGPA);
    const nCr = Number(nextCredits);
    const totalCr = list.reduce((a, x) => a + (Number(x.credits) || 0), 0);
    const weighted = list.reduce((a, x) => a + (Number(x.credits) || 0) * (Number(x.sgpa) || 0), 0);
    const currentCGPA = totalCr > 0 ? Number((weighted / totalCr).toFixed(2)) : 0;
    if (!Number.isFinite(target) || !Number.isFinite(nCr) || nCr <= 0) {
      return { currentCGPA, totalCredits: totalCr, requiredSGPA: null, achievable: false, alreadyMet: false, maxScale: scale };
    }
    const req = ((target * (totalCr + nCr)) - weighted) / nCr;
    const rounded = Number(req.toFixed(2));
    return {
      currentCGPA,
      totalCredits: totalCr,
      requiredSGPA: rounded,
      achievable: rounded <= scale,
      alreadyMet: rounded <= 0,
      maxScale: scale
    };
  }

  /* ---- v3.2.0: Deterministic Slot ID across imports ---- */
  function stableSlotId(day, start, end, subjectId) {
    const d = String(day || 'Mon').trim().slice(0, 3);
    const s = String(start || '0000').replace(/[^0-9]/g, '').padStart(4, '0').slice(0, 4);
    const e = String(end || '0000').replace(/[^0-9]/g, '').padStart(4, '0').slice(0, 4);
    const sub = canonicalSubjectId(subjectId || 'SUB').replace(/[^A-Za-z0-9_-]/g, '').toUpperCase() || 'SUB';
    return `${d}_${s}_${e}_${sub}`;
  }

  /* ---- v3.2.0: Non-Destructive Automatic Schema Migration (v1 -> v2) ---- */
  async function migrateSchema() {
    const db = await openDB();
    const curVer = await getSetting('schemaVersion', 1);
    if (Number(curVer) >= SCHEMA_VERSION) return { migrated: false, version: Number(curVer) };
    // Non-destructive v2 migration: ensure default v3.1 settings keys exist without touching user data
    const defaults = {
      gradeScale: 10,
      todayWidgets: { showUnmarked: true, showAlerts: true, showQuickMark: true }
    };
    for (const [k, v] of Object.entries(defaults)) {
      const existing = await getSetting(k, undefined);
      if (existing === undefined) await setSetting(k, v);
    }
    await setSetting('schemaVersion', SCHEMA_VERSION);
    return { migrated: true, version: SCHEMA_VERSION, stores: Array.from(db.objectStoreNames || []) };
  }

  /* ---- v3.2.0: Cumulative Multi-Lecture Weekly Bunk Planner ---- */
  function planMyWeek(routine, attendanceLogs, settings, weekStartISO, plannedBunkKeys) {
    const st = settings || {};
    const globalTarget = Number(st.targetPct || 75);
    const subTargets = (st.subjectTargets && typeof st.subjectTargets === 'object') ? st.subjectTargets : {};
    const anchorISO = isValidISODate(weekStartISO) ? weekStartISO : formatDateISO(new Date());
    const bunkSet = new Set(Array.isArray(plannedBunkKeys) ? plannedBunkKeys : []);
    const weekMap = getWeekDatesForISO(anchorISO);
    const weekDates = DAYS.map((d) => weekMap[d]).filter(Boolean);
    if (st.includeSunday && weekMap.Sat) {
      const satD = parseDateISO(weekMap.Sat);
      weekDates.push(formatDateISO(new Date(satD.getFullYear(), satD.getMonth(), satD.getDate() + 1)));
    }

    // Base summary before applying planned week
    const baseSummary = calcAttendanceSummary(routine || [], attendanceLogs || [], st);
    const baseSubMap = new Map();
    for (const s of (baseSummary.subjects || [])) {
      baseSubMap.set(s.subjectId, {
        subjectId: s.subjectId,
        subjectName: s.subjectName || s.subjectId,
        A: Number(s.A || 0),
        C: Number(s.C || 0),
        target: Number(subTargets[s.subjectId] || globalTarget)
      });
    }
    let simOverallA = Number((baseSummary.overall && baseSummary.overall.A) || 0);
    let simOverallC = Number((baseSummary.overall && baseSummary.overall.C) || 0);

    // Index already-logged attendance to avoid double counting
    const loggedMap = new Map();
    for (const l of (attendanceLogs || [])) {
      if (l && l.date && l.slotId && l.status && l.status !== 'unmarked') {
        loggedMap.set(`${l.date}|${l.slotId}`, l);
      }
    }

    let scheduledTotal = 0;
    let attendTotal = 0;
    let plannedBunkTotal = 0;
    const rawDays = [];

    for (const dISO of weekDates) {
      const dayName = getDayName(dISO);
      const slots = getSlotsForDate(routine || [], dISO, st)
        .filter((sl) => !isBreakSubject(sl.subjectId, sl.subjectName) && sl.type !== 'optional');
      const lectures = [];
      let dAttend = 0;
      let dBunk = 0;

      for (const sl of slots) {
        const key = `${dISO}|${sl.slotId}`;
        const w = getSlotWeight(sl.type || 'theory', st.labWeightMode);
        const isPlannedBunk = bunkSet.has(key);
        scheduledTotal += 1;
        if (isPlannedBunk) { plannedBunkTotal += 1; dBunk += 1; }
        else { attendTotal += 1; dAttend += 1; }

        if (!baseSubMap.has(sl.subjectId)) {
          baseSubMap.set(sl.subjectId, {
            subjectId: sl.subjectId,
            subjectName: sl.subjectName || sl.subjectId,
            A: 0,
            C: 0,
            target: Number(subTargets[sl.subjectId] || globalTarget)
          });
        }
        const entry = baseSubMap.get(sl.subjectId);
        // Only add delta if not already logged for that exact date+slotId
        if (!loggedMap.has(key)) {
          entry.C += w;
          simOverallC += w;
          if (!isPlannedBunk) {
            entry.A += w;
            simOverallA += w;
          }
        } else {
          // If already logged as present and now planned as bunk, adjust delta
          const prev = loggedMap.get(key);
          const pw = Number(prev.weight || w);
          if (prev.status === 'present' && isPlannedBunk) {
            entry.A = Math.max(0, entry.A - pw);
            simOverallA = Math.max(0, simOverallA - pw);
          } else if (prev.status === 'absent' && !isPlannedBunk) {
            entry.A += pw;
            simOverallA += pw;
          }
        }

        lectures.push({
          key,
          slotId: sl.slotId,
          subjectId: sl.subjectId,
          subjectName: sl.subjectName || sl.subjectId,
          start: sl.start,
          end: sl.end,
          type: sl.type || 'theory',
          weight: w,
          plannedBunk: isPlannedBunk
        });
      }

      rawDays.push({
        dateISO: dISO,
        dayName,
        total: lectures.length,
        attendCount: dAttend,
        bunkCount: dBunk,
        lectures
      });
    }

    // Compute final cumulative projected percentages & violations
    const violations = [];
    const subProjMap = new Map();
    for (const [sid, entry] of baseSubMap.entries()) {
      const projPct = entry.C > 0 ? Number(((entry.A / entry.C) * 100).toFixed(1)) : 100;
      subProjMap.set(sid, { projPct, target: entry.target });
      // Check if any planned bunk touched this subject and caused it to drop below target
      const touched = rawDays.some((d) => d.lectures.some((l) => l.subjectId === sid && l.plannedBunk));
      if (touched && entry.C > 0 && projPct < entry.target) {
        violations.push({
          scope: 'subject',
          subjectId: sid,
          subjectName: entry.subjectName,
          projectedPct: projPct,
          targetPct: entry.target,
          message: `${entry.subjectName} cumulative ${projPct}% < ${entry.target}% target`
        });
      }
    }

    const overallCurrentPct = (baseSummary.overall && baseSummary.overall.C > 0)
      ? Number(baseSummary.overall.pct.toFixed(1))
      : 100;
    const overallProjectedPct = simOverallC > 0
      ? Number(((simOverallA / simOverallC) * 100).toFixed(1))
      : 100;

    if (plannedBunkTotal > 0 && simOverallC > 0 && overallProjectedPct < globalTarget) {
      violations.unshift({
        scope: 'overall',
        subjectId: 'OVERALL',
        subjectName: 'Overall Attendance',
        projectedPct: overallProjectedPct,
        targetPct: globalTarget,
        message: `Overall attendance ${overallProjectedPct}% < ${globalTarget}% target`
      });
    }

    // Attach projected subject % to each lecture chip
    for (const d of rawDays) {
      for (const l of d.lectures) {
        const sp = subProjMap.get(l.subjectId);
        l.subjProjectedPct = sp ? sp.projPct : 100;
        l.subjTarget = sp ? sp.target : globalTarget;
      }
    }

    return {
      weekDates,
      scheduledTotal,
      attendTotal,
      plannedBunkTotal,
      overallCurrentPct,
      overallProjectedPct,
      violations,
      isValidPlan: violations.length === 0,
      days: rawDays
    };
  }

  /* ---- v3.2.0: Spaced Repetition Scheduler (1d -> 3d -> 7d -> 14d -> 30d) ---- */
  function nextSpacedReviewISO(stage, fromISO) {
    const intervals = [1, 3, 7, 14, 30];
    const idx = Math.max(0, Math.min(intervals.length - 1, Number(stage) || 0));
    const base = isValidISODate(fromISO) ? fromISO : formatDateISO(new Date());
    return addDaysISO(base, intervals[idx]);
  }

  /* ---- v3.2.0: Encrypted Backup (PBKDF2 + AES-GCM Web Crypto) ---- */
  async function encryptBackupJSON(plainJson, password) {
    if (!password || String(password).length < 4) throw new Error('Password must be at least 4 characters');
    if (!globalThis.crypto || !globalThis.crypto.subtle) throw new Error('Web Crypto not available');
    const enc = new TextEncoder();
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const keyMat = await globalThis.crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await globalThis.crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt']
    );
    const cipher = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plainJson));
    const toB64 = (u8) => {
      let s = '';
      for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
      return btoa(s);
    };
    return JSON.stringify({
      bnkbudEncrypted: true,
      version: 3,
      alg: 'AES-GCM-256',
      kdf: 'PBKDF2-SHA256-100k',
      salt: toB64(salt),
      iv: toB64(iv),
      data: toB64(new Uint8Array(cipher))
    });
  }

  async function decryptBackupJSON(wrapperJson, password) {
    const parsed = typeof wrapperJson === 'string' ? JSON.parse(wrapperJson) : wrapperJson;
    if (!parsed || !parsed.bnkbudEncrypted) return typeof wrapperJson === 'string' ? wrapperJson : JSON.stringify(wrapperJson);
    if (!password) throw new Error('Password required to decrypt backup');
    if (!globalThis.crypto || !globalThis.crypto.subtle) throw new Error('Web Crypto not available');
    const fromB64 = (b64) => {
      const bin = atob(b64);
      const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      return u8;
    };
    const enc = new TextEncoder();
    const salt = fromB64(parsed.salt);
    const iv = fromB64(parsed.iv);
    const data = fromB64(parsed.data);
    const keyMat = await globalThis.crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    const key = await globalThis.crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
      keyMat,
      { name: 'AES-GCM', length: 256 },
      false,
      ['decrypt']
    );
    const plain = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data);
    return new TextDecoder().decode(plain);
  }

  /* ---- v3.2.0: Selective Backup & Restore ---- */
  async function exportSelectiveBackupJSON(selectedStores) {
    const full = JSON.parse(await exportBackupJSON());
    const wanted = new Set(Array.isArray(selectedStores) && selectedStores.length ? selectedStores : ['routine', 'attendance', 'academics', 'files', 'settings']);
    const out = {
      version: full.version || 2,
      selective: true,
      stores: [...wanted],
      exportedAt: new Date().toISOString()
    };
    for (const st of ['routine', 'attendance', 'academics', 'files', 'settings']) {
      if (wanted.has(st)) out[st] = full[st] || [];
    }
    return JSON.stringify(out, null, 2);
  }

  async function importSelectiveBackupJSON(jsonStr, selectedStores) {
    const data = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
    if (!data || typeof data !== 'object') throw new Error('Invalid backup JSON');
    const wanted = new Set(Array.isArray(selectedStores) && selectedStores.length ? selectedStores : ['routine', 'attendance', 'academics', 'files', 'settings']);
    const db = await openDB();
    const activeStores = ['routine', 'attendance', 'academics', 'files', 'settings'].filter((s) => wanted.has(s) && Array.isArray(data[s]));
    if (!activeStores.length) throw new Error('No matching stores in backup');

    return new Promise((resolve, reject) => {
      const tx = db.transaction(activeStores, 'readwrite');
      tx.oncomplete = () => resolve({ restoredStores: activeStores });
      tx.onerror = () => reject(tx.error || new Error('Selective restore failed'));
      for (const st of activeStores) {
        const store = tx.objectStore(st);
        store.clear();
        for (const item of data[st]) {
          if (st === 'files' && item && item.dataUrl && !item.blob) {
            try {
              const parts = item.dataUrl.split(',');
              const mime = (parts[0].match(/:(.*?);/) || [])[1] || item.mime || 'application/octet-stream';
              const bin = atob(parts[1] || '');
              const u8 = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
              const copy = Object.assign({}, item, { blob: new Blob([u8], { type: mime }) });
              delete copy.dataUrl;
              store.put(copy);
              continue;
            } catch (_) {}
          }
          store.put(item);
        }
      }
    });
  }

  /* ---- v3.2.0: Full Multi-Semester Snapshot & Restore ---- */
  async function captureFullSemesterSnapshot(label) {
    const [routine, attendance, academics, files] = await Promise.all([
      getAll('routine'),
      getAll('attendance'),
      getAll('academics'),
      getAll('files').catch(() => [])
    ]);
    const summary = calcAttendanceSummary(routine || [], attendance || [], {
      targetPct: (await getSetting('targetPct')) || 75,
      semesterStart: await getSetting('semesterStart'),
      semesterEnd: await getSetting('semesterEnd'),
      holidays: await getSetting('holidays'),
      examSchedules: await getSetting('examSchedules')
    });
    const pct = summary.overall.C > 0 ? `${summary.overall.pct.toFixed(1)}% (${summary.overall.A}/${summary.overall.C})` : '0/0';
    return {
      id: 'sem_' + Date.now(),
      label: String(label || 'Semester Snapshot').trim(),
      savedOn: formatDateISO(new Date()),
      overallPct: pct,
      classesCount: (routine || []).length,
      routine: routine || [],
      attendance: attendance || [],
      academics: academics || [],
      files: files || [],
      semesterStart: (await getSetting('semesterStart')) || '',
      semesterEnd: (await getSetting('semesterEnd')) || '',
      holidays: (await getSetting('holidays')) || [],
      exams: (await getSetting('exams')) || [],
      examSchedules: (await getSetting('examSchedules')) || []
    };
  }

  async function restoreFullSemesterSnapshot(snap) {
    if (!snap || !Array.isArray(snap.routine)) throw new Error('Snapshot missing routine data');
    const db = await openDB();
    const stores = db.objectStoreNames.contains('files')
      ? ['routine', 'attendance', 'academics', 'files']
      : ['routine', 'attendance', 'academics'];
    await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error || new Error('Semester restore failed'));
      const pairs = [
        ['routine', snap.routine],
        ['attendance', snap.attendance || []],
        ['academics', snap.academics || []]
      ];
      if (stores.includes('files') && Array.isArray(snap.files)) pairs.push(['files', snap.files]);
      for (const [st, arr] of pairs) {
        const store = tx.objectStore(st);
        store.clear();
        for (const item of arr) store.put(item);
      }
    });
    if (snap.semesterStart != null) await setSetting('semesterStart', snap.semesterStart);
    if (snap.semesterEnd != null) await setSetting('semesterEnd', snap.semesterEnd);
    if (Array.isArray(snap.holidays)) await setSetting('holidays', snap.holidays);
    if (Array.isArray(snap.exams)) await setSetting('exams', snap.exams);
    if (Array.isArray(snap.examSchedules)) await setSetting('examSchedules', snap.examSchedules);
    return true;
  }

  return {
    DAYS,
    openDB,
    getAll,
    putItem,
    deleteItem,
    clearStore,
    getSetting,
    setSetting,
    requestPersistentStorage,
    checkStorageStatus,
    toMins,
    format12h,
    formatDateISO,
    parseDateISO,
    getDayName,
    fmtDur,
    isValidISODate,
    isValidHHMM,
    canonicalSubjectId,
    isBreakSubject,
    detectRoutineOverlaps,
    validateSlot,
    compressImageFile,
    getExamBlockedDatesMap,
    getSlotsForDate,
    getWeekDatesForISO,
    getNextSlot,
    getUpcomingExams,
    getSlotWeight,
    computeMath,
    calcAttendanceSummary,
    simulateLeave,
    calcCommuteSync,
    buildCombinedComparison,
    buildGroupComparison,
    simulateSingleLectures,
    calcWeeklyTrend,
    encodeRoutineQR,
    encodeDayQR,
    encodeSubjectQR,
    encodeExamsQR,
    encodeAcademicQR,
    decodeAnyQR,
    decodeRoutineQR,
    getPresetData,
    loadPreset,
    encodeDivisionShare,
    decodeDivisionShare,
    exportClassmateJSON,
    attendanceCSV,
    mergeSubjects,
    resetAllData,
    getWeekParity,
    buildSmartBunkPlan,
    detectExamConflicts,
    predictRequiredSGPA,
    SCHEMA_VERSION,
    migrateSchema,
    stableSlotId,
    planMyWeek,
    nextSpacedReviewISO,
    encryptBackupJSON,
    decryptBackupJSON,
    exportSelectiveBackupJSON,
    importSelectiveBackupJSON,
    captureFullSemesterSnapshot,
    restoreFullSemesterSnapshot,
    exportBackupJSON,
    importBackupJSON
  };
})();
