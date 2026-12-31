# bnkbud — Your Offline Bunk Buddy & College OS

> **No more messaging yourself on WhatsApp just to find your timetable, syllabus PDF, or that one "class cancelled" notice.**

---

## Why I Built bnkbud

Last semester was pure chaos.

Every single week, my **"Message Yourself" chat on WhatsApp** turned into a messy dumping ground — timetable screenshots, mixed-department syllabus PDFs, exam dates, random *"tomorrow's lecture is cancelled"* forwards, and classroom board photos. Whenever I actually needed to check what class was next, how many bunks I had left, or whether a lab was off, I had to scroll through dozens of buried messages just to find it.

It was frustrating, slow, and way too much friction for something every college student deals with every single day.

**That's why Bunk Buddy (`bnkbud`) is here** — a fast, fun, 100% offline-first sketchbook PWA that keeps your routine, attendance math, bunk strategy, notices, syllabus, and exams in one clean place on your phone. Zero login, zero servers, zero WhatsApp scrolling.

---

## Features That Actually Make College Life Easier (and Fun)

### 1. Today Dashboard — Your Day at a Glance
- **Live Attendance & Bunk KPIs**: Instantly see your **Overall Attendance %**, **Total Bunks Left** for the semester, **Safe Now** count, and **Today's Attendance** progress.
- **This Week's Safe Bunks (Mon–Sat)**: A weekly safe-bunk radar that highlights how many safe bunks you have each day and recommends the safest lectures to skip.
- **One-Tap Quick Mark**: Mark classes as **Present**, **Bunk**, **Cancelled**, or **Duty** in one tap, or hit **Mark All Present (elapsed)** at the end of the day without accidentally marking future classes.
- **Live & Next Class Countdown**: Always know what's running right now or up next, with room number and faculty.

### 2. Smart Notice Inbox & Direct WhatsApp Share
- **Dedicated Notices Page (`N` Icon)**: Accessible right from the Today dashboard or the **`N`** button next to the QR icon on the Routine page.
- **Share Straight from WhatsApp**: Install `bnkbud` to your Home Screen, tap **Share** on any WhatsApp text notice, PDF, or photo, and pick **bnkbud** (powered by Web Share Target v2).
- **Offline Auto-Scheduler**: Automatically reads and categorizes notices into **Class Off**, **Exams**, **Timetable**, or **Info** — and auto-schedules holidays, cancelled lectures, exam-off blocks, or timetable updates date-wise.

### 3. Routine, Weekly Grid, Academic Calendar & Multi-Friend Compare
- **4 Routine Views**:
  - **Timeline**: Clean day-by-day vertical schedule.
  - **Weekly Grid**: Flip between Time×Day and Day×Time, plus **drag-and-drop / tap-to-move 1-time reschedules** without messing up your permanent timetable.
  - **Month & Academic Calendar**: View your official Academic Calendar PDF/photo offline, with holidays and exam dates automatically blocking regular classes.
  - **Multi-Friend Compare**: Scan any friend's `bnkbud` QR code — even from another division or department — to see **Morning Pickup**, **Evening Exit**, **Common Free Time** (for lunch/hangouts), and a **Full Week Combined Grid**.

### 4. Bunk Calc — Math That Saves Your Attendance
- **Interactive Attendance / Bunk Ring**: Tap the ring to toggle between live **Attendance %** (with your 75% target marker) and **Day-1 Semester Bunks Left**.
- **Smart Bunk Planner**: Pick any date to see which classes are safe to skip, which ones are tight, and **which of your friends are free at the exact same slot**.
- **Plan My Week**: Tap multiple lectures across the week to test cumulative bunk combinations live and catch target violations before you skip.
- **What-If Simulator & Leave Simulator**: Preview `+1 Attend / +1 Bunk` or simulate multi-day trips/leaves (automatically skipping holidays and exam days).
- **College-Accurate Controls**: Switch lab weightage (**Lab = 2 classes** vs **Lab = 1 session**), set per-subject custom attendance targets, track medical/condonation eligibility, and view a **6-week attendance trend**.

### 5. Syllabus, PDFs & Notes Vault
- **Mixed Syllabus PDF Auto-Filter**: Upload a huge college-wide syllabus PDF and `bnkbud` automatically filters and extracts only the subjects matching your **Department, Year, and Division**.
- **Dual Progress Tracking**: Track every unit and topic separately for **College Done** and **Self-Study Done**.
- **Offline Files & Board Photos**: Store official syllabus PDFs and compressed handwritten/board note images right inside IndexedDB.

### 6. Exams, CGPA & Academic Power Tools
- **Exam Countdowns & Auto-Off Blocks**: Track Unit Test, Mid Term, and End Term dates with prep checklists — exam days automatically pause regular classes in Routine and Bunk Calc.
- **Exam Conflict Detector**: Flags overlapping exam dates automatically.
- **Practicals & Assignments**: Keep submission stages and pending tasks in check.
- **Built-In Power Tools**: **CGPA Calculator & Predictor**, **PYQ Vault**, **Study Timer & Plan**, **Semester Archives**, **Audit Log**, **Undo/Redo**, and **PIN Lock**.

### 7. Offline Timetable OCR & Zero-Friction Sharing
- **On-Device Timetable Photo Scanner**: Upload a photo of your college timetable and extract slots offline using bundled Tesseract.js 2D grid OCR + a 30-second quick-edit table.
- **QR Code Hub & Classmate Share Link**: Share your division's timetable, syllabus, exams, and holidays with classmates via a pre-filled link or QR code — while keeping your personal attendance 100% private.

### 8. Hand-Drawn Sketchbook Feel & Tactile Gestures
- **Paper & Chalk Themes**: Crisp monochrome Paper (light) and Chalk (dark) hand-drawn notebook aesthetics.
- **Floating Pill Dock & Micro-Interactions**: 300ms spring-gliding tab pill, skeleton handoff transitions, liquid-fill favorite hearts, shared-element photo zoom, velocity tilt, haptic detents, per-digit number rolls, stack-recede modals, and morphing progress buttons.
- **Left & Right Edge-Swipe Back**: Swipe inward from either the left or right edge on any page to smoothly navigate back (or close an open sheet).

---

## Privacy & Offline-First Architecture

- **100% Local**: All data lives in your browser's **IndexedDB** and **Service Worker Cache**. No accounts, no cloud database, no analytics.
- **Zero-Build Stack**: Pure HTML5, CSS3, and Vanilla JavaScript — no bundler, no npm runtime dependencies.
- **Full Data Portability**: Export/restore via **JSON**, **Encrypted Backup**, **Attendance CSV**, **Backup `.doc`**, **Academic PDF Report**, or **`.ics` Calendar Reminders**.

---

## Run Locally

Because `bnkbud` is a zero-build PWA, any static HTTP server works:

```bash
cd bnkbud
python3 -m http.server 8080
```

Then open `http://localhost:8080` in your browser.

### Install on Phone (PWA + WhatsApp Share)
1. Open your deployed HTTPS URL on **Chrome (Android)** or **Safari (iOS)**.
2. Tap **Install App** / **Add to Home Screen**.
3. On Android, you can now share notices, PDFs, or timetable photos straight from **WhatsApp → Share → bnkbud**.

---

## Project Structure

```text
bnkbud/
├── index.html          # App shell, floating 5-tab dock, modal container
├── style.css           # Paper & Chalk sketchbook theme + micro-interaction styles
├── app.js              # UI screens (Today, Routine, Notices, Bunk Calc, Syllabus, Exams, Profile)
├── engine.js           # IndexedDB layer, attendance/bunk math, compare & week planner
├── scanner.js          # Offline 2D grid timetable OCR, mixed syllabus parser, smart notice parser
├── interactions.js     # 10 tactile micro-interactions + left/right edge-swipe back
├── sw.js               # Offline-first Service Worker + Web Share Target inbox handoff
├── manifest.json       # PWA manifest with Web Share Target v2
├── libs/               # Bundled offline libraries (Tesseract.js, jsQR, QRCode)
├── icons/              # PWA & Apple Touch icons
└── tests/              # Master Pilot (200 scenarios), 1,500-case OCR benchmark & 30-day simulator
```

---

## Verification & Testing

- **Master Pilot Suite** (`tests/master_pilot_t001_t200.js`): **189/189** executable scenarios passing (attendance oracles, edge-case bunk math, 10,000-record stress tests, sharing, security, and PWA checks).
- **OCR Extreme Benchmark** (`tests/ocr_extreme_1500.js`): **1,500/1,500** timetable parsing test cases passing.

---

Built by **Brajesh Kumar** — for every student tired of digging through their own WhatsApp chat at 8:55 AM.
