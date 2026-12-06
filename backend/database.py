import sqlite3
import os
import uuid
import hashlib
import secrets
import math
from datetime import datetime, timedelta, timezone
from typing import Optional, List, Dict, Any

IST = timezone(timedelta(hours=5, minutes=30))

def get_now_ist_str() -> str:
    """Returns current Indian Standard Time in 12-hour AM/PM format."""
    return datetime.now(IST).strftime("%d %b %Y, %I:%M:%S %p IST")

def get_now_ist_time() -> str:
    """Returns current Indian Standard Time time only in 12-hour AM/PM format."""
    return datetime.now(IST).strftime("%I:%M:%S %p IST")

def format_to_ist(dt_str: Optional[str]) -> str:
    """Converts any timestamp string (UTC/ISO) to 12-hour IST with AM/PM."""
    if not dt_str:
        return get_now_ist_str()
    try:
        clean = str(dt_str).replace("Z", "+00:00")
        if " " in clean and "T" not in clean:
            dt = datetime.fromisoformat(clean.replace(" ", "T"))
        else:
            dt = datetime.fromisoformat(clean)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        ist_dt = dt.astimezone(IST)
        return ist_dt.strftime("%d %b %Y, %I:%M:%S %p IST")
    except Exception:
        return str(dt_str)

DB_PATH = os.path.join(os.path.dirname(__file__), "awen.db")

def get_db_connection():
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn

# ----------------- Password Hashing (PBKDF2-HMAC-SHA256) -----------------

def hash_password(password: str) -> str:
    """Hash password using PBKDF2-HMAC-SHA256 with 100,000 iterations and a 16-byte random salt."""
    salt = secrets.token_hex(16)
    key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
    return f"{salt}:{key.hex()}"

def verify_password(password: str, stored_hash: str) -> bool:
    """Verify password against stored salt:hash or legacy sha256."""
    if not stored_hash:
        return False
    if ":" in stored_hash:
        salt, key_hex = stored_hash.split(":", 1)
        new_key = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 100_000)
        return secrets.compare_digest(new_key.hex(), key_hex)
    # Legacy fallback for old plain sha256
    legacy_hash = hashlib.sha256(password.encode("utf-8")).hexdigest()
    return secrets.compare_digest(legacy_hash, stored_hash)

# ----------------- Database Initialization & Migration -----------------

def init_db():
    conn = get_db_connection()
    cursor = conn.cursor()

    # Users / Patients Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            patient_id TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            age INTEGER,
            gender TEXT,
            phone TEXT,
            timezone TEXT DEFAULT 'Asia/Kolkata',
            observation_mode INTEGER DEFAULT 1,
            observation_day INTEGER DEFAULT 1,
            baseline_confidence TEXT DEFAULT 'Learning',
            device_id TEXT,
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now'))
        )
    """)

    # Check for missing columns in existing users table (Migration helper)
    cursor.execute("PRAGMA table_info(users);")
    existing_cols = {row["name"] for row in cursor.fetchall()}
    if "patient_id" not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN patient_id TEXT;")
        # Backfill any existing user with a patient_id
        cursor.execute("SELECT id FROM users WHERE patient_id IS NULL")
        for u in cursor.fetchall():
            pat_id = f"PAT-{secrets.token_hex(3).upper()}"
            cursor.execute("UPDATE users SET patient_id = ? WHERE id = ?", (pat_id, u["id"]))
    if "age" not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN age INTEGER;")
    if "gender" not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN gender TEXT;")
    if "phone" not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN phone TEXT;")
    if "device_id" not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN device_id TEXT;")
    if "observation_start" not in existing_cols:
        cursor.execute("ALTER TABLE users ADD COLUMN observation_start TEXT;")
        cursor.execute("UPDATE users SET observation_start = created_at WHERE observation_start IS NULL")

    # User Sessions Table (Persistent SQLite token sessions)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_sessions (
            token TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            created_at TEXT DEFAULT (datetime('now')),
            expires_at TEXT NOT NULL,
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)

    # Devices Association Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS devices (
            id TEXT PRIMARY KEY,
            device_id TEXT UNIQUE NOT NULL,
            user_id TEXT NOT NULL,
            api_key TEXT UNIQUE NOT NULL,
            device_name TEXT DEFAULT 'AWEN Sensor Unit',
            last_seen TEXT,
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)

    # Real Sensor Readings Table (Supports complete ESP32 hardware telemetry model)
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS sensor_readings (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            device_id TEXT NOT NULL,
            heart_rate REAL,
            spo2 REAL,
            temperature REAL,
            accel_x REAL,
            accel_y REAL,
            accel_z REAL,
            gyro_x REAL,
            gyro_y REAL,
            gyro_z REAL,
            accel_magnitude REAL,
            alarm TEXT,
            status TEXT,
            activity_state TEXT DEFAULT 'Resting',
            data_source TEXT DEFAULT 'esp32',
            timestamp_ms INTEGER,
            created_at TEXT DEFAULT (datetime('now')),
            created_at_ist TEXT,
            hardware_connected_at TEXT,
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_readings_user_time ON sensor_readings(user_id, created_at);")

    # Column migrations for existing tables
    cursor.execute("PRAGMA table_info(sensor_readings);")
    sr_cols = {row["name"] for row in cursor.fetchall()}
    if "created_at_ist" not in sr_cols:
        cursor.execute("ALTER TABLE sensor_readings ADD COLUMN created_at_ist TEXT;")
    if "hardware_connected_at" not in sr_cols:
        cursor.execute("ALTER TABLE sensor_readings ADD COLUMN hardware_connected_at TEXT;")

    # Migrate any old data from physiological_readings to sensor_readings if needed
    cursor.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='physiological_readings';")
    if cursor.fetchone():
        cursor.execute("""
            INSERT OR IGNORE INTO sensor_readings (id, user_id, device_id, heart_rate, spo2, temperature, activity_state, data_source, created_at)
            SELECT id, user_id, 'AWEN_ESP32_01', heart_rate, spo2, temperature, activity_state, data_source, created_at
            FROM physiological_readings
        """)

    # User Baselines Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_baselines (
            id TEXT PRIMARY KEY,
            user_id TEXT UNIQUE NOT NULL,
            resting_hr REAL DEFAULT 64.0,
            resting_spo2 REAL DEFAULT 98.6,
            resting_temp REAL DEFAULT 36.6,
            hr_variance REAL DEFAULT 4.8,
            confidence TEXT DEFAULT 'Learning',
            samples INTEGER DEFAULT 0,
            updated_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)
    cursor.execute("PRAGMA table_info(user_baselines);")
    bsl_cols = {row["name"] for row in cursor.fetchall()}
    if "samples" not in bsl_cols:
        cursor.execute("ALTER TABLE user_baselines ADD COLUMN samples INTEGER DEFAULT 0;")

    # User Checkins Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_checkins (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            mood TEXT,
            activity_context TEXT,
            notes TEXT,
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)

    # Observations & Alerts Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS observations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            reading_id TEXT,
            severity TEXT DEFAULT 'info',
            message TEXT NOT NULL,
            type TEXT DEFAULT 'physiological',
            status TEXT DEFAULT 'active',
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)

    # Conversations & Persistent Chat Sessions + Cross-Session Memory Tables
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS conversation_sessions (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT 'New Conversation',
            topic TEXT DEFAULT 'general',
            created_at TEXT DEFAULT (datetime('now')),
            updated_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS awen_conversations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            session_id TEXT,
            user_message TEXT,
            awen_response TEXT,
            topic TEXT DEFAULT 'general',
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
            FOREIGN KEY (session_id) REFERENCES conversation_sessions (id) ON DELETE CASCADE
        )
    """)
    cursor.execute("PRAGMA table_info(awen_conversations);")
    conv_cols = {row["name"] for row in cursor.fetchall()}
    if "session_id" not in conv_cols:
        cursor.execute("ALTER TABLE awen_conversations ADD COLUMN session_id TEXT;")

    cursor.execute("""
        CREATE TABLE IF NOT EXISTS user_memory_notes (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            fact TEXT NOT NULL,
            source_session_id TEXT,
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)

    # Care & Routine Schedules Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS care_schedules (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL,
            dose_note TEXT DEFAULT '',
            schedule_time TEXT NOT NULL,
            repeat_daily INTEGER DEFAULT 1,
            alert_mode TEXT DEFAULT 'both',
            motion_smart_snooze INTEGER DEFAULT 1,
            priority TEXT DEFAULT 'standard',
            enabled INTEGER DEFAULT 1,
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)
    cursor.execute("PRAGMA table_info(care_schedules);")
    care_cols = {row["name"] for row in cursor.fetchall()}
    if "priority" not in care_cols:
        cursor.execute("ALTER TABLE care_schedules ADD COLUMN priority TEXT DEFAULT 'standard';")

    # Care Reminder Action Logs Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS care_logs (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            schedule_id TEXT,
            title TEXT NOT NULL,
            status TEXT NOT NULL,
            scheduled_for TEXT DEFAULT '',
            note TEXT DEFAULT '',
            hr_at_action REAL,
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
            FOREIGN KEY (schedule_id) REFERENCES care_schedules (id) ON DELETE SET NULL
        )
    """)

    # Opt-In Family / Caregiver Escalation Settings Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS family_escalation_settings (
            user_id TEXT PRIMARY KEY,
            enabled INTEGER DEFAULT 0,
            caregiver_name TEXT DEFAULT '',
            telegram_bot_token TEXT DEFAULT '',
            telegram_chat_id TEXT DEFAULT '',
            share_code TEXT UNIQUE,
            updated_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
        )
    """)

    # Family Escalation Dispatch History Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS care_escalations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            schedule_id TEXT,
            title TEXT NOT NULL,
            reason TEXT NOT NULL,
            telemetry_snapshot TEXT DEFAULT '',
            delivery_status TEXT DEFAULT 'logged',
            telegram_ok INTEGER DEFAULT 0,
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
            FOREIGN KEY (schedule_id) REFERENCES care_schedules (id) ON DELETE SET NULL
        )
    """)

    conn.commit()
    conn.close()

# Auto-initialize DB on import
init_db()

# ----------------- User Authentication & Management -----------------

def create_user(
    name: str,
    email: str,
    password: str,
    age: int = None,
    gender: str = None,
    phone: str = None,
    device_id: str = None
) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    user_id = f"usr_{uuid.uuid4().hex[:10]}"
    patient_id = f"PAT-{secrets.token_hex(3).upper()}"
    pw_hash = hash_password(password)
    now_iso = datetime.utcnow().isoformat()
    assigned_device_id = device_id.strip() if device_id else f"AWEN_ESP32_{secrets.token_hex(2).upper()}"

    try:
        cursor.execute("""
            INSERT INTO users (
                id, patient_id, name, email, password_hash, age, gender, phone,
                timezone, observation_mode, observation_start, observation_day, baseline_confidence,
                device_id, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Asia/Kolkata', 1, ?, 1, 'Learning', ?, ?, ?)
        """, (
            user_id, patient_id, name.strip(), email.lower().strip(), pw_hash,
            age, gender, phone, now_iso, assigned_device_id, now_iso, now_iso
        ))

        # Create baseline record
        baseline_id = f"bsl_{uuid.uuid4().hex[:10]}"
        cursor.execute("""
            INSERT INTO user_baselines (id, user_id, resting_hr, resting_spo2, resting_temp, hr_variance, confidence, samples, updated_at)
            VALUES (?, ?, 64.0, 98.6, 36.6, 4.8, 'Learning', 0, ?)
        """, (baseline_id, user_id, now_iso))

        # Register default device
        dev_uuid = f"dev_{uuid.uuid4().hex[:10]}"
        api_key = f"awen_key_{secrets.token_urlsafe(24)}"
        cursor.execute("""
            INSERT INTO devices (id, device_id, user_id, api_key, device_name, created_at)
            VALUES (?, ?, ?, ?, 'Primary ESP32 Unit', ?)
            ON CONFLICT(device_id) DO UPDATE SET
                user_id = excluded.user_id,
                api_key = excluded.api_key
        """, (dev_uuid, assigned_device_id, user_id, api_key, now_iso))

        conn.commit()
        return get_user_by_id(user_id)
    except sqlite3.IntegrityError:
        conn.rollback()
        return None
    finally:
        conn.close()

def format_user_record(user: dict) -> dict:
    if not user:
        return None
    user.pop("password_hash", None)
    user["observation_mode"] = bool(user.get("observation_mode"))
    
    # Calculate observation duration and dynamic observation day from observation_start
    obs_start = user.get("observation_start") or user.get("created_at")
    user["observation_start"] = obs_start
    if obs_start:
        try:
            clean_str = obs_start.replace("Z", "").split("+")[0]
            start_dt = datetime.fromisoformat(clean_str)
            now_dt = datetime.utcnow()
            diff = now_dt - start_dt
            total_seconds = max(0, int(diff.total_seconds()))
            days = total_seconds // 86400
            hours = (total_seconds % 86400) // 3600
            minutes = (total_seconds % 3600) // 60
            
            if days > 0:
                user["observation_duration"] = f"{days} day{'s' if days != 1 else ''}, {hours} hour{'s' if hours != 1 else ''}"
            elif hours > 0:
                user["observation_duration"] = f"{hours} hour{'s' if hours != 1 else ''}, {minutes} min"
            else:
                user["observation_duration"] = f"{max(1, minutes)} min"

            if user["observation_mode"]:
                user["observation_day"] = min(7, max(1, days + 1))
            else:
                user["observation_day"] = 7
        except Exception:
            user["observation_duration"] = "0 min"
    else:
        user["observation_duration"] = "0 min"

    return user

def verify_user(email: str, password: str) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE email = ?", (email.lower().strip(),))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return None

    user = dict(row)
    if verify_password(password, user.get("password_hash")):
        return format_user_record(user)
    return None

def get_user_by_id(user_id: str) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return None
    return format_user_record(dict(row))

def get_user_by_email(email: str) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM users WHERE email = ?", (email.lower().strip(),))
    row = cursor.fetchone()
    conn.close()
    return format_user_record(dict(row)) if row else None

def update_user_profile(
    user_id: str,
    name: str = None,
    age: int = None,
    gender: str = None,
    phone: str = None,
    device_id: str = None,
    timezone: str = None
) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()

    updates = []
    params = []

    if name is not None:
        updates.append("name = ?")
        params.append(name.strip())
    if age is not None:
        updates.append("age = ?")
        params.append(age)
    if gender is not None:
        updates.append("gender = ?")
        params.append(gender.strip())
    if phone is not None:
        updates.append("phone = ?")
        params.append(phone.strip())
    if device_id is not None:
        updates.append("device_id = ?")
        params.append(device_id.strip())
    if timezone is not None:
        updates.append("timezone = ?")
        params.append(timezone.strip())

    if not updates:
        conn.close()
        return get_user_by_id(user_id)

    updates.append("updated_at = datetime('now')")
    params.append(user_id)

    query = f"UPDATE users SET {', '.join(updates)} WHERE id = ?"
    cursor.execute(query, tuple(params))

    # If device_id was updated, ensure device table mapping is also kept in sync
    if device_id:
        cursor.execute("SELECT id FROM devices WHERE device_id = ? AND user_id = ?", (device_id.strip(), user_id))
        if not cursor.fetchone():
            dev_uuid = f"dev_{uuid.uuid4().hex[:10]}"
            api_key = f"awen_key_{secrets.token_urlsafe(24)}"
            cursor.execute("""
                INSERT INTO devices (id, device_id, user_id, api_key, device_name, created_at)
                VALUES (?, ?, ?, ?, 'Linked ESP32 Device', datetime('now'))
            """, (dev_uuid, device_id.strip(), user_id, api_key))

    conn.commit()
    conn.close()
    return get_user_by_id(user_id)

# ----------------- Session Token Management (SQLite-Backed) -----------------

def create_session(user_id: str, duration_days: int = 7) -> str:
    conn = get_db_connection()
    cursor = conn.cursor()
    token = f"awen_sess_{secrets.token_urlsafe(32)}"
    now = datetime.utcnow()
    expires_at = (now + timedelta(days=duration_days)).isoformat()

    cursor.execute("""
        INSERT INTO user_sessions (token, user_id, created_at, expires_at)
        VALUES (?, ?, ?, ?)
    """, (token, user_id, now.isoformat(), expires_at))

    conn.commit()
    conn.close()
    return token

def verify_session(token: str) -> dict:
    if not token:
        return None
    conn = get_db_connection()
    cursor = conn.cursor()
    now_iso = datetime.utcnow().isoformat()

    cursor.execute("""
        SELECT u.* FROM user_sessions s
        JOIN users u ON s.user_id = u.id
        WHERE s.token = ? AND s.expires_at > ?
    """, (token, now_iso))
    row = cursor.fetchone()
    conn.close()

    if not row:
        return None
    return format_user_record(dict(row))

def delete_session(token: str):
    if not token:
        return
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM user_sessions WHERE token = ?", (token,))
    conn.commit()
    conn.close()

# ----------------- Device Management -----------------

def get_user_devices(user_id: str) -> list:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM devices WHERE user_id = ? ORDER BY created_at DESC", (user_id,))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

def get_device_by_id(device_id: str) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM devices WHERE device_id = ?", (device_id,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def get_device_by_api_key(api_key: str) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM devices WHERE api_key = ?", (api_key,))
    row = cursor.fetchone()
    conn.close()
    return dict(row) if row else None

def register_device(user_id: str, device_id: str, device_name: str = 'AWEN ESP32 Unit') -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    dev_uuid = f"dev_{uuid.uuid4().hex[:10]}"
    api_key = f"awen_key_{secrets.token_urlsafe(24)}"
    now_iso = datetime.utcnow().isoformat()

    cursor.execute("""
        INSERT INTO devices (id, device_id, user_id, api_key, device_name, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(device_id) DO UPDATE SET
            user_id = excluded.user_id,
            device_name = excluded.device_name
    """, (dev_uuid, device_id.strip(), user_id, api_key, device_name, now_iso))

    conn.commit()
    conn.close()
    return get_device_by_id(device_id.strip())

# ----------------- Sensor Readings Management -----------------

def insert_sensor_reading(
    user_id: str,
    device_id: str,
    heart_rate: float = None,
    spo2: float = None,
    temperature: float = None,
    accel_x: float = None,
    accel_y: float = None,
    accel_z: float = None,
    gyro_x: float = None,
    gyro_y: float = None,
    gyro_z: float = None,
    accel_magnitude: float = None,
    alarm: str = None,
    status: str = None,
    activity_state: str = "Resting",
    data_source: str = "esp32",
    timestamp_ms: int = None,
    created_at_ist: str = None,
    hardware_connected_at: str = None
) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    reading_id = f"rdg_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()
    if not created_at_ist:
        created_at_ist = get_now_ist_str()
    if not hardware_connected_at:
        hardware_connected_at = created_at_ist

    # Calculate accel magnitude if not provided but components are present
    if accel_magnitude is None and accel_x is not None and accel_y is not None and accel_z is not None:
        accel_magnitude = round(math.sqrt(accel_x**2 + accel_y**2 + accel_z**2), 3)

    # Derive activity if not set and magnitude is known
    if (activity_state is None or activity_state == "Resting") and accel_magnitude is not None:
        if accel_magnitude > 1.8:
            activity_state = "Running"
        elif accel_magnitude > 1.4:
            activity_state = "Climbing Stairs"
        elif accel_magnitude > 1.15 or accel_magnitude < 0.80:
            activity_state = "Walking"
        else:
            activity_state = "Resting"

    cursor.execute("""
        INSERT INTO sensor_readings (
            id, user_id, device_id, heart_rate, spo2, temperature,
            accel_x, accel_y, accel_z, gyro_x, gyro_y, gyro_z,
            accel_magnitude, alarm, status, activity_state,
            data_source, timestamp_ms, created_at, created_at_ist, hardware_connected_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        reading_id, user_id, device_id, heart_rate, spo2, temperature,
        accel_x, accel_y, accel_z, gyro_x, gyro_y, gyro_z,
        accel_magnitude, alarm, status, activity_state,
        data_source, timestamp_ms, now_iso, created_at_ist, hardware_connected_at
    ))

    # Update device last_seen
    cursor.execute("""
        UPDATE devices SET last_seen = ? WHERE device_id = ?
    """, (now_iso, device_id))

    def _has_recent_obs(obs_type: str, cooldown_minutes: int = 3) -> bool:
        cursor.execute(
            """
            SELECT 1 FROM observations
            WHERE user_id = ? AND type = ? AND created_at >= datetime('now', ?)
            LIMIT 1
            """,
            (user_id, obs_type, f"-{cooldown_minutes} minutes")
        )
        return cursor.fetchone() is not None

    is_still = (accel_magnitude is None) or (0.80 <= float(accel_magnitude) <= 1.20)

    # Log resting HR observation with 3-min cooldown (only when stationary)
    if heart_rate is not None and activity_state == "Resting" and is_still:
        cursor.execute("SELECT resting_hr, hr_variance FROM user_baselines WHERE user_id = ?", (user_id,))
        bsl = cursor.fetchone()
        if bsl and bsl["resting_hr"]:
            delta = heart_rate - bsl["resting_hr"]
            tolerance = max(12.0, (bsl["hr_variance"] or 4.8) * 2.5)
            if delta > tolerance and not _has_recent_obs("elevated_hr", 3):
                obs_id = f"obs_{uuid.uuid4().hex[:10]}"
                cursor.execute("""
                    INSERT INTO observations (id, user_id, reading_id, severity, message, type, status, created_at)
                    VALUES (?, ?, ?, 'watchful', ?, 'elevated_hr', 'active', ?)
                """, (
                    obs_id, user_id, reading_id,
                    f"Resting pulse ({heart_rate:.1f} BPM) is {delta:+.1f} BPM above your quiet corridor ({bsl['resting_hr']:.1f} BPM). Take a brief calm break.",
                    now_iso
                ))

    # Log low SpO2 observation with 3-min cooldown
    if spo2 is not None and spo2 < 92.0 and not _has_recent_obs("low_spo2", 3):
        obs_id = f"obs_{uuid.uuid4().hex[:10]}"
        cursor.execute("""
            INSERT INTO observations (id, user_id, reading_id, severity, message, type, status, created_at)
            VALUES (?, ?, ?, 'watchful', ?, 'low_spo2', 'active', ?)
        """, (
            obs_id, user_id, reading_id,
            f"SpO2 dip ({spo2:.1f}%) observed below normal resting level. Ensure steady finger contact on the sensor.",
            now_iso
        ))

    # Log skin temp elevation only above 38.0°C (with 3-min cooldown)
    if temperature is not None and 32.0 <= temperature <= 45.0 and temperature > 38.0 and not _has_recent_obs("elevated_temp", 3):
        obs_id = f"obs_{uuid.uuid4().hex[:10]}"
        cursor.execute("""
            INSERT INTO observations (id, user_id, reading_id, severity, message, type, status, created_at)
            VALUES (?, ?, ?, 'watchful', ?, 'elevated_temp', 'active', ?)
        """, (
            obs_id, user_id, reading_id,
            f"Skin temperature ({temperature:.1f}°C) is above normal resting warmth (36.6°C). Rest and stay hydrated.",
            now_iso
        ))

    conn.commit()
    conn.close()

    return {
        "id": reading_id,
        "user_id": user_id,
        "device_id": device_id,
        "heart_rate": heart_rate,
        "spo2": spo2,
        "temperature": temperature,
        "accel_x": accel_x,
        "accel_y": accel_y,
        "accel_z": accel_z,
        "gyro_x": gyro_x,
        "gyro_y": gyro_y,
        "gyro_z": gyro_z,
        "accel_magnitude": accel_magnitude,
        "alarm": alarm,
        "status": status,
        "activity_state": activity_state,
        "data_source": data_source,
        "timestamp_ms": timestamp_ms,
        "created_at": now_iso,
        "created_at_ist": created_at_ist,
        "hardware_connected_at": hardware_connected_at,
        "time_ist": get_now_ist_time()
    }

def get_latest_reading(user_id: str) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM sensor_readings
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 1
    """, (user_id,))
    row = cursor.fetchone()
    conn.close()
    if not row:
        return None
    d = dict(row)
    d["bpm"] = d.get("heart_rate")
    d["created_at_ist"] = d.get("created_at_ist") or format_to_ist(d.get("created_at"))
    d["time_ist"] = format_to_ist(d.get("created_at"))
    return d

def get_historical_readings(
    user_id: str,
    limit: int = 50,
    offset: int = 0,
    from_time: str = None,
    to_time: str = None
) -> list:
    conn = get_db_connection()
    cursor = conn.cursor()

    query = "SELECT * FROM sensor_readings WHERE user_id = ?"
    params = [user_id]

    if from_time:
        query += " AND created_at >= ?"
        params.append(from_time)
    if to_time:
        query += " AND created_at <= ?"
        params.append(to_time)

    query += " ORDER BY created_at DESC LIMIT ? OFFSET ?"
    params.extend([limit, offset])

    cursor.execute(query, tuple(params))
    rows = cursor.fetchall()
    conn.close()
    result = []
    for r in rows:
        d = dict(r)
        d["bpm"] = d.get("heart_rate")
        d["created_at_ist"] = d.get("created_at_ist") or format_to_ist(d.get("created_at"))
        d["time_ist"] = format_to_ist(d.get("created_at"))
        result.append(d)
    return result

def get_weekly_history(user_id: str, days: int = 7) -> list:
    conn = get_db_connection()
    cursor = conn.cursor()
    lookback = max(1, min(90, int(days)))
    cursor.execute("""
        SELECT date(created_at) as day_date,
               AVG(heart_rate) as avg_hr,
               AVG(spo2) as avg_spo2,
               AVG(temperature) as avg_temp,
               COUNT(*) as sample_count
        FROM sensor_readings
        WHERE user_id = ? AND created_at >= datetime('now', ?) AND heart_rate IS NOT NULL
        GROUP BY date(created_at)
        ORDER BY day_date ASC
    """, (user_id, f"-{lookback} days"))
    rows = cursor.fetchall()
    conn.close()

    return [
        {
            "date": r["day_date"],
            "averageHeartRate": round(r["avg_hr"], 1) if r["avg_hr"] is not None else None,
            "averageSpo2": round(r["avg_spo2"], 1) if r["avg_spo2"] is not None else None,
            "averageTemp": round(r["avg_temp"], 1) if r["avg_temp"] is not None else None,
            "sampleCount": r["sample_count"]
        }
        for r in rows
    ]


def recalculate_user_baseline_if_ready(user_id: str, ml_engine, force: bool = False) -> Optional[dict]:
    """
    Learns personalized resting baseline from real SQLite readings using IQR filtering,
    throttled on background saves so live Z-score thresholds remain stable while streaming.
    """
    existing = get_user_baseline(user_id)
    rows = get_historical_readings(user_id, limit=500)
    if not force and existing and existing.get("updatedAt"):
        try:
            last_upd = datetime.fromisoformat(str(existing["updatedAt"]).replace("Z", "+00:00"))
            if last_upd.tzinfo is not None:
                last_upd = last_upd.replace(tzinfo=None)
            age_sec = (datetime.utcnow() - last_upd).total_seconds()
            prev_samples = int(existing.get("samples") or 0)
            if age_sec < 25.0 and abs(len(rows) - prev_samples) < 5:
                return existing
        except Exception:
            pass

    learned = ml_engine.compute_learned_baseline(rows)
    if not learned:
        return None
    updated = upsert_user_baseline(
        user_id=user_id,
        resting_hr=learned["resting_hr"],
        resting_spo2=learned["resting_spo2"],
        resting_temp=learned["resting_temp"],
        hr_variance=learned["hr_std_dev"],
        confidence=learned["confidence"],
        samples=learned["samples"]
    )
    ml_engine.fit_personal_model(user_id, rows)
    return updated

# ----------------- Baselines Management -----------------

def get_user_baseline(user_id: str) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM user_baselines WHERE user_id = ?", (user_id,))
    row = cursor.fetchone()
    conn.close()
    if row:
        return {
            "restingHr": row["resting_hr"],
            "restingSpo2": row["resting_spo2"],
            "restingTemp": row["resting_temp"],
            "hrStdDev": row["hr_variance"],
            "confidence": row["confidence"],
            "samples": row["samples"],
            "updatedAt": row["updated_at"]
        }
    return None

def upsert_user_baseline(
    user_id: str,
    resting_hr: float,
    resting_spo2: float = 98.6,
    resting_temp: float = 36.6,
    hr_variance: float = 4.8,
    confidence: str = "Learning",
    samples: int = 0
) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    baseline_id = f"bsl_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()

    cursor.execute("""
        INSERT INTO user_baselines (id, user_id, resting_hr, resting_spo2, resting_temp, hr_variance, confidence, samples, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id) DO UPDATE SET
            resting_hr = excluded.resting_hr,
            resting_spo2 = excluded.resting_spo2,
            resting_temp = excluded.resting_temp,
            hr_variance = excluded.hr_variance,
            confidence = excluded.confidence,
            samples = excluded.samples,
            updated_at = excluded.updated_at
    """, (baseline_id, user_id, resting_hr, resting_spo2, resting_temp, hr_variance, confidence, samples, now_iso))

    conn.commit()
    conn.close()
    return get_user_baseline(user_id)

def update_user_observation_mode(user_id: str, enabled: bool) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    confidence = 'Learning' if enabled else 'Stable baseline'
    now_iso = datetime.utcnow().isoformat()
    if enabled:
        cursor.execute("""
            UPDATE users 
            SET observation_mode = 1, observation_start = ?, observation_day = 1, baseline_confidence = ?, updated_at = ?
            WHERE id = ?
        """, (now_iso, confidence, now_iso, user_id))
    else:
        cursor.execute("""
            UPDATE users 
            SET observation_mode = 0, baseline_confidence = ?, updated_at = ?
            WHERE id = ?
        """, (confidence, now_iso, user_id))
    cursor.execute("""
        UPDATE user_baselines
        SET confidence = ?, updated_at = ?
        WHERE user_id = ?
    """, (confidence, now_iso, user_id))
    conn.commit()
    conn.close()
    return get_user_by_id(user_id)

# ----------------- Checkins Management -----------------

def insert_checkin(user_id: str, mood: str, activity_context: str = "", notes: str = "") -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    checkin_id = f"chk_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()

    cursor.execute("""
        INSERT INTO user_checkins (id, user_id, mood, activity_context, notes, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (checkin_id, user_id, mood, activity_context, notes, now_iso))

    conn.commit()
    conn.close()
    return {
        "id": checkin_id,
        "user_id": user_id,
        "mood": mood,
        "activity_context": activity_context,
        "notes": notes,
        "created_at": now_iso
    }

def get_checkins(user_id: str, limit: int = 15) -> list:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM user_checkins
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT ?
    """, (user_id, limit))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

# ----------------- Observations / Alerts Management -----------------

def insert_observation(
    user_id: str,
    message: str,
    severity: str = "info",
    obs_type: str = "physiological",
    reading_id: str = None
) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    obs_id = f"obs_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()

    cursor.execute("""
        INSERT INTO observations (id, user_id, reading_id, severity, message, type, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?)
    """, (obs_id, user_id, reading_id, severity, message, obs_type, now_iso))

    conn.commit()
    conn.close()
    return {
        "id": obs_id,
        "user_id": user_id,
        "reading_id": reading_id,
        "severity": severity,
        "message": message,
        "type": obs_type,
        "status": "active",
        "created_at": now_iso
    }

def get_observations(user_id: str, limit: int = 20, severity: Optional[str] = None) -> list:
    conn = get_db_connection()
    cursor = conn.cursor()
    if severity:
        cursor.execute("""
            SELECT * FROM observations
            WHERE user_id = ? AND severity = ?
            ORDER BY created_at DESC
            LIMIT ?
        """, (user_id, severity, limit))
    else:
        cursor.execute("""
            SELECT * FROM observations
            WHERE user_id = ?
            ORDER BY created_at DESC
            LIMIT ?
        """, (user_id, limit))
    rows = cursor.fetchall()
    conn.close()
    return [dict(r) for r in rows]

# ----------------- Conversations, Sessions & Cross-Session Memory -----------------

def _extract_memory_facts(user_message: str) -> List[str]:
    text = (user_message or "").strip()
    lower = text.lower()
    if len(text) < 6:
        return []

    facts: List[str] = []
    if any(k in lower for k in ("exam", "test", "deadline", "assignment", "presentation", "avishkar", "hackathon", "interview")):
        facts.append("Shared upcoming exam, deadline, or presentation pressure")
    if any(k in lower for k in ("coffee", "caffeine", "chai", "espresso", "energy drink")):
        facts.append("Mentioned drinking coffee, chai, or caffeine")
    if any(k in lower for k in ("poor sleep", "didn't sleep", "insomnia", "sleepless", "late night", "stayed up")):
        facts.append("Shared disrupted sleep or late night schedule")
    if any(k in lower for k in ("headache", "dehydrat", "water", "thirsty", "skipped meal", "empty stomach")):
        facts.append("Mentioned hydration, meal timing, or headache concern")
    if any(k in lower for k in ("medicine", "tablet", "vitamin", "dose", "paracetamol", "pill")):
        facts.append("Tracks personal medicine/supplement routine")
    if any(k in lower for k in ("remember", "always", "usually", "i feel ", "i am feeling", "stress", "anxious", "tired", "busy")):
        snippet = text.replace("\n", " ").strip()[:110]
        if len(text) > 110:
            snippet += "..."
        facts.append(f"Shared: \"{snippet}\"")
    return facts[:2]


def _migrate_orphan_conversations(conn: sqlite3.Connection, user_id: str) -> None:
    cursor = conn.cursor()
    cursor.execute("SELECT COUNT(*) as cnt FROM awen_conversations WHERE user_id = ? AND (session_id IS NULL OR session_id = '')", (user_id,))
    row = cursor.fetchone()
    if row and row["cnt"] > 0:
        legacy_sid = f"sess_legacy_{user_id[:8]}"
        cursor.execute("SELECT id FROM conversation_sessions WHERE id = ?", (legacy_sid,))
        if not cursor.fetchone():
            now_iso = datetime.utcnow().isoformat()
            cursor.execute("""
                INSERT INTO conversation_sessions (id, user_id, title, topic, created_at, updated_at)
                VALUES (?, ?, 'Previous Reflections', 'general', ?, ?)
            """, (legacy_sid, user_id, now_iso, now_iso))
        cursor.execute("""
            UPDATE awen_conversations
            SET session_id = ?
            WHERE user_id = ? AND (session_id IS NULL OR session_id = '')
        """, (legacy_sid, user_id))
        conn.commit()


def create_chat_session(user_id: str, title: str = "New Chat", topic: str = "general") -> Dict[str, Any]:
    conn = get_db_connection()
    cursor = conn.cursor()
    sess_id = f"sess_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()
    clean_title = (title or "New Chat").strip()[:60] or "New Chat"
    cursor.execute("""
        INSERT INTO conversation_sessions (id, user_id, title, topic, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (sess_id, user_id, clean_title, topic or "general", now_iso, now_iso))
    conn.commit()
    cursor.execute("SELECT * FROM conversation_sessions WHERE id = ?", (sess_id,))
    row = dict(cursor.fetchone())
    row["message_count"] = 0
    row["created_at_ist"] = format_to_ist(row.get("created_at"))
    row["updated_at_ist"] = format_to_ist(row.get("updated_at"))
    conn.close()
    return row


def get_chat_sessions(user_id: str, limit: int = 30) -> List[Dict[str, Any]]:
    conn = get_db_connection()
    _migrate_orphan_conversations(conn, user_id)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT s.*, COUNT(c.id) as message_count, MAX(c.created_at) as last_msg_at
        FROM conversation_sessions s
        LEFT JOIN awen_conversations c ON c.session_id = s.id
        WHERE s.user_id = ?
        GROUP BY s.id
        ORDER BY COALESCE(last_msg_at, s.updated_at, s.created_at) DESC
        LIMIT ?
    """, (user_id, max(1, min(limit, 100))))
    rows = []
    for r in cursor.fetchall():
        item = dict(r)
        item["created_at_ist"] = format_to_ist(item.get("created_at"))
        item["updated_at_ist"] = format_to_ist(item.get("last_msg_at") or item.get("updated_at"))
        rows.append(item)
    conn.close()
    return rows


def get_chat_session_messages(user_id: str, session_id: str, limit: int = 100) -> List[Dict[str, Any]]:
    conn = get_db_connection()
    _migrate_orphan_conversations(conn, user_id)
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM awen_conversations
        WHERE user_id = ? AND session_id = ?
        ORDER BY created_at ASC
        LIMIT ?
    """, (user_id, session_id, max(1, min(limit, 300))))
    rows = []
    for r in cursor.fetchall():
        item = dict(r)
        item["created_at_ist"] = format_to_ist(item.get("created_at"))
        rows.append(item)
    conn.close()
    return rows


def delete_chat_session(user_id: str, session_id: str) -> bool:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM awen_conversations WHERE session_id = ? AND user_id = ?", (session_id, user_id))
    cursor.execute("DELETE FROM conversation_sessions WHERE id = ? AND user_id = ?", (session_id, user_id))
    deleted = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return deleted


def get_user_memory_notes(user_id: str, limit: int = 8) -> List[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM user_memory_notes
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT ?
    """, (user_id, max(1, min(limit, 30))))
    rows = []
    for r in cursor.fetchall():
        item = dict(r)
        item["created_at_ist"] = format_to_ist(item.get("created_at"))
        rows.append(item)
    conn.close()
    return rows


def delete_user_memory_note(user_id: str, note_id: str) -> bool:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM user_memory_notes WHERE id = ? AND user_id = ?", (note_id, user_id))
    deleted = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return deleted


def insert_conversation(
    user_id: str,
    user_message: str,
    awen_response: str,
    topic: str = "general",
    session_id: Optional[str] = None,
) -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    conv_id = f"cnv_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()

    resolved_sid = session_id
    if resolved_sid:
        cursor.execute("SELECT id, title FROM conversation_sessions WHERE id = ? AND user_id = ?", (resolved_sid, user_id))
        sess_row = cursor.fetchone()
        if not sess_row:
            resolved_sid = None
    else:
        sess_row = None

    # Create a new session cleanly if missing
    snippet_title = " ".join((user_message or "Chat").strip().split())[:42]
    if len((user_message or "").strip()) > 42:
        snippet_title += "..."

    if not resolved_sid:
        resolved_sid = f"sess_{uuid.uuid4().hex[:10]}"
        cursor.execute("""
            INSERT INTO conversation_sessions (id, user_id, title, topic, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
        """, (resolved_sid, user_id, snippet_title or "New Chat", topic or "general", now_iso, now_iso))
    else:
        # Auto-rename generic "New Chat" session from its first real user message
        if sess_row and sess_row["title"] in ("New Chat", "New Conversation") and snippet_title:
            cursor.execute("UPDATE conversation_sessions SET title = ?, updated_at = ? WHERE id = ?", (snippet_title, now_iso, resolved_sid))
        else:
            cursor.execute("UPDATE conversation_sessions SET updated_at = ? WHERE id = ?", (now_iso, resolved_sid))

    cursor.execute("""
        INSERT INTO awen_conversations (id, user_id, session_id, user_message, awen_response, topic, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    """, (conv_id, user_id, resolved_sid, user_message, awen_response, topic, now_iso))

    # Extract & store non-clinical context memories across sessions
    for fact in _extract_memory_facts(user_message):
        cursor.execute("SELECT id FROM user_memory_notes WHERE user_id = ? AND fact = ?", (user_id, fact))
        if not cursor.fetchone():
            mem_id = f"mem_{uuid.uuid4().hex[:10]}"
            cursor.execute("""
                INSERT INTO user_memory_notes (id, user_id, fact, source_session_id, created_at)
                VALUES (?, ?, ?, ?, ?)
            """, (mem_id, user_id, fact, resolved_sid, now_iso))

    cursor.execute("SELECT title FROM conversation_sessions WHERE id = ?", (resolved_sid,))
    final_sess = cursor.fetchone()
    session_title = final_sess["title"] if final_sess else (snippet_title or "Chat")

    conn.commit()
    conn.close()
    return {
        "id": conv_id,
        "user_id": user_id,
        "session_id": resolved_sid,
        "session_title": session_title,
        "user_message": user_message,
        "awen_response": awen_response,
        "topic": topic,
        "created_at": now_iso,
        "created_at_ist": format_to_ist(now_iso),
    }

# ----------------- Patient Observation Summary -----------------

def get_patient_summary(user_id: str) -> dict:
    """
    Computes patient summary strictly from SQLite database records.
    Calculates observation period, reading counts, min/max/average metrics,
    and lists all abnormal events. Returns 'Insufficient data for this metric.'
    if no data has been collected.
    """
    conn = get_db_connection()
    cursor = conn.cursor()
    
    # 1. Fetch user record
    cursor.execute("SELECT * FROM users WHERE id = ?", (user_id,))
    user_row = cursor.fetchone()
    if not user_row:
        conn.close()
        return None
    user = format_user_record(dict(user_row))

    # 2. Fetch baseline record
    cursor.execute("SELECT * FROM user_baselines WHERE user_id = ?", (user_id,))
    bsl_row = cursor.fetchone()
    bsl = dict(bsl_row) if bsl_row else {}
    resting_baseline_hr = bsl.get("resting_hr", 64.0)

    # 3. Aggregates from sensor_readings
    cursor.execute("""
        SELECT 
            COUNT(*) as total_count,
            MIN(created_at) as first_reading,
            MAX(created_at) as last_reading,
            AVG(heart_rate) as avg_hr,
            MIN(heart_rate) as min_hr,
            MAX(heart_rate) as max_hr,
            AVG(spo2) as avg_spo2,
            MIN(spo2) as min_spo2,
            MAX(spo2) as max_spo2,
            AVG(temperature) as avg_temp,
            MIN(temperature) as min_temp,
            MAX(temperature) as max_temp
        FROM sensor_readings
        WHERE user_id = ?
    """, (user_id,))
    agg = cursor.fetchone()
    total_count = agg["total_count"] if agg else 0

    # 4. Fetch abnormal events from observations table
    cursor.execute("""
        SELECT id, reading_id, severity, message, type, created_at
        FROM observations
        WHERE user_id = ?
        ORDER BY created_at DESC
    """, (user_id,))
    obs_rows = cursor.fetchall()
    abnormal_events = [dict(r) for r in obs_rows]

    # Count abnormal readings exceeding thresholds
    cursor.execute("""
        SELECT id, created_at, heart_rate, spo2, temperature, activity_state, data_source
        FROM sensor_readings
        WHERE user_id = ? AND (
            (activity_state = 'Resting' AND heart_rate > (? + 9.6)) OR
            (spo2 IS NOT NULL AND spo2 < 92.0) OR
            (temperature IS NOT NULL AND temperature > 38.0)
        )
        ORDER BY created_at DESC
    """, (user_id, resting_baseline_hr))
    direct_abnormal = cursor.fetchall()
    
    # 5. Data sources count
    cursor.execute("""
        SELECT data_source, COUNT(*) as cnt
        FROM sensor_readings
        WHERE user_id = ?
        GROUP BY data_source
    """, (user_id,))
    source_counts = {r["data_source"]: r["cnt"] for r in cursor.fetchall()}

    conn.close()

    # Build observation period
    insufficient = "Insufficient data for this metric."
    if total_count > 0 and agg["first_reading"] and agg["last_reading"]:
        clean_first = agg["first_reading"].replace("Z", "").split("+")[0]
        clean_last = agg["last_reading"].replace("Z", "").split("+")[0]
        first_dt = datetime.fromisoformat(clean_first)
        last_dt = datetime.fromisoformat(clean_last)
        period_delta = last_dt - first_dt
        days_span = period_delta.days + (1 if period_delta.seconds > 0 or period_delta.days == 0 else 0)
        days_val = period_delta.days
        hrs_val = period_delta.seconds // 3600
        mins_val = (period_delta.seconds % 3600) // 60
        day_lbl = "day" if days_val == 1 else "days"
        hr_lbl = "hour" if hrs_val == 1 else "hours"
        min_lbl = "minute" if mins_val == 1 else "minutes"
        duration_str = f"{days_val} {day_lbl}, {hrs_val} {hr_lbl}" if days_val > 0 else f"{hrs_val} {hr_lbl}, {mins_val} {min_lbl}"
        obs_period = {
            "start": agg["first_reading"],
            "start_ist": format_to_ist(agg["first_reading"]),
            "end": agg["last_reading"],
            "end_ist": format_to_ist(agg["last_reading"]),
            "days_recorded": max(1, days_span),
            "duration": duration_str,
            "status": "Active Observation" if user.get("observation_mode") else "Completed Observation"
        }
    elif user.get("observation_start"):
        obs_period = {
            "start": user.get("observation_start"),
            "start_ist": format_to_ist(user.get("observation_start")),
            "end": datetime.utcnow().isoformat(),
            "end_ist": get_now_ist_str(),
            "days_recorded": 0,
            "duration": user.get("observation_duration", "0 min"),
            "status": "Awaiting Initial Readings"
        }
    else:
        obs_period = {
            "start": None,
            "end": None,
            "days_recorded": 0,
            "duration": insufficient,
            "status": "No observation recorded"
        }

    hr_metrics = {
        "average": round(agg["avg_hr"], 1) if agg and agg["avg_hr"] is not None else insufficient,
        "min": round(agg["min_hr"], 1) if agg and agg["min_hr"] is not None else insufficient,
        "max": round(agg["max_hr"], 1) if agg and agg["max_hr"] is not None else insufficient,
        "resting_baseline": resting_baseline_hr
    }

    spo2_metrics = {
        "average": round(agg["avg_spo2"], 1) if agg and agg["avg_spo2"] is not None else insufficient,
        "min": round(agg["min_spo2"], 1) if agg and agg["min_spo2"] is not None else insufficient,
        "max": round(agg["max_spo2"], 1) if agg and agg["max_spo2"] is not None else insufficient
    }

    temp_metrics = {
        "average": round(agg["avg_temp"], 1) if agg and agg["avg_temp"] is not None else insufficient,
        "min": round(agg["min_temp"], 1) if agg and agg["min_temp"] is not None else insufficient,
        "max": round(agg["max_temp"], 1) if agg and agg["max_temp"] is not None else insufficient
    }

    formatted_abnormal = []
    for ev in abnormal_events:
        e = dict(ev)
        e["created_at_ist"] = format_to_ist(e.get("created_at"))
        formatted_abnormal.append(e)

    return {
        "patient": {
            "id": user["id"],
            "patient_id": user.get("patient_id"),
            "name": user.get("name"),
            "email": user.get("email"),
            "age": user.get("age"),
            "gender": user.get("gender"),
            "device_id": user.get("device_id"),
            "observation_mode": user.get("observation_mode"),
            "observation_day": user.get("observation_day"),
            "observation_duration": user.get("observation_duration"),
            "baseline_confidence": user.get("baseline_confidence")
        },
        "observation_period": obs_period,
        "total_readings": total_count,
        "data_sources": source_counts,
        "heart_rate": hr_metrics,
        "spo2": spo2_metrics,
        "temperature": temp_metrics,
        "abnormal_events": formatted_abnormal,
        "abnormal_readings_count": len(direct_abnormal),
        "generated_at": datetime.utcnow().isoformat(),
        "generated_at_ist": get_now_ist_str()
    }


# ----------------- Care & Routine Schedules & Correlations -----------------

def _normalize_schedule_row(row: sqlite3.Row) -> Dict[str, Any]:
    item = dict(row)
    item["repeat_daily"] = bool(item.get("repeat_daily", 1))
    item["motion_smart_snooze"] = bool(item.get("motion_smart_snooze", 1))
    item["enabled"] = bool(item.get("enabled", 1))
    item["priority"] = item.get("priority") if item.get("priority") in ("standard", "high") else "standard"
    item["created_at_ist"] = format_to_ist(item.get("created_at"))
    return item


def get_care_schedules(user_id: str) -> List[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM care_schedules
        WHERE user_id = ?
        ORDER BY schedule_time ASC, created_at ASC
    """, (user_id,))
    rows = [_normalize_schedule_row(r) for r in cursor.fetchall()]
    conn.close()
    return rows


def create_care_schedule(
    user_id: str,
    title: str,
    schedule_time: str,
    dose_note: str = "",
    repeat_daily: bool = True,
    alert_mode: str = "both",
    motion_smart_snooze: bool = True,
    priority: str = "standard",
) -> Dict[str, Any]:
    conn = get_db_connection()
    cursor = conn.cursor()
    sched_id = f"care_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()
    safe_mode = alert_mode if alert_mode in ("both", "esp32", "voice") else "both"
    safe_priority = priority if priority in ("standard", "high") else "standard"
    cursor.execute("""
        INSERT INTO care_schedules (
            id, user_id, title, dose_note, schedule_time,
            repeat_daily, alert_mode, motion_smart_snooze, priority, enabled, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
    """, (
        sched_id,
        user_id,
        title.strip(),
        (dose_note or "").strip(),
        schedule_time.strip(),
        1 if repeat_daily else 0,
        safe_mode,
        1 if motion_smart_snooze else 0,
        safe_priority,
        now_iso,
    ))
    conn.commit()
    cursor.execute("SELECT * FROM care_schedules WHERE id = ?", (sched_id,))
    row = _normalize_schedule_row(cursor.fetchone())
    conn.close()
    return row


def update_care_schedule(user_id: str, schedule_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM care_schedules WHERE id = ? AND user_id = ?", (schedule_id, user_id))
    existing = cursor.fetchone()
    if not existing:
        conn.close()
        return None

    fields = []
    values = []
    for key in ("title", "dose_note", "schedule_time", "alert_mode", "priority"):
        if key in updates and updates[key] is not None:
            val = str(updates[key]).strip()
            if key == "alert_mode" and val not in ("both", "esp32", "voice"):
                val = "both"
            if key == "priority" and val not in ("standard", "high"):
                val = "standard"
            fields.append(f"{key} = ?")
            values.append(val)

    for bool_key in ("repeat_daily", "motion_smart_snooze", "enabled"):
        if bool_key in updates and updates[bool_key] is not None:
            fields.append(f"{bool_key} = ?")
            values.append(1 if updates[bool_key] else 0)

    if fields:
        values.extend([schedule_id, user_id])
        cursor.execute(f"UPDATE care_schedules SET {', '.join(fields)} WHERE id = ? AND user_id = ?", values)
        conn.commit()

    cursor.execute("SELECT * FROM care_schedules WHERE id = ?", (schedule_id,))
    row = _normalize_schedule_row(cursor.fetchone())
    conn.close()
    return row


def delete_care_schedule(user_id: str, schedule_id: str) -> bool:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("DELETE FROM care_schedules WHERE id = ? AND user_id = ?", (schedule_id, user_id))
    deleted = cursor.rowcount > 0
    conn.commit()
    conn.close()
    return deleted


def log_care_action(
    user_id: str,
    schedule_id: Optional[str],
    title: str,
    status: str,
    scheduled_for: str = "",
    note: str = "",
    hr_at_action: Optional[float] = None,
) -> Dict[str, Any]:
    conn = get_db_connection()
    cursor = conn.cursor()
    log_id = f"clog_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()
    safe_status = status if status in ("taken", "snoozed", "skipped", "breathing") else "taken"

    resolved_sched_id = None
    if schedule_id:
        cursor.execute("SELECT id FROM care_schedules WHERE id = ? AND user_id = ?", (schedule_id, user_id))
        if cursor.fetchone():
            resolved_sched_id = schedule_id

    cursor.execute("""
        INSERT INTO care_logs (
            id, user_id, schedule_id, title, status, scheduled_for, note, hr_at_action, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        log_id,
        user_id,
        resolved_sched_id,
        title.strip(),
        safe_status,
        (scheduled_for or "").strip(),
        (note or "").strip(),
        float(hr_at_action) if hr_at_action is not None else None,
        now_iso,
    ))
    conn.commit()
    cursor.execute("SELECT * FROM care_logs WHERE id = ?", (log_id,))
    row = dict(cursor.fetchone())
    row["created_at_ist"] = format_to_ist(row.get("created_at"))
    conn.close()
    return row


def get_care_logs(user_id: str, limit: int = 50) -> List[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM care_logs
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT ?
    """, (user_id, max(1, min(limit, 200))))
    rows = []
    for r in cursor.fetchall():
        item = dict(r)
        item["created_at_ist"] = format_to_ist(item.get("created_at"))
        rows.append(item)
    conn.close()
    return rows


def _parse_iso_naive(dt_str: Optional[str]) -> Optional[datetime]:
    if not dt_str:
        return None
    try:
        clean = str(dt_str).replace("Z", "+00:00")
        if " " in clean and "T" not in clean:
            clean = clean.replace(" ", "T")
        dt = datetime.fromisoformat(clean)
        if dt.tzinfo is not None:
            dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
        return dt
    except Exception:
        return None


def get_care_physiology_correlations(user_id: str) -> Dict[str, Any]:
    """
    Correlates completed ('taken' and 'breathing') care/recovery interventions
    with resting heart rate afterwards AND Pre->Post settlement delta.
    """
    baseline = get_user_baseline(user_id)
    baseline_hr = float((baseline or {}).get("resting_hr") or 72.0)

    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT id, schedule_id, title, status, hr_at_action, created_at
        FROM care_logs
        WHERE user_id = ? AND status IN ('taken', 'breathing')
        ORDER BY created_at DESC
        LIMIT 30
    """, (user_id,))
    taken_logs = [dict(r) for r in cursor.fetchall()]

    cursor.execute("""
        SELECT heart_rate, spo2, temperature, accel_magnitude, created_at
        FROM sensor_readings
        WHERE user_id = ? AND heart_rate >= 40 AND heart_rate <= 210
        ORDER BY created_at DESC
        LIMIT 600
    """, (user_id,))
    readings = []
    for r in cursor.fetchall():
        dt = _parse_iso_naive(r["created_at"])
        if dt:
            readings.append({
                "dt": dt,
                "hr": float(r["heart_rate"]),
                "motion": float(r["accel_magnitude"] if r["accel_magnitude"] is not None else 1.0),
            })
    conn.close()

    by_title: Dict[str, Dict[str, Any]] = {}
    for log in taken_logs:
        log_dt = _parse_iso_naive(log.get("created_at"))
        if not log_dt:
            continue
        is_breathing = (log.get("status") == "breathing")
        win_start = log_dt + timedelta(minutes=(3 if is_breathing else 15))
        win_end = log_dt + timedelta(minutes=(45 if is_breathing else 120))
        post_resting = [
            rd["hr"] for rd in readings
            if win_start <= rd["dt"] <= win_end and rd["motion"] < 1.25
        ]
        bucket = by_title.setdefault(log["title"], {
            "title": log["title"],
            "status": log.get("status") or "taken",
            "taken_count": 0,
            "post_hrs": [],
            "action_hrs": [],
        })
        bucket["taken_count"] += 1
        if post_resting:
            bucket["post_hrs"].extend(post_resting)
        if log.get("hr_at_action") is not None:
            bucket["action_hrs"].append(float(log["hr_at_action"]))

    insights = []
    for title, bucket in by_title.items():
        avg_pre = round(sum(bucket["action_hrs"]) / len(bucket["action_hrs"]), 1) if bucket["action_hrs"] else None
        is_breathing = (bucket["status"] == "breathing")
        if bucket["post_hrs"]:
            avg_post = round(sum(bucket["post_hrs"]) / len(bucket["post_hrs"]), 1)
            delta_bpm = round(avg_post - baseline_hr, 1)
            settled_delta = round(avg_post - avg_pre, 1) if avg_pre is not None else None
            direction = "steadier" if abs(delta_bpm) <= 3.0 else ("calmer" if delta_bpm < 0 else "slightly elevated")

            if settled_delta is not None:
                summary = (
                    f"{title}: Before {avg_pre} BPM -> After {avg_post} BPM "
                    f"({settled_delta:+.1f} BPM change; {delta_bpm:+.1f} vs {round(baseline_hr, 1)} BPM baseline)."
                )
            else:
                summary = (
                    f"After '{title}', resting pulse averaged {avg_post} BPM "
                    f"({delta_bpm:+.1f} BPM vs your {round(baseline_hr, 1)} BPM pattern — {direction})."
                )
            insights.append({
                "title": title,
                "kind": bucket["status"],
                "taken_count": bucket["taken_count"],
                "sample_count": len(bucket["post_hrs"]),
                "baseline_hr": round(baseline_hr, 1),
                "pre_avg_hr": avg_pre,
                "post_avg_hr": avg_post,
                "settled_delta": settled_delta,
                "delta_bpm": delta_bpm,
                "summary": summary,
            })
        else:
            win_lbl = "3–45 min" if is_breathing else "15–120 min"
            pre_txt = f" (Starting pulse: {avg_pre} BPM)." if avg_pre is not None else "."
            insights.append({
                "title": title,
                "kind": bucket["status"],
                "taken_count": bucket["taken_count"],
                "sample_count": 0,
                "baseline_hr": round(baseline_hr, 1),
                "pre_avg_hr": avg_pre,
                "post_avg_hr": None,
                "settled_delta": None,
                "delta_bpm": None,
                "summary": f"Logged {bucket['taken_count']} time(s){pre_txt} Keep AWEN on for {win_lbl} afterwards to verify calm recovery.",
            })

    return {
        "baseline_hr": round(baseline_hr, 1),
        "insights": insights,
    }


def get_adaptive_context_offset(user_id: str, max_hours: float = 14.0) -> Dict[str, Any]:
    """
    Checks recent check-ins (last 14h) for Poor Sleep or Caffeine tags/notes.
    Widens resting corridor tolerance (+5.0 BPM single, +6.5 BPM combined) to prevent false stress alarms.
    """
    checkins = get_checkins(user_id, limit=3)
    now_utc = datetime.utcnow()
    reasons: List[str] = []
    source_id = None

    for chk in checkins:
        dt = _parse_iso_naive(chk.get("created_at"))
        if not dt or (now_utc - dt).total_seconds() > max_hours * 3600.0:
            continue
        blob = " ".join([
            str(chk.get("mood") or ""),
            str(chk.get("activity_context") or ""),
            str(chk.get("notes") or ""),
        ]).lower()

        if any(k in blob for k in ("poor sleep", "sleep loss", "insomnia", "no sleep", "sleepless")) and "Poor Sleep" not in reasons:
            reasons.append("Poor Sleep")
            source_id = source_id or chk.get("id")
        if any(k in blob for k in ("caffeine", "coffee", "espresso", "chai", "energy drink")) and "Caffeine" not in reasons:
            reasons.append("Caffeine")
            source_id = source_id or chk.get("id")

    offset_bpm = 0.0
    if len(reasons) >= 2:
        offset_bpm = 6.5
    elif len(reasons) == 1:
        offset_bpm = 5.0

    reason_text = " + ".join(reasons)
    explanation = (
        f"Adaptive Context Corridor active (+{offset_bpm:.1f} BPM tolerance for {reason_text} today) to prevent false stress alerts."
        if offset_bpm > 0 else ""
    )

    return {
        "offset_bpm": offset_bpm,
        "reasons": reasons,
        "reason_text": reason_text,
        "source_checkin_id": source_id,
        "explanation": explanation,
    }


def get_family_settings(user_id: str) -> Dict[str, Any]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM family_escalation_settings WHERE user_id = ?", (user_id,))
    row = cursor.fetchone()
    if not row:
        share_code = f"awen-{uuid.uuid4().hex[:8]}"
        now_iso = datetime.utcnow().isoformat()
        cursor.execute("""
            INSERT INTO family_escalation_settings (user_id, enabled, caregiver_name, telegram_bot_token, telegram_chat_id, share_code, updated_at)
            VALUES (?, 0, '', '', '', ?, ?)
        """, (user_id, share_code, now_iso))
        conn.commit()
        cursor.execute("SELECT * FROM family_escalation_settings WHERE user_id = ?", (user_id,))
        row = cursor.fetchone()
    conn.close()
    item = dict(row)
    item["enabled"] = bool(item.get("enabled", 0))
    return item


def upsert_family_settings(
    user_id: str,
    enabled: bool,
    caregiver_name: str = "",
    telegram_bot_token: str = "",
    telegram_chat_id: str = "",
) -> Dict[str, Any]:
    current = get_family_settings(user_id)
    share_code = current.get("share_code") or f"awen-{uuid.uuid4().hex[:8]}"
    now_iso = datetime.utcnow().isoformat()
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        UPDATE family_escalation_settings
        SET enabled = ?, caregiver_name = ?, telegram_bot_token = ?, telegram_chat_id = ?, share_code = ?, updated_at = ?
        WHERE user_id = ?
    """, (
        1 if enabled else 0,
        (caregiver_name or "").strip(),
        (telegram_bot_token or "").strip(),
        (telegram_chat_id or "").strip(),
        share_code,
        now_iso,
        user_id,
    ))
    conn.commit()
    conn.close()
    return get_family_settings(user_id)


def create_care_escalation(
    user_id: str,
    schedule_id: Optional[str],
    title: str,
    reason: str,
    telemetry_snapshot: str = "",
    delivery_status: str = "logged",
    telegram_ok: bool = False,
) -> Dict[str, Any]:
    conn = get_db_connection()
    cursor = conn.cursor()
    esc_id = f"esc_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()

    resolved_sched_id = None
    if schedule_id:
        cursor.execute("SELECT id FROM care_schedules WHERE id = ? AND user_id = ?", (schedule_id, user_id))
        if cursor.fetchone():
            resolved_sched_id = schedule_id

    cursor.execute("""
        INSERT INTO care_escalations (
            id, user_id, schedule_id, title, reason, telemetry_snapshot, delivery_status, telegram_ok, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    """, (
        esc_id,
        user_id,
        resolved_sched_id,
        title.strip(),
        reason.strip(),
        telemetry_snapshot,
        delivery_status,
        1 if telegram_ok else 0,
        now_iso,
    ))
    conn.commit()
    cursor.execute("SELECT * FROM care_escalations WHERE id = ?", (esc_id,))
    row = dict(cursor.fetchone())
    row["telegram_ok"] = bool(row.get("telegram_ok", 0))
    row["created_at_ist"] = format_to_ist(row.get("created_at"))
    conn.close()
    return row


def get_care_escalations(user_id: str, limit: int = 20) -> List[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("""
        SELECT * FROM care_escalations
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT ?
    """, (user_id, max(1, min(limit, 100))))
    rows = []
    for r in cursor.fetchall():
        item = dict(r)
        item["telegram_ok"] = bool(item.get("telegram_ok", 0))
        item["created_at_ist"] = format_to_ist(item.get("created_at"))
        rows.append(item)
    conn.close()
    return rows


def get_family_public_summary(share_code: str) -> Optional[Dict[str, Any]]:
    conn = get_db_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT user_id, enabled, caregiver_name, share_code FROM family_escalation_settings WHERE share_code = ?", (share_code.strip(),))
    settings = cursor.fetchone()
    if not settings:
        conn.close()
        return None
    user_id = settings["user_id"]
    cursor.execute("SELECT name, baseline_confidence FROM users WHERE id = ?", (user_id,))
    user = cursor.fetchone()
    conn.close()

    baseline = get_user_baseline(user_id)
    latest = get_latest_reading(user_id)
    escalations = get_care_escalations(user_id, limit=5)
    recent_logs = get_care_logs(user_id, limit=10)
    first_name = (user["name"].split(" ")[0] if user and user["name"] else "AWEN User")

    return {
        "share_code": settings["share_code"],
        "care_person": first_name,
        "caregiver_name": settings["caregiver_name"] or "Family Contact",
        "safety_net_enabled": bool(settings["enabled"]),
        "resting_baseline_hr": round(float((baseline or {}).get("resting_hr") or 72.0), 1),
        "latest_reading": {
            "heart_rate": latest.get("bpm") if latest else None,
            "spo2": latest.get("spo2") if latest else None,
            "activity": latest.get("activity_state") if latest else None,
            "recorded_at_ist": latest.get("created_at_ist") if latest else None,
        } if latest else None,
        "recent_care_logs": [
            {"title": l["title"], "status": l["status"], "time_ist": l["created_at_ist"]}
            for l in recent_logs[:5]
        ],
        "recent_escalations": [
            {"title": e["title"], "reason": e["reason"], "telemetry_snapshot": e["telemetry_snapshot"], "time_ist": e["created_at_ist"]}
            for e in escalations[:5]
        ],
    }
