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

    # Conversations Table
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS awen_conversations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            user_message TEXT,
            awen_response TEXT,
            topic TEXT DEFAULT 'general',
            created_at TEXT DEFAULT (datetime('now')),
            FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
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

# ----------------- Conversations -----------------

def insert_conversation(user_id: str, user_message: str, awen_response: str, topic: str = "general") -> dict:
    conn = get_db_connection()
    cursor = conn.cursor()
    conv_id = f"cnv_{uuid.uuid4().hex[:10]}"
    now_iso = datetime.utcnow().isoformat()

    cursor.execute("""
        INSERT INTO awen_conversations (id, user_id, user_message, awen_response, topic, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
    """, (conv_id, user_id, user_message, awen_response, topic, now_iso))

    conn.commit()
    conn.close()
    return {
        "id": conv_id,
        "user_id": user_id,
        "user_message": user_message,
        "awen_response": awen_response,
        "topic": topic,
        "created_at": now_iso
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
        duration_str = f"{period_delta.days} days, {period_delta.seconds // 3600} hours" if period_delta.days > 0 else f"{period_delta.seconds // 3600} hours, {(period_delta.seconds % 3600) // 60} minutes"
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
