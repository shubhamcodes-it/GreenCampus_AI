#!/usr/bin/env python3
"""Green Campus AI local web app server (Python standard library only)."""

from __future__ import annotations

import json
import hashlib
import hmac
import mimetypes
import secrets
import sqlite3
import re
from datetime import date, datetime, timedelta
from contextlib import contextmanager
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from http.cookies import SimpleCookie
from pathlib import Path
from statistics import median
from urllib.parse import parse_qs, unquote, urlparse


PROJECT_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = PROJECT_DIR / "frontend"
DATA_DIR = PROJECT_DIR / "data"
DB_PATH = DATA_DIR / "green_campus.sqlite3"
HOST = "127.0.0.1"
PORT = 8765

BUILDINGS = {
    "library": {"name": "Main library", "energy_target": 343.0, "water_target": 4457.0, "metered": True},
    "science": {"name": "Science block", "energy_target": 420.0, "water_target": 4913.0, "metered": True},
    "residence": {"name": "Residence hall", "energy_target": 290.0, "water_target": 3478.0, "metered": True},
    "commons": {"name": "Student commons", "energy_target": 155.0, "water_target": 2450.0, "metered": False},
}

ACTION_SEEDS = [
    ("water", "Inspect the library’s overnight water use", "water", "library", "Facilities check", 0, 3200, 0, "~3,200 L / week"),
    ("energy", "Switch off idle lab equipment after 9 PM", "energy", "science", "Energy action", 45, 0, 0, "~45 kWh / day"),
    ("waste", "Refresh recycling labels in the commons", "waste", "commons", "Waste action", 0, 0, 18, "~18 kg / week"),
]


def connect_db() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(DB_PATH, timeout=10)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    return db


@contextmanager
def database():
    db = connect_db()
    try:
        with db:
            yield db
    finally:
        db.close()


def initialize_db() -> None:
    with database() as db:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS readings (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                building_id TEXT NOT NULL,
                metric TEXT NOT NULL CHECK(metric IN ('energy', 'water')),
                reading_date TEXT NOT NULL,
                value REAL NOT NULL CHECK(value >= 0),
                recorded_at TEXT NOT NULL,
                UNIQUE(building_id, metric, reading_date)
            );
            CREATE TABLE IF NOT EXISTS waste_audits (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                building_id TEXT NOT NULL,
                total_items INTEGER NOT NULL CHECK(total_items > 0),
                correctly_sorted INTEGER NOT NULL CHECK(correctly_sorted >= 0),
                note TEXT NOT NULL DEFAULT '',
                audited_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                issue_type TEXT NOT NULL,
                building_id TEXT NOT NULL,
                description TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open',
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS actions (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                category TEXT NOT NULL,
                building_id TEXT NOT NULL,
                detail TEXT NOT NULL,
                potential_energy REAL NOT NULL DEFAULT 0,
                potential_water REAL NOT NULL DEFAULT 0,
                potential_waste REAL NOT NULL DEFAULT 0,
                estimate_label TEXT NOT NULL,
                completed_at TEXT
            );
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                email TEXT NOT NULL UNIQUE COLLATE NOCASE,
                password_salt TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sessions (
                token_hash TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )

        if db.execute("SELECT COUNT(*) FROM readings").fetchone()[0] == 0:
            energy = {
                "library": [392, 384, 376, 398, 388, 391, 418],
                "science": [432, 428, 435, 439, 422, 428, 512],
                "residence": [358, 350, 362, 355, 349, 357, 354],
            }
            water = {
                "library": [5200, 5100, 5050, 5180, 5150, 5210, 6460],
                "science": [7050, 6980, 7100, 7020, 7140, 7010, 7120],
                "residence": [4950, 5030, 4990, 5100, 5160, 5120, 5040],
            }
            now = datetime.now().isoformat(timespec="seconds")
            today = date.today()
            for building_id, values in energy.items():
                for offset, value in enumerate(values):
                    reading_day = today - timedelta(days=6 - offset)
                    db.execute(
                        "INSERT INTO readings(building_id, metric, reading_date, value, recorded_at) VALUES (?, 'energy', ?, ?, ?)",
                        (building_id, reading_day.isoformat(), value, now),
                    )
            for building_id, values in water.items():
                for offset, value in enumerate(values):
                    reading_day = today - timedelta(days=6 - offset)
                    db.execute(
                        "INSERT INTO readings(building_id, metric, reading_date, value, recorded_at) VALUES (?, 'water', ?, ?, ?)",
                        (building_id, reading_day.isoformat(), value, now),
                    )

        if db.execute("SELECT COUNT(*) FROM waste_audits").fetchone()[0] == 0:
            samples = [("library", 100, 72), ("science", 100, 68), ("residence", 100, 74), ("commons", 100, 74)]
            now = datetime.now().isoformat(timespec="seconds")
            for building_id, total, correct in samples:
                db.execute(
                    "INSERT INTO waste_audits(building_id, total_items, correctly_sorted, note, audited_at) VALUES (?, ?, ?, 'Sample audit', ?)",
                    (building_id, total, correct, now),
                )

        if db.execute("SELECT COUNT(*) FROM actions").fetchone()[0] == 0:
            for action in ACTION_SEEDS:
                db.execute(
                    """INSERT INTO actions(id, title, category, building_id, detail, potential_energy,
                       potential_water, potential_waste, estimate_label)
                       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                    action,
                )


def clamp_score(value: float) -> int:
    return max(0, min(100, round(value)))


def latest_reading(db: sqlite3.Connection, building_id: str, metric: str, on_or_before: str | None = None) -> sqlite3.Row | None:
    if on_or_before:
        return db.execute(
            "SELECT * FROM readings WHERE building_id=? AND metric=? AND reading_date<=? ORDER BY reading_date DESC LIMIT 1",
            (building_id, metric, on_or_before),
        ).fetchone()
    return db.execute(
        "SELECT * FROM readings WHERE building_id=? AND metric=? ORDER BY reading_date DESC LIMIT 1",
        (building_id, metric),
    ).fetchone()


def get_actions(db: sqlite3.Connection) -> list[dict]:
    rows = db.execute("""SELECT * FROM actions
        ORDER BY CASE id WHEN 'water' THEN 1 WHEN 'energy' THEN 2 WHEN 'waste' THEN 3 ELSE 4 END, id""").fetchall()
    return [
        {
            "id": row["id"],
            "title": row["title"],
            "category": row["category"],
            "building": BUILDINGS.get(row["building_id"], {}).get("name", row["building_id"]),
            "detail": row["detail"],
            "estimate": row["estimate_label"],
            "completed": bool(row["completed_at"]),
            "potentialEnergy": row["potential_energy"],
            "potentialWater": row["potential_water"],
            "potentialWaste": row["potential_waste"],
        }
        for row in rows
    ]


def calculate_impact(db: sqlite3.Connection, actions: list[dict]) -> dict:
    completed = [action for action in actions if action["completed"]]
    return {
        "energy": sum(action["potentialEnergy"] for action in completed),
        "water": sum(action["potentialWater"] for action in completed),
        "waste": sum(action["potentialWaste"] for action in completed),
        "completed": len(completed),
        "goalProgress": min(100, round(len(completed) / 5 * 100)),
    }


def get_latest_audits(db: sqlite3.Connection, building_ids: list[str]) -> list[sqlite3.Row]:
    if not building_ids:
        return []
    marks = ",".join("?" for _ in building_ids)
    return db.execute(
        f"""SELECT a.* FROM waste_audits a
            JOIN (SELECT building_id, MAX(id) AS id FROM waste_audits WHERE building_id IN ({marks}) GROUP BY building_id) latest
            ON latest.id = a.id""",
        building_ids,
    ).fetchall()


def analyze_insights(db: sqlite3.Connection, building_ids: list[str], selected: str) -> list[dict]:
    insights: list[dict] = []
    thresholds = {"energy": 0.15, "water": 0.20}
    for building_id in building_ids:
        building = BUILDINGS[building_id]
        for metric in ("energy", "water"):
            current = latest_reading(db, building_id, metric)
            if not current:
                continue
            history = db.execute(
                "SELECT value FROM readings WHERE building_id=? AND metric=? AND reading_date<? ORDER BY reading_date DESC LIMIT 7",
                (building_id, metric, current["reading_date"]),
            ).fetchall()
            if len(history) < 3:
                continue
            reference = median([row["value"] for row in history])
            change = (current["value"] - reference) / reference if reference else 0
            if change <= thresholds[metric]:
                continue
            category = metric
            action_id = "water" if metric == "water" else "energy"
            severity = "high" if change >= 0.23 else "medium"
            if metric == "water":
                title = "Unusual water use detected"
                description = f"Today's reading is {round(change * 100)}% above this building’s recent median. Check for a running fixture or leak."
                potential = "~3,200 L / week"
            else:
                title = "Energy use is above its usual level"
                description = f"Today's reading is {round(change * 100)}% above this building’s recent median. Review after-hours equipment use."
                potential = "~45 kWh / day"
            insights.append({
                "id": f"anomaly-{building_id}-{metric}",
                "category": category,
                "building": building["name"],
                "title": title,
                "description": description,
                "severity": severity,
                "severityLabel": "High priority" if severity == "high" else "Review",
                "potential": potential,
                "actionId": action_id,
                "kind": "anomaly",
            })

    audits = get_latest_audits(db, building_ids)
    total = sum(row["total_items"] for row in audits)
    correct = sum(row["correctly_sorted"] for row in audits)
    waste_rate = 100 * correct / total if total else 0
    if total and waste_rate < 78:
        insights.append({
            "id": "waste-audit-opportunity",
            "category": "waste",
            "building": "Campus waste audits",
            "title": "Recycling contamination can be reduced",
            "description": f"Recent audits show {round(100 - waste_rate)}% of sampled items were placed in the wrong stream. Clearer bin labels may help.",
            "severity": "opportunity",
            "severityLabel": "Opportunity",
            "potential": "~18 kg / week",
            "actionId": "waste",
            "kind": "audit",
        })

    reports = db.execute("SELECT * FROM reports WHERE status='open' ORDER BY id DESC LIMIT 8").fetchall()
    for row in reports:
        insights.append({
            "id": f"report-{row['id']}",
            "category": row["issue_type"].lower(),
            "building": BUILDINGS.get(row["building_id"], {}).get("name", row["building_id"]),
            "title": "New campus report received",
            "description": row["description"],
            "severity": "report",
            "severityLabel": "Student report",
            "potential": "Queued for review",
            "actionId": None,
            "kind": "report",
        })

    if selected != "all":
        insights = [item for item in insights if item["building"] == BUILDINGS[selected]["name"] or item["category"] == "waste" and item["building"] == "Campus waste audits"]
    insights.sort(key=lambda item: {"high": 0, "medium": 1, "opportunity": 2, "report": 3}.get(item["severity"], 4))
    return insights[:8]


def dashboard_payload(db: sqlite3.Connection, selected: str) -> dict:
    if selected != "all" and selected not in BUILDINGS:
        raise ValueError("Unknown building")
    all_building_ids = [key for key, value in BUILDINGS.items() if value["metered"]]
    if selected == "all":
        reading_buildings = all_building_ids
        waste_buildings = list(BUILDINGS)
    else:
        reading_buildings = [selected] if BUILDINGS[selected]["metered"] else []
        waste_buildings = [selected]

    current_values = {"energy": 0.0, "water": 0.0}
    target_values = {"energy": 0.0, "water": 0.0}
    for building_id in reading_buildings:
        for metric in ("energy", "water"):
            reading = latest_reading(db, building_id, metric)
            if reading:
                current_values[metric] += reading["value"]
                target_values[metric] += BUILDINGS[building_id][f"{metric}_target"]

    energy_score = clamp_score(100 * target_values["energy"] / current_values["energy"]) if current_values["energy"] else 0
    water_score = clamp_score(100 * target_values["water"] / current_values["water"]) if current_values["water"] else 0
    audits = get_latest_audits(db, waste_buildings)
    audit_total = sum(row["total_items"] for row in audits)
    audit_correct = sum(row["correctly_sorted"] for row in audits)
    waste_percent = round(100 * audit_correct / audit_total) if audit_total else 0
    latest_audit_at = max((row["audited_at"] for row in audits), default=None)
    waste_score = clamp_score(100 * waste_percent / 87) if waste_percent else 0
    overall = round((energy_score + water_score + waste_score) / 3) if (current_values["energy"] or audit_total) else 0

    today = date.today()
    chart_start = today - timedelta(days=6)
    marks = ",".join("?" for _ in reading_buildings)
    history_by_metric = {}
    for metric in ("energy", "water"):
        if reading_buildings:
            rows = db.execute(
                f"SELECT reading_date, SUM(value) AS total FROM readings WHERE metric=? AND building_id IN ({marks}) AND reading_date>=? GROUP BY reading_date ORDER BY reading_date",
                (metric, *reading_buildings, chart_start.isoformat()),
            ).fetchall()
            history_by_metric[metric] = {row["reading_date"]: row["total"] for row in rows}
        else:
            history_by_metric[metric] = {}
    chart_by_date = history_by_metric["energy"]
    weekly = []
    for offset in range(7):
        day = chart_start + timedelta(days=offset)
        weekly.append({"date": day.isoformat(), "label": day.strftime("%a"), "value": round(chart_by_date.get(day.isoformat(), 0))})
    weekly_total = sum(item["value"] for item in weekly)
    weekly_water = []
    for offset in range(7):
        day = chart_start + timedelta(days=offset)
        weekly_water.append({"date": day.isoformat(), "label": day.strftime("%a"), "value": round(history_by_metric["water"].get(day.isoformat(), 0))})
    daily_changes = {}
    for metric in ("energy", "water"):
        previous_days = [
            history_by_metric[metric].get((today - timedelta(days=offset)).isoformat())
            for offset in range(1, 7)
        ]
        previous_values = [value for value in previous_days if value is not None]
        average_previous = sum(previous_values) / len(previous_values) if previous_values else 0
        daily_changes[metric] = round((current_values[metric] - average_previous) / average_previous * 100, 1) if average_previous else 0

    actions = get_actions(db)
    impact = calculate_impact(db, actions)
    insights = analyze_insights(db, waste_buildings if selected == "all" else [selected], selected)
    return {
        "building": selected,
        "buildingName": "All buildings" if selected == "all" else BUILDINGS[selected]["name"],
        "metrics": {
            "score": overall,
            "energy": round(current_values["energy"]),
            "water": round(current_values["water"]),
            "wasteSorted": waste_percent,
            "energyScore": energy_score,
            "waterScore": water_score,
            "wasteScore": waste_score,
            "energyChange": daily_changes["energy"],
            "waterChange": daily_changes["water"],
        },
        "weeklyEnergy": weekly,
        "weeklyEnergyTotal": weekly_total,
        "weeklyWater": weekly_water,
        "weeklyWaterTotal": sum(item["value"] for item in weekly_water),
        "wasteDetail": {
            "totalItems": audit_total,
            "correctlySorted": audit_correct,
            "contaminated": audit_total - audit_correct,
            "auditCount": len(audits),
            "latestAuditAt": latest_audit_at,
        },
        "insights": insights,
        "actions": actions,
        "impact": impact,
        "sourceCounts": {
            "energyReadings": db.execute("SELECT COUNT(*) FROM readings WHERE metric='energy'").fetchone()[0],
            "waterReadings": db.execute("SELECT COUNT(*) FROM readings WHERE metric='water'").fetchone()[0],
            "wasteAudits": db.execute("SELECT COUNT(*) FROM waste_audits").fetchone()[0],
            "reports": db.execute("SELECT COUNT(*) FROM reports").fetchone()[0],
        },
    }


class AppHandler(BaseHTTPRequestHandler):
    server_version = "GreenCampusAI/1.0"

    def log_message(self, fmt: str, *args) -> None:
        print(f"[{self.log_date_time_string()}] {fmt % args}")

    def send_json(self, payload: dict, status: int = 200, headers: dict[str, str] | None = None) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for name, value in (headers or {}).items():
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)

    def read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length < 0 or length > 1_000_000:
                raise ValueError("Request body is too large")
            body = self.rfile.read(length)
            data = json.loads(body.decode("utf-8"))
            if not isinstance(data, dict):
                raise ValueError("Expected a JSON object")
            return data
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise ValueError("Invalid JSON request") from None

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        if parsed.path == "/api/session":
            user = self.current_user()
            self.send_json({"user": user})
            return
        if parsed.path == "/api/health":
            self.send_json({"status": "ok", "app": "Green Campus AI"})
            return
        if parsed.path == "/api/dashboard":
            selected = parse_qs(parsed.query).get("building", ["all"])[0]
            try:
                with database() as db:
                    self.send_json(dashboard_payload(db, selected))
            except ValueError as exc:
                self.send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
            return
        if parsed.path.startswith("/api/"):
            self.send_json({"error": "API route not found"}, HTTPStatus.NOT_FOUND)
            return
        self.serve_file(parsed.path)

    def serve_file(self, raw_path: str) -> None:
        path = unquote(raw_path.split("?", 1)[0])
        if path in ("", "/"):
            path = "/index.html"
        candidate = (FRONTEND_DIR / path.lstrip("/")).resolve()
        try:
            candidate.relative_to(FRONTEND_DIR.resolve())
        except ValueError:
            self.send_error(HTTPStatus.FORBIDDEN)
            return
        if not candidate.is_file():
            self.send_error(HTTPStatus.NOT_FOUND)
            return
        body = candidate.read_bytes()
        content_type = mimetypes.guess_type(candidate.name)[0] or "application/octet-stream"
        if content_type.startswith("text/") or content_type in ("application/javascript", "application/json"):
            content_type += "; charset=utf-8"
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self) -> None:
        path = urlparse(self.path).path.rstrip("/")
        try:
            data = self.read_json()
            if path == "/api/auth/signup":
                self.signup(data)
            elif path == "/api/auth/login":
                self.login(data)
            elif path == "/api/auth/logout":
                self.logout()
            elif path == "/api/reports":
                self.create_report(data)
            elif path == "/api/readings":
                self.save_reading(data)
            elif path == "/api/waste-audits":
                self.save_waste_audit(data)
            elif path.startswith("/api/actions/") and path.endswith("/complete"):
                action_id = path.split("/")[-2]
                self.complete_action(action_id)
            else:
                self.send_json({"error": "API route not found"}, HTTPStatus.NOT_FOUND)
        except ValueError as exc:
            self.send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
        except sqlite3.Error as exc:
            print(f"Database error: {exc}")
            self.send_json({"error": "Could not save the change. Please try again."}, HTTPStatus.INTERNAL_SERVER_ERROR)

    @staticmethod
    def password_hash(password: str, salt: bytes) -> str:
        return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, 260_000).hex()

    @staticmethod
    def session_token_hash(token: str) -> str:
        return hashlib.sha256(token.encode("utf-8")).hexdigest()

    def create_session(self, db: sqlite3.Connection, user_id: int) -> str:
        token = secrets.token_urlsafe(32)
        now = datetime.utcnow()
        expires = now + timedelta(days=30)
        db.execute("DELETE FROM sessions WHERE expires_at <= ?", (now.isoformat(timespec="seconds"),))
        db.execute(
            "INSERT INTO sessions(token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
            (self.session_token_hash(token), user_id, expires.isoformat(timespec="seconds"), now.isoformat(timespec="seconds")),
        )
        return token

    def set_session_cookie(self, token: str | None, persistent: bool = True) -> dict[str, str]:
        if token is None:
            return {"Set-Cookie": "green_campus_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"}
        lifetime = "; Max-Age=2592000" if persistent else ""
        return {"Set-Cookie": f"green_campus_session={token}; Path=/; HttpOnly; SameSite=Lax{lifetime}"}

    def cookie_token(self) -> str | None:
        cookie = SimpleCookie()
        try:
            cookie.load(self.headers.get("Cookie", ""))
        except Exception:
            return None
        morsel = cookie.get("green_campus_session")
        return morsel.value if morsel else None

    def current_user(self) -> dict | None:
        token = self.cookie_token()
        if not token:
            return None
        now = datetime.utcnow().isoformat(timespec="seconds")
        with database() as db:
            row = db.execute(
                """SELECT users.id, users.name, users.email FROM sessions
                   JOIN users ON users.id=sessions.user_id
                   WHERE sessions.token_hash=? AND sessions.expires_at>?""",
                (self.session_token_hash(token), now),
            ).fetchone()
        return {"id": row["id"], "name": row["name"], "email": row["email"]} if row else None

    def signup(self, data: dict) -> None:
        name = " ".join(str(data.get("name", "")).split())
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))
        confirmation = str(data.get("confirmPassword", ""))
        if not 2 <= len(name) <= 80:
            raise ValueError("Enter your name (2 to 80 characters).")
        if len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise ValueError("Enter a valid email address.")
        if len(password) < 10 or len(password) > 128:
            raise ValueError("Use a password between 10 and 128 characters.")
        if password != confirmation:
            raise ValueError("Passwords do not match.")
        salt = secrets.token_bytes(16)
        with database() as db:
            try:
                cursor = db.execute(
                    "INSERT INTO users(name, email, password_salt, password_hash, created_at) VALUES (?, ?, ?, ?, ?)",
                    (name, email, salt.hex(), self.password_hash(password, salt), datetime.utcnow().isoformat(timespec="seconds")),
                )
            except sqlite3.IntegrityError:
                self.send_json({"error": "An account with this email already exists. Sign in instead."}, HTTPStatus.CONFLICT)
                return
            token = self.create_session(db, cursor.lastrowid)
        self.send_json({"ok": True, "user": {"name": name, "email": email}}, headers=self.set_session_cookie(token))

    def login(self, data: dict) -> None:
        email = str(data.get("email", "")).strip().lower()
        password = str(data.get("password", ""))
        with database() as db:
            row = db.execute("SELECT * FROM users WHERE email=? COLLATE NOCASE", (email,)).fetchone()
            valid = False
            if row and password:
                expected = self.password_hash(password, bytes.fromhex(row["password_salt"]))
                valid = hmac.compare_digest(expected, row["password_hash"])
            if not valid:
                self.send_json({"error": "Email or password is incorrect."}, HTTPStatus.UNAUTHORIZED)
                return
            token = self.create_session(db, row["id"])
            user = {"name": row["name"], "email": row["email"]}
        self.send_json({"ok": True, "user": user}, headers=self.set_session_cookie(token, bool(data.get("remember"))))

    def logout(self) -> None:
        token = self.cookie_token()
        if token:
            with database() as db:
                db.execute("DELETE FROM sessions WHERE token_hash=?", (self.session_token_hash(token),))
        self.send_json({"ok": True}, headers=self.set_session_cookie(None))

    def create_report(self, data: dict) -> None:
        issue_type = str(data.get("type", "")).title()
        building_id = str(data.get("building", ""))
        description = str(data.get("description", "")).strip()
        if issue_type not in ("Energy", "Water", "Waste"):
            raise ValueError("Choose Energy, Water, or Waste for the issue type")
        if building_id not in BUILDINGS:
            raise ValueError("Choose a valid campus building")
        if not 5 <= len(description) <= 500:
            raise ValueError("Description must be between 5 and 500 characters")
        with database() as db:
            cursor = db.execute(
                "INSERT INTO reports(issue_type, building_id, description, created_at) VALUES (?, ?, ?, ?)",
                (issue_type, building_id, description, datetime.now().isoformat(timespec="seconds")),
            )
            report_id = cursor.lastrowid
        self.send_json({"ok": True, "id": report_id})

    def save_reading(self, data: dict) -> None:
        metric = str(data.get("metric", "")).lower()
        building_id = str(data.get("building", ""))
        try:
            value = float(data.get("value"))
        except (TypeError, ValueError):
            raise ValueError("Enter a numeric reading") from None
        if metric not in ("energy", "water"):
            raise ValueError("Choose Energy or Water for this reading")
        if building_id not in BUILDINGS or not BUILDINGS[building_id]["metered"]:
            raise ValueError("Choose a building with an energy or water meter")
        if not 0 < value <= (100000 if metric == "energy" else 1000000):
            raise ValueError("Reading must be a positive value within the allowed range")
        now = datetime.now()
        with database() as db:
            db.execute(
                """INSERT INTO readings(building_id, metric, reading_date, value, recorded_at) VALUES (?, ?, ?, ?, ?)
                   ON CONFLICT(building_id, metric, reading_date) DO UPDATE SET value=excluded.value, recorded_at=excluded.recorded_at""",
                (building_id, metric, date.today().isoformat(), value, now.isoformat(timespec="seconds")),
            )
        self.send_json({"ok": True, "message": "Daily reading saved"})

    def save_waste_audit(self, data: dict) -> None:
        building_id = str(data.get("building", ""))
        try:
            total = int(data.get("totalItems"))
            correct = int(data.get("correctlySorted"))
        except (TypeError, ValueError):
            raise ValueError("Enter whole numbers for the audit counts") from None
        note = str(data.get("note", "")).strip()[:300]
        if building_id not in BUILDINGS:
            raise ValueError("Choose a valid campus building")
        if not 1 <= total <= 10000:
            raise ValueError("Total items must be between 1 and 10,000")
        if not 0 <= correct <= total:
            raise ValueError("Correctly sorted items must be between 0 and the total")
        with database() as db:
            cursor = db.execute(
                "INSERT INTO waste_audits(building_id, total_items, correctly_sorted, note, audited_at) VALUES (?, ?, ?, ?, ?)",
                (building_id, total, correct, note, datetime.now().isoformat(timespec="seconds")),
            )
            audit_id = cursor.lastrowid
        self.send_json({"ok": True, "id": audit_id, "message": "Waste audit saved"})

    def complete_action(self, action_id: str) -> None:
        not_found = False
        with database() as db:
            row = db.execute("SELECT completed_at FROM actions WHERE id=?", (action_id,)).fetchone()
            if not row:
                not_found = True
            elif not row["completed_at"]:
                db.execute("UPDATE actions SET completed_at=? WHERE id=?", (datetime.now().isoformat(timespec="seconds"), action_id))
        if not_found:
            self.send_json({"error": "Action not found"}, HTTPStatus.NOT_FOUND)
            return
        self.send_json({"ok": True})


def main() -> None:
    initialize_db()
    server = ThreadingHTTPServer((HOST, PORT), AppHandler)
    print(f"Green Campus AI running at http://{HOST}:{PORT}")
    print(f"SQLite database: {DB_PATH}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Green Campus AI.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()

