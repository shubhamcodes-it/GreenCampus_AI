# Green Campus AI

A small, full-stack campus sustainability app built with a responsive HTML/CSS/JavaScript frontend and a Python standard-library API. Open `frontend/index.html` for an interactive browser-storage preview, or run the Python server for SQLite-backed local use.

The same frontend can be deployed as a static Firebase app. When configured, it uses Firebase Hosting, Firebase Authentication (email and password), and Cloud Firestore directly from the browser. The Firebase build does not use a server, Cloud Functions, Cloud Storage, SMS sign-in, or a paid billing plan.

## Run on Windows

### Quick browser preview

Open `frontend/preview.html` in a browser. It bundles the dashboard’s HTML, styles, and JavaScript into one file, works without the server, and saves reports, readings, audits, and completed actions in that browser’s local storage.

### SQLite-backed local app

1. Install Python 3.10 or later if it is not already installed.
2. Double-click `run.bat`. It starts the local server and opens the webpage automatically. The server runs in a minimized console; close that window to stop it.
3. For manual startup, open PowerShell in this folder, run `python backend/server.py`, then open [http://127.0.0.1:8765](http://127.0.0.1:8765).

The first launch creates `data/green_campus.sqlite3` and inserts a starter campus dataset. Subsequent launches keep your data. To restore the starter data, stop the server and delete that database file; it will be recreated next time you launch the app.

## Project folders

- `frontend/` — HTML pages and the standalone browser preview
- `frontend/css/` — application stylesheets
- `frontend/js/` — dashboard and sign-in scripts
- `backend/` — Python API and local web server
- `data/` — SQLite database
- `run.bat` — Windows launcher

## Working features

- Building-level energy, water, waste, and sustainability metrics
- Separate resource dashboard at `resources.html`, with an all-resource view and per-building filter
- Dedicated `insights.html`, `actions.html`, and `impact.html` dashboards linked from every sidebar
- Seven-day energy and water charts built from stored meter readings
- Local analysis that compares today's readings with recent readings and flags spikes
- Waste segregation score calculated from the latest saved audits
- Recommended actions that persist when marked complete
- Impact totals that update from completed actions and are explicitly labeled as estimates
- Issue reports that persist and appear in the insights panel
- Forms to save daily energy/water totals and waste audit counts
- Local account registration, sign-in, session status, and sign-out at `signup.html` and `login.html`
- Building filters, responsive layouts, validation, and API error messages

## Firebase setup (Spark / no-cost plan)

1. Create a Firebase project and keep it on the **Spark** plan. Do not link a Cloud Billing account.
2. In **Authentication → Sign-in method**, enable **Email/Password**.
3. Create a **Cloud Firestore** database in Standard edition. Choose the region closest to your campus; the database region cannot be changed later.
4. Register a Web app in **Project settings → Your apps**. Copy its Firebase config into `frontend/js/firebase-config.js`, replacing each `YOUR_…` placeholder.
5. Install the Firebase CLI (`npm install -g firebase-tools`), then run these commands from this project folder. If Firebase Authentication rejects the hosted site, add the `PROJECT_ID.web.app` domain under **Authentication → Settings → Authorized domains**.

   ```powershell
   firebase login
   firebase use --add
   firebase deploy --only hosting,firestore:rules,firestore:indexes,auth
   ```

6. Open the `PROJECT_ID.web.app` address shown after deployment. Register a campus account; the first account seeds the demo readings and audits in Firestore.

The Firestore rules keep account profiles and issue reports private to each account, restrict campus readings and audits to signed-in users, and store action completion per student. The demo treats anyone who registers as a member of its sample Northview campus; it does not verify a university email domain. Do not replace the rules with public read/write rules. The local Python/SQLite mode remains available when the config still contains placeholders.

### What stays free

This setup uses Firebase's Spark plan and email/password authentication. Current no-cost allowances include Hosting up to 10 GB stored and 360 MB/day transferred, plus Firestore up to 1 GiB stored, 50,000 reads/day, 20,000 writes/day, 20,000 deletes/day, and 10 GiB/month outbound. Usage above Spark limits can make that product unavailable until the next billing cycle. Phone/SMS authentication, Cloud Functions, and linking a billing account are excluded from this project setup. Check Firebase's [pricing page](https://firebase.google.com/pricing) because quotas and plan terms can change.

## API routes

- `GET /api/health` — server status
- `GET /api/session` — current local account session
- `POST /api/auth/signup` — create an account and start a session
- `POST /api/auth/login` — verify an account and start a session
- `POST /api/auth/logout` — end the current session
- `GET /api/dashboard?building=all|library|science|residence|commons` — dashboard metrics, chart points, insights, actions, and impact
- `POST /api/readings` — save today's energy or water total for a metered building
- `POST /api/waste-audits` — save a waste audit
- `POST /api/reports` — submit a campus issue
- `POST /api/actions/{id}/complete` — log a recommended action

## Analysis and limits

This hackathon version uses transparent anomaly checks and benchmark formulas; it does not connect to live campus meters. Waste is measured through saved audit counts. In local mode, accounts and sessions are stored in SQLite for localhost demos. In Firebase mode, identity is handled by Firebase Authentication and campus data is stored in Firestore. A trained image classifier and a facilities review workflow are not included. Estimated action impact is not verified savings.

When Firebase is configured, email/password accounts are handled by Firebase Authentication, and readings, audits, reports, and action completions are stored in Firestore under the rules in `firestore.rules`. The Firebase demo still uses sample meter readings and rule-based anomaly checks, not live sensors or a trained AI model.

## Palette

- Forest green: `#103c2c`
- Deep forest: `#0b2d22`
- Electric leaf: `#d5f267`
- Warm canvas: `#f3f6ee`
- Water accent: `#81b8c6`
- Waste accent: `#f0a05b`


