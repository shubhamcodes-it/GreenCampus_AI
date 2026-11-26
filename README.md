# Green Campus AI

A small, full-stack campus sustainability app built with a responsive HTML/CSS/JavaScript frontend and a Python standard-library API. Open `frontend/index.html` for an interactive browser-storage preview, or run the Python server for SQLite-backed local use.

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

This hackathon version uses transparent local anomaly checks and benchmark formulas; it does not connect to live campus meters. Waste is measured through saved audit counts. Account data and sessions are stored in the local SQLite database, but this prototype is intended for localhost demos and is not a production identity system. A trained image classifier, facilities review workflow, and remote deployment are not included. Estimated action impact is not verified savings.

## Palette

- Forest green: `#103c2c`
- Deep forest: `#0b2d22`
- Electric leaf: `#d5f267`
- Warm canvas: `#f3f6ee`
- Water accent: `#81b8c6`
- Waste accent: `#f0a05b`

