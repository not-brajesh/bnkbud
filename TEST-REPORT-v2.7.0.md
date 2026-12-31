# bnkbud v2.7.0 — Full Test Report
Date: 30 Dec 2026 IST · Live: Mac Safari localhost:8080 · Code: ~/Desktop/bnkbud
Assessment jo paste hua tha wo feature-list par based tha — ye report live app + source + automated tests par hai.

## Verdict ek line me
Assessment sahi hai. v2.7.0 stable hai, lekin production-ready nahi: 22 remaining features me 0 fully implemented, 11 partial, 11 missing — aur 2 High bugs mile jo v2.7.1 me pehle fix hone chahiye.

## Test coverage
- Engine: 99,208 assertions pass / 10 fail (computeMath 9,900 cases brute-force oracle se verified; backup/share/QR/merge/preset/leave/next-slot)
- Scanner+PWA: 146 pass / 8 fail (3 icon fails sirf workspace copy ke hain, Mac par icons hain; asal bugs 3)
- App: syntax 4/4, fake-DOM smoke 10/10 crash-free, 223 element IDs me 0 real missing, 0 dead buttons, 32 confirm sites, XSS audit saaf (1 low gap)
- Live Safari: v2.7.0 reload + update dialog, Today/Bunk/Exams/Profile/Routine check (Syllabus click connection-change se reh gaya, code smoke me pass hai)
- Test scripts: workspace/bnkbud-work/tests/ (engine-test.js, scanner-test.js, smoke_fake_dom.js) — dobara chala sakte ho

## Live jo verify hua (30 Dec raat, shivam data untouched)
- Update dialog: "Naya version aa gaya — Reload karein? (Data safe rahega)" — OK ke baad loop nahi.
- Today: "Abhi koi class done nahi" (jhootha 100% gaya), Next = Mon 04 Jan 2027 11:30 CM, quick-mark subject-labelled, History button.
- Bunk: Total 263 (pehle 278 — lunch bahar), Safe 65, lunch subject gayab, 0/0 sahi.
- Exams: Past archive me 1 (Dec End Term), Next UT 15 Feb 2027 (47 days).
- Profile: APP V2.7.0, counts 7 Regular + 0 Mixed + 7 Optional + 1 Break = 15, duplicate banner (Li/Library, Mini Project-11/II), storage ~20MB, "Kabhi backup nahi liya" warning, Install/Search/History.
- Routine: Wed timeline sahi, lekin nch Break abhi bhi "(Theory)" label ke saath dikhta hai (math se bahar hai, display purana hai).

## High bugs (v2.7.1 pehle ye)
1. Historical attendance protected nahi hai. Subject delete/rename/optional karne par purani attendance calc se silently gayab (A 2→1 test me). SlotId badalne (re-import/OCR re-scan) par marked class present bhi count hoti hai aur unmarked bhi — double penalty. Log me 0S aur routine me OS ho to log ignore. Fix: log snapshot/archive subject, unmarked matching date+subject+time se, canonicalise on read/write, delete/rename par warning.
2. Bunk UI safe-now conflated hai. Engine safeBunks (abhi turant) deta hai, UI use hi nahi karta. "Safe Bunks Left" asal me poora future budget (semSafeBunks) hai — student "abhi bunk kar sakta hoon" samjhega. Concept wala 9 vs 27 distinction UI me missing hai. (Concept numbers attainable hain: A=32,C=40,R=60,target65 → safe 9,total 27,max 92% — lekin inputs bina concept underdetermined hai.)

## Medium bugs
- Assignment due date dikhti hai par set nahi kar sakte (due:'' hardcode).
- Exams sync aadha: UT 15 Feb countdown hai par "Koi upcoming exam block nahi" — purana data edit karne par hi block banta hai, existing exams auto-sync nahi.
- Duplicate slotIds se remaining inflated (15→18). semesterStart missing ho to unmarked sirf aaj ka, remaining hardcoded dates se.
- canonicalizeSlots day/time validate nahi karta (Funday/99:99 pass), Sunday slot pass ho jata hai jabki app Mon–Sat hai.
- "Computer Lab" subjectId "Computer" ban jata hai — plain Computer se collide.
- Accessibility "Implemented" overclaim hai: keyboard/tabindex gaps, clickable divs.
- SW update se pehle auto-backup/prompt nahi.

## Low
- getNextSlot 14-day horizon (lambe break me "no next class"), QR day-mismatch accept, esc() single-quote, Lab checkbox semantics confusing, QR lossy hai (faculty drop, naam 14 char, time 5-min quantize — share link behtar hai, ye documented behaviour hai).

## Jo pakka sahi hai (tested)
- Bunk math: 9,900 oracle cases, target 100/NaN/edge sab, koi NaN/Infinity nahi.
- Backup v2 files ke saath roundtrip; galat import par DB byte-identical; classmate file me attendance/naam leak nahi; purana v2.6.6 share token naye me aur naya purane me chalta hai; QR 5 formats roundtrip, Sunday/>36 par saaf error.
- OCR canonicalisation + date parsing (lists/ranges/confusables/leap), SW install ek 404 par bhi, sirf apne cache delete, navigation timeout fallback.
- JSON import cap 50MB hai (5MB wali purani chinta galat thi — classmate file alag 5MB hai).

## 22 features verdict
Partial (11): offline Tesseract, historical protection (weak), college policies (lab weight+duty; condonation/medical nahi), single-lecture simulation (sirf date-range), multi-friend compare (store kai, compare ek), group free-time (pairwise), assignment deadlines, revision scheduler (checklist), analytics (donut/bars, trend nahi), undo (sirf reschedule), + notifications partial sahi hai.
Missing (11): multi-semester, subject-wise targets, Sunday/custom days, calendar PDF scan (save-only), learned OCR aliases, internal marks, SGPA/CGPA, backlog, study planner, PYQ repository, PIN lock, auto-backup before update. (Academic performance tracking bhi missing hai.)
Offline OCR pakka NO hai: libs/ me sirf qrcode+jsqr; tesseract/worker/WASM/traineddata bundled nahi, CDN fallback hai — pehla OCR internet maangega.

## Abhi bhi unverified (real device chahiye)
Real OCR accuracy alag-alag timetable photos par, camera QR permission/BarcodeDetector, iOS Safari SW/install, dusri baar offline OCR cache, low-end phone performance, timezone/DST India ke bahar.

## Recommendation
Roadmap sahi hai: pehle v2.7.1 — historical integrity + safe-now label + assignment due + exam auto-sync + canonicalize validation + Computer Lab + break display label. Phir v2.8 Bunk Intelligence UI. Usse pehle Profile se Backup JSON le lo (storage persistent nahi hai, 20MB data hai).
