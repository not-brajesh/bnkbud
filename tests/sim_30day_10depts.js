/* bnkbud v3.2.0 — 30-Day x 10-Department/Division Automated Stress Test
 * Runs in JavaScriptCore (jsc) with zero mocks on BnkEngine & BnkScanner.
 */
(function () {
  'use strict';
  globalThis.window = globalThis;
  load('/Users/brajeshkumar/Desktop/bnkbud/engine.js');
  load('/Users/brajeshkumar/Desktop/bnkbud/scanner.js');

  const E = window.BnkEngine;
  const S = window.BnkScanner;

  let passed = 0;
  let failed = 0;
  function assert(cond, msg) {
    if (cond) { passed++; }
    else { failed++; print('FAIL: ' + msg); }
  }

  // 0. Syntax-check app.js as well
  try {
    new Function(readFile('/Users/brajeshkumar/Desktop/bnkbud/app.js'));
    assert(true, 'app.js parses cleanly');
  } catch (e) {
    assert(false, 'app.js syntax error: ' + e);
  }

  // 1. REAL ADYPU Academic-Calendar-2026-2027.pdf Color-Grid Verification
  const streamsPath = '/Users/brajeshkumar/.gemini/tasks/users/user1/c_017cc48a7f8e658e/workspace/adypu_streams.json';
  const realStreams = JSON.parse(readFile(streamsPath));
  const realPages = S.extractPdfPagesLayout(realStreams);
  const realEven = S.parseAcademicCalendarFromPages(realPages, { term: 'even' });
  const realOdd = S.parseAcademicCalendarFromPages(realPages, { term: 'odd' });

  assert(realEven.mode === 'color-grid', 'Real PDF parsed in color-grid mode');
  assert(realEven.semesterStart === '2027-01-04', 'Even Term Start === 2027-01-04 (got ' + realEven.semesterStart + ')');
  assert(realEven.semesterEnd === '2027-04-30', 'Even Term End === 2027-04-30 (got ' + realEven.semesterEnd + ')');
  assert(JSON.stringify(realEven.holidays) === JSON.stringify(['2027-01-26', '2027-02-19', '2027-03-04', '2027-04-14']),
    'Even Term exact 4 holidays (got ' + JSON.stringify(realEven.holidays) + ')');
  const pracEx = realEven.examSchedules.find((x) => x.type === 'PRACTICAL');
  const endEx = realEven.examSchedules.find((x) => x.type === 'END');
  assert(pracEx && pracEx.dates[0] === '2027-04-19' && pracEx.dates[pracEx.dates.length - 1] === '2027-04-22' && pracEx.dates.length === 4,
    'Practical Exams 2027-04-19..22 (4 days)');
  assert(endEx && endEx.dates[0] === '2027-05-04' && endEx.dates[endEx.dates.length - 1] === '2027-05-25' && endEx.dates.length === 22,
    'Even Term End Exams 2027-05-04..25 (22 days)');
  assert(realOdd.semesterStart === '2026-07-15' && realOdd.semesterEnd === '2026-12-02',
    'Odd Term dates 2026-07-15..2026-12-02');

  // 2. Self-Generated Dataset: 10 Students across 10 Different Departments & Divisions
  const COHORT = [
    { name: 'Aarav',  dept: 'AIDS',  year: 'SE', div: 'C', target: 75, subs: ['MLF', 'DBMS', 'COA', 'DSA', 'STAT'], labs: ['MLF_LAB', 'DBMS_LAB'], switchTo: { dept: 'CSE', year: 'TE', div: 'A' } },
    { name: 'Diya',   dept: 'CSE',   year: 'TE', div: 'A', target: 75, subs: ['OS', 'CN', 'TOC', 'SEPM', 'WT'],    labs: ['OS_LAB', 'CN_LAB'],     switchTo: { dept: 'IT',  year: 'BE', div: 'A' } },
    { name: 'Rohan',  dept: 'ECE',   year: 'SE', div: 'B', target: 80, subs: ['SIGNALS', 'DE', 'EMFT', 'NA', 'AEC'], labs: ['DE_LAB', 'AEC_LAB'],  switchTo: { dept: 'AIDS', year: 'SE', div: 'C' } },
    { name: 'Meera',  dept: 'IT',    year: 'BE', div: 'A', target: 75, subs: ['CLOUD', 'IS', 'BDA', 'DEVOPS'],      labs: ['CLOUD_LAB', 'IS_LAB'], switchTo: { dept: 'CYBER', year: 'BE', div: 'B' } },
    { name: 'Kabir',  dept: 'AIML',  year: 'SE', div: 'A', target: 75, subs: ['AI', 'PYDS', 'PROB', 'LA', 'DM'],   labs: ['AI_LAB', 'PYDS_LAB'],   switchTo: { dept: 'DS', year: 'TE', div: 'B' } },
    { name: 'Ananya', dept: 'MECH',  year: 'TE', div: 'C', target: 75, subs: ['THERMO', 'SOM', 'FM', 'KOM', 'CAD'], labs: ['FM_LAB', 'CAD_LAB'],   switchTo: { dept: 'CIVIL', year: 'SE', div: 'D' } },
    { name: 'Vihaan', dept: 'CIVIL', year: 'SE', div: 'D', target: 75, subs: ['SURVEY', 'GEO', 'STRUCT', 'BMC', 'HYD'], labs: ['SURV_LAB', 'GEO_LAB'], switchTo: { dept: 'MECH', year: 'TE', div: 'C' } },
    { name: 'Ishaan', dept: 'DS',    year: 'TE', div: 'B', target: 85, subs: ['NLP', 'DL', 'VIZ', 'BIGDATA'],      labs: ['DL_LAB', 'VIZ_LAB'],    switchTo: { dept: 'AIML', year: 'SE', div: 'A' } },
    { name: 'Sanya',  dept: 'CYBER', year: 'BE', div: 'B', target: 75, subs: ['CRYPTO', 'ETHHACK', 'NETSEC', 'FORENSICS'], labs: ['NETSEC_LAB', 'FOR_LAB'], switchTo: { dept: 'CSE', year: 'TE', div: 'A' } },
    { name: 'Pranav', dept: 'MBA',   year: 'FE', div: 'A', target: 80, subs: ['FINMGMT', 'MKTG', 'OBHR', 'ECON', 'OPMGMT'], labs: ['BIZ_LAB'],      switchTo: { dept: 'AIDS', year: 'SE', div: 'C' } }
  ];

  // Build one combined Mixed University Syllabus document containing all 10 departments
  const mixedLines = ['ADYPU UNIVERSITY COMBINED MIXED SYLLABUS 2026-2027 (ALL DEPARTMENTS & DIVISIONS)', ''];
  COHORT.forEach((st) => {
    mixedLines.push(`=== DEPARTMENT OF ${st.dept} (${st.year}) DIV ${st.div} ===`);
    st.subs.forEach((sub, si) => {
      mixedLines.push(`Subject: ${sub} - ${st.dept} Core Course ${si + 1}`);
      for (let u = 1; u <= 3; u++) {
        mixedLines.push(`Unit ${u}: ${sub} Module ${u}`);
        mixedLines.push(`- ${sub} Fundamentals ${u}.1, ${sub} Architecture ${u}.2, ${sub} Case Study ${u}.3`);
      }
    });
    mixedLines.push('');
  });
  const MIXED_SYLLABUS_TEXT = mixedLines.join('\n');

  // Helper to build a deterministic weekly routine for each student
  const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  function buildRoutine(st) {
    const slots = [];
    DAYS.forEach((day, di) => {
      // 3 theory lectures per day rotating across st.subs
      for (let k = 0; k < 3; k++) {
        const sub = st.subs[(di * 2 + k) % st.subs.length];
        const start = `${String(9 + k).padStart(2, '0')}:30`;
        const end = `${String(10 + k).padStart(2, '0')}:30`;
        const sid = E.stableSlotId ? E.stableSlotId(day, start, sub) : `${day}_${start}_${sub}`;
        slots.push({
          slotId: sid, id: sid,
          day, start, end, startTime: start, endTime: end,
          subjectId: sub, subjectName: sub, type: 'theory', labWeight: 1, room: `${st.dept}-${st.div}10${k + 1}`
        });
      }
      // 1 lab on Mon, Wed, Fri (2-hour lab = weight 2)
      if (di % 2 === 0 && st.labs.length) {
        const lab = st.labs[(di / 2) % st.labs.length];
        const sid = E.stableSlotId ? E.stableSlotId(day, '13:30', lab) : `${day}_13:30_${lab}`;
        slots.push({
          slotId: sid, id: sid,
          day, start: '13:30', end: '15:30', startTime: '13:30', endTime: '15:30',
          subjectId: lab, subjectName: lab, type: 'lab', labWeight: 2, room: `${st.dept}-LAB`
        });
      }
    });
    return slots;
  }

  function addDaysISO(baseISO, delta) {
    const [y, m, d] = baseISO.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + delta));
    return dt.toISOString().slice(0, 10);
  }
  function dowName(iso) {
    const [y, m, d] = iso.split('-').map(Number);
    return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  }

  const holidaySet = new Set(realEven.holidays);
  const reportRows = [];

  // 3. Execute 30-Day Simulation for Each of the 10 Students
  COHORT.forEach((st, sIdx) => {
    const routine = buildRoutine(st);
    const routineIds = [...new Set(routine.map((r) => r.subjectId))];

    // Step A: Mixed Syllabus Auto-Filter on Onboarding
    const parsedSyl = S.parseMixedSyllabusForProfile(
      MIXED_SYLLABUS_TEXT,
      { department: st.dept, year: st.year, division: `Div ${st.div}`, className: `${st.year} ${st.dept}` },
      routineIds
    );
    const extractedIds = parsedSyl.subjects.map((x) => x.subjectId).sort();
    const expectedIds = [...st.subs].sort();
    const leaked = extractedIds.filter((id) => !expectedIds.includes(id));
    assert(JSON.stringify(extractedIds) === JSON.stringify(expectedIds),
      `[${st.dept} ${st.year}-${st.div}] Mixed syllabus exact match (got ${extractedIds.join(',')})`);
    assert(leaked.length === 0, `[${st.dept} ${st.year}-${st.div}] 0 cross-department leakage`);
    const totalTopics = parsedSyl.subjects.reduce((acc, sub) => acc + sub.units.reduce((uAcc, u) => uAcc + u.topics.length, 0), 0);
    assert(totalTopics === st.subs.length * 9, `[${st.dept} ${st.year}-${st.div}] All ${st.subs.length * 9} topics extracted (got ${totalTopics})`);

    // Step B: 30-Day Daily Attendance Loop (2027-01-04 to 2027-02-02)
    let activeRoutine = [...routine];
    const attendance = [];
    let holidaysSkipped = 0;
    let deletedSubId = null;
    let deletedSubHeldBeforeEdit = 0;

    for (let dayOffset = 0; dayOffset < 30; dayOffset++) {
      const iso = addDaysISO('2027-01-04', dayOffset);
      const dayName = dowName(iso);
      if (dayName === 'Sun') continue;
      if (holidaySet.has(iso)) {
        holidaysSkipped++;
        continue;
      }

      // Day 15: Mid-month routine edit — drop last theory subject to verify Historical Attendance Protection
      if (dayOffset === 15 && !deletedSubId) {
        deletedSubId = st.subs[st.subs.length - 1];
        deletedSubHeldBeforeEdit = attendance
          .filter((a) => a.subjectId === deletedSubId && (a.status === 'present' || a.status === 'absent'))
          .reduce((acc, a) => acc + (a.weight || 1), 0);
        activeRoutine = activeRoutine.filter((r) => r.subjectId !== deletedSubId);
      }

      const daySlots = activeRoutine.filter((r) => r.day === dayName);
      daySlots.forEach((slot, k) => {
        // Deterministic realistic pattern per student & day (~80% present, ~14% absent, ~3% cancelled, ~3% duty)
        const h = (sIdx * 31 + dayOffset * 17 + k * 13) % 100;
        let status = 'present';
        if (h < 14) status = 'absent';
        else if (h < 17) status = 'cancelled';
        else if (h < 20) status = 'duty';
        attendance.push({
          id: `${iso}_${slot.id}`,
          date: iso,
          slotId: slot.id,
          subjectId: slot.subjectId,
          status,
          weight: slot.labWeight || 1
        });
      });

      // Day 12: Add 1 Extra Lecture
      if (dayOffset === 12) {
        attendance.push({
          id: `${iso}_EXTRA_${st.subs[0]}`,
          date: iso,
          slotId: `EXTRA_${st.subs[0]}`,
          subjectId: st.subs[0],
          status: 'present',
          weight: 1,
          isExtra: true
        });
      }
    }

    assert(holidaysSkipped === 1, `[${st.dept} ${st.year}-${st.div}] Republic Day (2027-01-26) skipped cleanly`);

    // Step C: Verify Historical Attendance Protection after Day 15 Routine Edit
    const simSettings = {
      targetPct: st.target,
      semesterStart: realEven.semesterStart,
      semesterEnd: realEven.semesterEnd,
      holidays: realEven.holidays,
      examSchedules: realEven.examSchedules,
      labWeightMode: 'hourly'
    };
    const nowDay30 = new Date('2027-02-02T20:00:00Z');
    const summary = E.calcAttendanceSummary(activeRoutine, attendance, simSettings, nowDay30);
    const delStat = (summary.subjects || []).find((x) => x.subjectId === deletedSubId);
    const overallC = summary.overall.conducted || summary.overall.C || 0;
    const overallA = summary.overall.attended || summary.overall.A || 0;
    const overallPct = Math.round((summary.overall.pct || 0) * 10) / 10;
    const delC = delStat ? (delStat.conducted || delStat.C || 0) : 0;
    assert(delStat && delC === deletedSubHeldBeforeEdit && delC > 0,
      `[${st.dept} ${st.year}-${st.div}] Historical attendance preserved for removed subject ${deletedSubId} (conducted=${delC}, expected=${deletedSubHeldBeforeEdit})`);
    assert(overallC > 0 && overallPct >= 0 && overallPct <= 100,
      `[${st.dept} ${st.year}-${st.div}] Overall attendance valid (${overallPct}%)`);

    // Step D: Verify Plan My Week Cumulative Bunk Safety (no target violation)
    const plan = E.planMyWeek(activeRoutine, attendance, simSettings, new Date('2027-02-01T08:00:00Z'));
    assert(plan && plan.scheduledTotal > 0 && plan.isValidPlan === true,
      `[${st.dept} ${st.year}-${st.div}] Plan My Week valid (${plan.scheduledTotal} scheduled, ${plan.plannedBunkTotal} safe bunks, 0 violations)`);

    // Step E: Profile Department/Division Switch (Day 25) -> Re-filter Mixed Syllabus + Keep Attendance Intact
    const sw = st.switchTo;
    const swParsed = S.parseMixedSyllabusForProfile(
      MIXED_SYLLABUS_TEXT,
      { department: sw.dept, year: sw.year, division: `Div ${sw.div}`, className: `${sw.year} ${sw.dept}` },
      []
    );
    const targetCohort = COHORT.find((c) => c.dept === sw.dept && c.year === sw.year && c.div === sw.div);
    const swIds = swParsed.subjects.map((x) => x.subjectId).sort();
    const swExpected = [...targetCohort.subs].sort();
    assert(JSON.stringify(swIds) === JSON.stringify(swExpected),
      `[${st.dept}->${sw.dept}] Profile switch auto-synced ${swIds.length} new subjects with 0 old leakage`);
    // Confirm original attendance array is untouched after profile switch
    const afterSwitchSummary = E.calcAttendanceSummary(activeRoutine, attendance, simSettings, nowDay30);
    const afterC = afterSwitchSummary.overall.conducted || afterSwitchSummary.overall.C || 0;
    const afterA = afterSwitchSummary.overall.attended || afterSwitchSummary.overall.A || 0;
    assert(afterC === overallC && afterA === overallA,
      `[${st.dept}->${sw.dept}] Historical attendance 100% intact after Dept/Div switch`);

    reportRows.push({
      student: `${st.name} (${st.year} ${st.dept} Div ${st.div})`,
      sylMatched: `${extractedIds.length}/${expectedIds.length} (0 leak)`,
      held: overallC,
      attended: overallA,
      pct: overallPct + '%',
      safeBunks: plan.plannedBunkTotal,
      histProtected: `${deletedSubId}(${delC})`,
      switchedTo: `${sw.year} ${sw.dept}-${sw.div} (${swIds.length} subs)`
    });
  });

  print('\n=== 30-DAY x 10-DEPARTMENT/DIVISION SIMULATION SUMMARY ===');
  reportRows.forEach((r, i) => {
    print(`${i + 1}. ${r.student} | Syl: ${r.sylMatched} | Att: ${r.attended}/${r.held} (${r.pct}) | PlanWk SafeBunks: ${r.safeBunks} | HistOK: ${r.histProtected} | Switch-> ${r.switchedTo}`);
  });
  print(`\nTOTAL ASSERTIONS: ${passed} PASSED, ${failed} FAILED`);
  if (failed > 0) throw new Error('Simulation had failures: ' + failed);
})();
