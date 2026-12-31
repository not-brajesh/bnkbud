# bnkbud v2.6.6 → v2.7.0 — Poori Report
Date: 30 Dec 2026 (IST) · App: ~/Desktop/bnkbud (localhost:8080) · Purana version backup: ~/Desktop/bnkbud-v2.6.6-backup

## Kaise test kiya
1. Mac ke Safari me localhost:8080 par app live use kiya — Today, Routine, Bunk Calc, Syllabus, Exams, Profile sab tabs.
2. Poora code audit (app.js, engine.js, scanner.js, style.css, index.html, sw.js, manifest.json) — har claim code me verify karke.
3. Missing cheezein add karke v2.7.0 banaya, automated tests chalaye (engine 127 assertions, scanner 56 assertions, syntax checks), phir Mac par wapas rakha.

## Live use me jo mila (v2.6.6)
- Lunch Break OCR se "nch Break" ban ke Regular subject tha, "3 Bunks Left" alert ke saath.
- Duplicate subjects: 0S / O0S / OS, aunch Break / nch Break, Li / Library, Mini Project-11 / Mini Project-II (Profile: 15 subjects, 8 Regular + 7 Optional).
- Next Class shaam ko bhi aaj subah 9:30 ki class dikha raha tha.
- 0/0 classes par 100% + "Safe Zone, 69/69 bunks left".
- End Term 04–14 Dec 2026 ka block "Active" me tha, jabki next exam 15 Feb 2027 ka Unit Test hai.

## Code audit me jo bade missing/risky hisse mile
### P0 — Data loss / galat number
1. Backup full nahi tha: JSON backup me files store (syllabus PDFs, notes photos, timetable photo) save hi nahi hota tha. Restore = files gayab.
2. Restore pehle purana data clear karta tha, phir validate — galat file = data gaya, aadha restore.
3. Classmate File download personal attendance + settings bhej deta tha (privacy leak, promise ke against).
4. Preset / QR / Join-link / OCR-save ek tap me attendance saaf kar sakte the, bina confirm/undo.
5. Unmarked purani classes gayab ho jati thi — mark bhoolne par safe bunks badh sakte the, koi reminder nahi.
6. Subject identity exact string thi — duplicates, Lunch Break subject, Profile count galat (mixed subjects).
7. Recovery number ("next N classes attend karo") code me tha, screen par nahi.

### P1 — Roz ke missing features
- Attendance clear/unmark nahi, history list nahi, export nahi; future date bhi mark ho jati thi.
- Practicals/Assignments add/edit/delete nahi (preset-only dead-end); syllabus PDF/notes/topics delete/edit nahi.
- Search kahin nahi; bell icon settings kholta tha, reminders/notifications zero.
- Install prompt nahi, update prompt nahi, storage/backup-age nahi dikhta tha.
- Exams: countdown aur exam-block do alag system, sync nahi; past blocks hamesha Active; prep tasks sirf pehle 2 units.
- OCR: break variants subject ban jate the, confusables (0S/OS) alag, dedupe nahi, kuch real subjects (Computer Lab, Class Test) delete ho jate the, 2-hour theory lab ban jati thi.
- Exam/calendar date parsing: "12 Jan", "12,13,14 Jan", ranges miss ho jate the; calendar fallback har date ko holiday bana deta tha.
- Forms validation kamzor (end<=start, semester end<start, division silent default), unsaved syllabus text re-render par ud jata tha.

### P2 — Offline/PWA/accessibility
- Service worker install all-or-nothing (ek icon 404 = offline band), slow network par cache fallback hang, dusre projects ke cache delete ho sakte the.
- Offline OCR language data cache hone ke baad bhi CDN try karta tha.
- Zoom band (user-scalable=no), chhote touch targets, focus/Escape/aria missing, chalk mode me safed cards.

## v2.7.0 me kya add/fix kiya
### Data safety
- Backup v2: files (PDF/photos) base64 ke saath included, counts ke saath. Restore pehle poora validate, phir ek transaction me saare 5 stores replace. Purane v1 backup bhi chalte hain.
- Classmate File ab sirf share data bhejta hai — attendance/settings nahi. Classmate file import bhi hai.
- Har destructive action par confirm + preview counts: preset, join-link, QR apply/replace, OCR save, backup import, delete (slot/file/topic/friend/exam-block), reset par backup ki salah + double confirm.
- PDF magic-byte + size check (25MB), photo 15MB, JSON 50MB caps; PDF hamesha application/pdf type se khulta hai (disguised HTML band).

### Attendance/bunk sahi kiya
- Break subjects (nch/aunch/lunch/recess...) attendance/bunk/alert se bahar — purana "nch Break" data bhi ab count nahi hoga, Profile se one-tap remove bhi hai.
- Subject canonicalisation: 0S/O0S→OS, D8MS→DBMS, S P C R→SPCR, Mini Project-11→II, Li→Library. Profile me duplicate banner + Merge tool (routine/attendance/syllabus/files sab merge).
- Unmarked purani classes count hoti hain + Today/Bunk par banner + History. Safe bunks ab bhoolne par nahi badhte.
- 0/0 par "— Abhi koi class done nahi", jhootha 100% Safe Zone band. Bunk screen par recovery ("next N classes attend karo"), impossible + max possible %, unmarked count.
- Next Class: Live now / aaj ki agli / "Aaj done — kal ki pehli class" (din+date ke saath), countdown har minute. Quick tiles subject batate hain aur auto-advance hote hain. Mark All sirf shuru ho chuki classes, overwrite par confirm.
- Attendance cycle me Clear state, future marking par warning, History screen (date-grouped, subject filter, tap-to-change), CSV export.
- Leave simulator exams/holidays/reschedule aur already-marked classes ko sahi handle karta hai, galat date par error dikhata hai, per-subject breach list.

### Screens complete ki
- Exams: past blocks archive me, upcoming pehle, default tab nearest exam, prep tasks saare units, exam date edit se block sync, custom exam add. Practicals/Assignments add/edit/delete.
- Syllabus: notes photo preview+delete, PDF delete, topics add/delete, College/Self alag toggles, subject filter. Profile subject search + global search.
- Bell = Reminders: next class, upcoming exams, pending assignments, unmarked count, .ics calendar download (alarms ke saath), notifications enable (honest: app khula rehne par nudge).
- Profile: sahi Regular/Mixed/Optional/Break counts, Install button (iOS instructions fallback), storage status + last backup date + reminder, theme toggle.
- OCR editor: per-row delete, invalid rows highlight + save block, dedupe warning, rename saari rows par, break rows drop. Slot editor validation.
- Hash routing + back button modal band karta hai, Escape close, aria labels/current/pressed, syllabus autosave, date rollover (aadhi raat ke baad sahi din).

### OCR/QR/offline
- Scanner canonicalisation har return point par: break drop, confusable fold, lab suffix alag, dedupe+merge, frequency voting (OS jeetega 0S se). Computer Lab/Class Test jaise subjects ab delete nahi hote; 2-hour theory lab nahi banti.
- Date parsing: "12 Jan", "1st Jan", "12-Jan-27", "25/12", "12,13,14 Jan 2027", ranges expand, OCR confusables (12-O1-2027, l2 Jan). Calendar har-date-holiday fallback band.
- Camera: invalid QR par scanning resume, friendly Hinglish permission errors, band karne par camera pakka band, 10fps throttle.
- QR: galat/empty QR reject, 36+ subjects par silent CLASS ki jagah saaf error + share-link fallback, Sunday class chupke se Monday nahi banti.
- Share link me ab unit topics, exams, lab mode, reschedules bhi jate hain; purane link naye app me aur naye link purane app me chalte hain (tested).
- Service worker: ek asset fail hone par bhi offline chalta hai, slow network par 2.5s me cache, sirf bnkbud ke purane cache delete, update par "Naya version — Reload" prompt.
- Accessibility: zoom on, 44px touch targets, focus outline, reduced-motion, chalk mode cards sahi, iOS input zoom band.

## Tests
- Engine: 127 assertions pass (math edges, unmarked, break, __proto__, share/QR validation, backup v2 roundtrip, galat import par DB untouched, preset, DB retry).
- Scanner: 56 assertions pass (canonicalisation, date parsing, type rules).
- App: syntax + fake-DOM smoke (saari screens + empty states render, crash nahi).
- Ek integration bug khud pakda aur fix kiya: engine ka isBreakSubject "nch Break" ko pehchan nahi raha tha — ab pehchanta hai, summary me subject gayab verified.

## Abhi bhi bacha hai (jaanboojh kar / agli baari)
1. Background notifications: web PWA (khaas iOS) bina server ke pakki background class reminder nahi de sakta. Abhi .ics calendar alarm + app-khula nudge hai. Pakka chahiye to push server lagega.
2. Sunday classes: routine Mon–Sat hi hai (QR/OCR/UI sab). Sunday batch hai to ye alag feature hai.
3. Offline OCR ke Tesseract worker/WASM files libs/ me nahi hain — pehli baar online OCR chalega, phir cache. Poora offline chahiye to worker+core files download karke libs/ me rakhni hongi.
4. Academic calendar PDF se dates nahi nikalti (sirf save hoti hai) — photo se nikalti hai.
5. Multi-semester archive nahi hai — naya semester = backup leke reset/re-setup.
6. Learned aliases (ek baar correction = har scan me yaad) aur OCR confidence highlight — agli baari ke best candidates.
7. App me profile "shivam, aids • c" hai — ye test data hai ya classmate ka, confirm nahi hua, isliye us data ko haath nahi lagaya. Duplicate subjects merge karne ke liye Profile me Merge button ready hai, ek-ek karke tum confirm karke kar sakte ho.

## Kaise chalaye
- Mac par server wahi hai: http://localhost:8080/?v=2.7.0 (hard refresh Cmd+Shift+R ek baar, purana cache saaf ho jayega).
- Phone par Add to Home Screen karke install karo; Profile me Install button + storage status dikhega.
- Pehle Profile → Backup JSON le lo (ab files ke saath full backup hai), phir duplicates merge karo.
- Kuch galat lage to purana version ~/Desktop/bnkbud-v2.6.6-backup me surakshit hai.
