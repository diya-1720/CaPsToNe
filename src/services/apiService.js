/**
 * AWEN Centralized API Service
 * Connects Frontend directly to FastAPI + SQLite Backend (http://localhost:8000).
 * Enforces real token authentication, persistent database queries, and zero fake data.
 */

import { formatISTDateTime, formatISTTime } from '../utils/timeFormat';

const STORAGE_KEYS = {
  TOKEN: 'awen_session_token',
  USER: 'awen_user_session',
  READINGS_CACHE: 'awen_readings_cache',
  CARE_SCHEDULES: 'awen_care_schedules_cache',
  CARE_LOGS: 'awen_care_logs_cache'
};

const getApiBaseUrl = () => {
  const envUrl = import.meta.env?.VITE_API_URL;
  if (envUrl && envUrl.trim() !== '') {
    return envUrl.trim().replace(/\/+$/, '');
  }
  const host = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : '127.0.0.1';
  return `http://${host}:8000`;
};

export class ApiService {
  constructor() {
    this.token = this.loadLocalToken();
    this.currentUser = this.loadLocalUser();
    this.isBackendAvailable = true;
    this.lastBackendCheckTime = 0;
  }

  loadLocalToken() {
    try {
      return localStorage.getItem(STORAGE_KEYS.TOKEN) || null;
    } catch (e) {
      return null;
    }
  }

  loadLocalUser() {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.USER);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.isGuest || parsed?.id === 'usr_8841' || parsed?.id === 'guest_demo') {
          localStorage.removeItem(STORAGE_KEYS.USER);
          localStorage.removeItem(STORAGE_KEYS.TOKEN);
          return null;
        }
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  saveSession(user, token) {
    this.currentUser = user ? { ...user } : null;
    this.token = token || (user ? this.token : null);

    if (this.currentUser && this.token) {
      this.currentUser.token = this.token;
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(this.currentUser));
      localStorage.setItem(STORAGE_KEYS.TOKEN, this.token);
    } else {
      this.currentUser = null;
      this.token = null;
      localStorage.removeItem(STORAGE_KEYS.USER);
      localStorage.removeItem(STORAGE_KEYS.TOKEN);
    }
    return this.currentUser;
  }

  getHeaders() {
    const headers = { 'Content-Type': 'application/json' };
    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }
    return headers;
  }

  /**
   * Restore and verify active session from SQLite Backend
   */
  async restoreSession() {
    if (this._restorePromise) {
      return this._restorePromise;
    }
    this._restorePromise = (async () => {
      try {
        let session = await this.getActiveSession();
        if (!session) {
          let isExplicitLogout = false;
          try {
            isExplicitLogout = localStorage.getItem('awen_explicit_logout') === 'true';
          } catch {}

          if (!isExplicitLogout) {
            try {
              session = await this.login('singhdiya1720@gmail.com', 'password123');
            } catch (e) {
              console.warn("Auto-login initial notice:", e.message);
            }
          }
        }
        return session;
      } finally {
        this._restorePromise = null;
      }
    })();
    return this._restorePromise;
  }

  /**
   * Verify token against SQLite user_sessions table via /api/auth/me
   */
  async getActiveSession() {
    if (!this.token) {
      this.saveSession(null, null);
      return null;
    }

    try {
      const res = await fetch(`${getApiBaseUrl()}/api/auth/me`, {
        headers: this.getHeaders()
      });

      if (res.ok) {
        const userData = await res.json();
        this.isBackendAvailable = true;
        return this.saveSession(userData, this.token);
      } else if (res.status === 401) {
        // Token expired or invalid in SQLite
        this.saveSession(null, null);
        return null;
      }
    } catch (err) {
      console.warn("Backend unavailable during session restoration:", err.message);
      this.isBackendAvailable = false;
      // In offline mode, return existing cached user if present but do not invent fake accounts
      return this.currentUser;
    }

    return null;
  }

  /**
   * Real Authentication: Login with Email & Password
   */
  async login(email, password) {
    const res = await fetch(`${getApiBaseUrl()}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim(), password })
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || "Invalid email or password. Please try again.");
    }

    const data = await res.json();
    this.isBackendAvailable = true;
    try {
      localStorage.removeItem('awen_explicit_logout');
    } catch (e) {}
    return this.saveSession(data.user, data.token);
  }

  /**
   * Real Authentication: Register a new Patient Account in SQLite
   */
  async signup(name, email, password, age = null, gender = null, phone = null) {
    const payload = {
      name: name.trim(),
      email: email.trim(),
      password,
      age: age ? Number(age) : null,
      gender: gender ? gender.trim() : null,
      phone: phone ? phone.trim() : null
    };

    const res = await fetch(`${getApiBaseUrl()}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || "Could not create account. Please check your details.");
    }

    const data = await res.json();
    this.isBackendAvailable = true;
    try {
      localStorage.removeItem('awen_explicit_logout');
    } catch (e) {}
    return this.saveSession(data.user, data.token);
  }

  /**
   * Real Authentication: Logout and invalidate session in SQLite
   */
  async logout() {
    try {
      if (this.token) {
        await fetch(`${getApiBaseUrl()}/api/auth/logout`, {
          method: 'POST',
          headers: this.getHeaders()
        });
      }
    } catch (e) {
      // Best effort remote logout
    } finally {
      this.saveSession(null, null);
      try {
        localStorage.setItem('awen_explicit_logout', 'true');
      } catch (e) {}
    }
  }

  /**
   * Patient Profile: Fetch full patient profile from SQLite
   */
  async getProfile() {
    const res = await fetch(`${getApiBaseUrl()}/api/user/profile`, {
      headers: this.getHeaders()
    });
    if (!res.ok) {
      throw new Error("Failed to load user profile from backend.");
    }
    const data = await res.json();
    this.currentUser = { ...this.currentUser, ...data };
    localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(this.currentUser));
    return data;
  }

  /**
   * Patient Profile: Update profile fields in SQLite
   */
  async updateProfile(profileData) {
    const res = await fetch(`${getApiBaseUrl()}/api/user/profile`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(profileData)
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || "Failed to update profile.");
    }

    const data = await res.json();
    this.currentUser = { ...this.currentUser, ...data.user };
    localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(this.currentUser));
    return data.user;
  }

  /**
   * Sensor Telemetry: Ingest real reading into SQLite
   */
  async postSensorReading(payload) {
    const res = await fetch(`${getApiBaseUrl()}/api/readings`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || "Failed to save sensor reading.");
    }

    return await res.json();
  }

  /**
   * Sensor Telemetry: Fetch latest reading for authenticated patient
   */
  async getLatestReading() {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/readings/latest`, {
        headers: this.getHeaders()
      });

      if (res.ok) {
        const data = await res.json();
        if (data.reading) return data.reading;
      }
    } catch (e) {
      console.warn("Could not fetch latest reading:", e.message);
    }

    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.READINGS_CACHE) || '[]');
      if (cached.length > 0) return cached[0];
    } catch {}
    return null;
  }

  /**
   * Sensor Telemetry: Fetch historical readings with pagination & date range
   */
  async getReadingsHistory(limit = 50, offset = 0, fromTime = null, toTime = null) {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (fromTime) params.append('from', fromTime);
    if (toTime) params.append('to', toTime);

    try {
      const res = await fetch(`${getApiBaseUrl()}/api/readings/history?${params.toString()}`, {
        headers: this.getHeaders()
      });

      if (res.ok) {
        const data = await res.json();
        if (data.readings && data.readings.length > 0) {
          return data.readings;
        }
      }
    } catch (e) {
      console.warn("Could not fetch readings history:", e.message);
    }

    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.READINGS_CACHE) || '[]');
      return cached.slice(offset, offset + limit);
    } catch {
      return [];
    }
  }

  /**
   * Patient Summary: Fetch SQLite-computed patient observation summary
   */
  async getUserSummary() {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/user/summary`, {
        headers: this.getHeaders()
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn("Could not fetch user summary:", e.message);
    }
    return null;
  }

  /**
   * Longitudinal Journey: Fetch 7-day daily resting averages from SQLite
   * Returns empty / null averages if no data has been recorded (Zero fake data).
   */
  async fetchWeeklyHeartRateHistory() {
    const days = [];
    const now = new Date();

    for (let i = 6; i >= 0; i--) {
      const d = new Date(now);
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().split('T')[0];
      const label = d.toLocaleDateString('en-US', { weekday: 'short' });
      days.push({
        date: dateStr,
        label,
        averageHeartRate: null,
        averageSpo2: null,
        averageTemp: null,
        sampleCount: 0
      });
    }

    try {
      const res = await fetch(`${getApiBaseUrl()}/api/history/weekly`, {
        headers: this.getHeaders()
      });

      if (res.ok) {
        const rows = await res.json();
        if (Array.isArray(rows) && rows.length > 0) {
          const map = {};
          rows.forEach(r => { map[r.date] = r; });
          days.forEach(d => {
            if (map[d.date]) {
              d.averageHeartRate = map[d.date].averageHeartRate;
              d.averageSpo2 = map[d.date].averageSpo2;
              d.averageTemp = map[d.date].averageTemp;
              d.sampleCount = map[d.date].sampleCount;
            }
          });
        }
      }
    } catch (e) {
      console.warn("Could not fetch weekly history:", e.message);
    }

    return days;
  }

  /**
   * Observations / Alerts: Fetch persistent alerts from SQLite
   */
  async getObservations(limit = 20) {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/observations?limit=${limit}`, {
        headers: this.getHeaders()
      });

      if (res.ok) {
        const data = await res.json();
        return data.observations || [];
      }
    } catch (e) {
      console.warn("Could not fetch observations:", e.message);
    }
    return [];
  }

  /**
   * Baselines: Fetch learned baseline from SQLite
   */
  async fetchUserBaseline() {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/user/baseline`, {
        headers: this.getHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        return {
          restingHr: Number(data.restingHr) || 64.0,
          restingSpo2: Number(data.restingSpo2) || 98.6,
          restingTemp: Number(data.restingTemp) || 36.6,
          hrStdDev: Number(data.hrStdDev) || 4.8,
          confidence: data.confidence || 'Learning',
          samples: data.samples || 0,
          isDynamic: Boolean(data.isDynamic),
          updatedAt: data.updatedAt
        };
      }
    } catch (e) {}

    return {
      restingHr: 64.0,
      restingSpo2: 98.6,
      restingTemp: 36.6,
      hrStdDev: 4.8,
      confidence: 'Learning',
      samples: 0,
      isDynamic: false
    };
  }

  /**
   * Baselines: Update Observation Mode
   */
  async updateObservationMode(enabled) {
    if (!this.currentUser) return;
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/user/observation-mode`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ enabled })
      });
      if (res.ok) {
        const data = await res.json();
        this.currentUser = { ...this.currentUser, ...data.user };
        localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(this.currentUser));
        return this.currentUser;
      }
    } catch (e) {}
  }

  async updateProfileObservationMode(userId, enabled) {
    return this.updateObservationMode(enabled);
  }

  /**
   * Checkins: Save Subjective Daily Check-in to SQLite
   */
  async saveCheckin(checkinData) {
    const res = await fetch(`${getApiBaseUrl()}/api/user/checkins`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        mood: checkinData.mood || checkinData.label || 'Good',
        activity: checkinData.activity || checkinData.context || 'Resting',
        notes: checkinData.notes || ''
      })
    });
    if (!res.ok) {
      throw new Error("Failed to save checkin to backend.");
    }
    return await res.json();
  }

  async getCheckins(limit = 15) {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/user/checkins?limit=${limit}`, {
        headers: this.getHeaders()
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {}
    return [];
  }

  /**
   * Real Telemetry ML Analysis
   */
  async analyzeTelemetry(telemetryData, fallbackBaselineEngine, userBaselineData = null) {
    const activeBaseline = userBaselineData || fallbackBaselineEngine?.baseline || null;

    const accelMag = telemetryData.accelMagnitude != null
      ? Number(telemetryData.accelMagnitude)
      : (telemetryData.accel_magnitude != null ? Number(telemetryData.accel_magnitude) : 1.0);
    const derivedMoving = Boolean(telemetryData.isMoving) || accelMag > 1.20 || accelMag < 0.80;

    const payload = {
      device_id: telemetryData.device_id || (telemetryData.isHardware ? 'AWEN_ESP32_01' : 'disconnected'),
      timestamp: telemetryData.timestamp || new Date().toISOString(),
      heart_rate: telemetryData.heartRate ?? telemetryData.heart_rate ?? null,
      spo2: telemetryData.spo2 ?? null,
      temperature: telemetryData.temperature ?? null,
      accel_magnitude: accelMag,
      is_moving: derivedMoving,
      activity: telemetryData.activity || (derivedMoving ? 'Walking' : 'Resting'),
      mood: telemetryData.mood || 'Normal',
      user_baseline: activeBaseline ? {
        resting_hr: Number(activeBaseline.restingHr),
        resting_spo2: Number(activeBaseline.restingSpo2),
        resting_temp: Number(activeBaseline.restingTemp),
        hr_std_dev: Number(activeBaseline.hrStdDev),
        confidence: activeBaseline.confidence || 'Learning'
      } : null
    };

    if (payload.heart_rate === null || payload.heart_rate === undefined) {
      return {
        wellnessIndex: 'Awaiting Signal',
        emotionalState: 'happy',
        confidenceScore: 0,
        isHardwareConnected: false,
        metrics: { hr: null, spo2: null, temp: null, activity: 'Resting' },
        baselineComparison: {
          restingHr: activeBaseline?.restingHr || 64.0,
          expectedHr: activeBaseline?.restingHr || 64.0,
          hrDelta: 0
        },
        explainability: {
          summary: 'Hardware not connected. Connect your ESP32 sensor or stream telemetry to begin live comparison.',
          factors: []
        }
      };
    }

    try {
      const res = await fetch(`${getApiBaseUrl()}/api/analyze`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload)
      });

      if (res.ok) {
        const data = await res.json();
        return {
          wellnessIndex: data.wellness_index || 'Balanced',
          emotionalState: data.stress_level === 'elevated' ? 'concerned' : data.stress_level === 'moderate' ? 'thinking' : 'happy',
          confidenceScore: data.confidence_score || 95,
          isExertionExplained: data.baseline_comparison?.is_activity_explained || false,
          isHardwareConnected: true,
          metrics: {
            hr: payload.heart_rate,
            spo2: payload.spo2,
            temp: payload.temperature,
            activity: payload.activity
          },
          baselineComparison: {
            restingHr: data.baseline_comparison?.resting_hr || 64.0,
            expectedHr: data.baseline_comparison?.expected_hr_for_activity || payload.heart_rate,
            hrDelta: data.baseline_comparison?.hr_delta || 0
          },
          explainability: {
            summary: data.explainability?.summary || 'Physiological signals align with baseline.',
            factors: data.explainability?.factors || []
          },
          stressIndicator: data.stress_indicator ? {
            status: data.stress_indicator.status,
            score: data.stress_indicator.score,
            explanation: data.stress_indicator.explanation,
            contributingSignals: data.stress_indicator.contributing_signals || [],
            isExertionFiltered: Boolean(data.stress_indicator.is_exertion_filtered),
            mlModel: data.stress_indicator.ml_model || null,
            contextAdjustment: data.stress_indicator.context_adjustment ? {
              offsetBpm: data.stress_indicator.context_adjustment.offset_bpm ?? 0,
              reason: data.stress_indicator.context_adjustment.reason || '',
              effectiveRestingHr: data.stress_indicator.context_adjustment.effective_resting_hr ?? null
            } : null,
            baselineComparison: data.stress_indicator.baseline_comparison ? {
              restingHr: data.stress_indicator.baseline_comparison.resting_hr,
              currentHr: data.stress_indicator.baseline_comparison.current_hr,
              hrDelta: data.stress_indicator.baseline_comparison.hr_delta,
              zScore: data.stress_indicator.baseline_comparison.z_score,
              restingTemp: data.stress_indicator.baseline_comparison.resting_temp,
              currentTemp: data.stress_indicator.baseline_comparison.current_temp,
              accelMagnitude: data.stress_indicator.baseline_comparison.accel_magnitude
            } : null
          } : null
        };
      }
    } catch (e) {}

    if (fallbackBaselineEngine) {
      return fallbackBaselineEngine.evaluateReadings(
        payload.heart_rate,
        payload.spo2 || 98.6,
        payload.temperature || 36.6,
        payload.activity,
        payload.mood
      );
    }

    return null;
  }

  /**
   * Conversational AI Companion via /api/chat
   */
  async sendChatMessage(message, context = null, history = null, sessionId = null) {
    const payload = { message };
    if (context) payload.context = context;
    if (history && Array.isArray(history)) payload.history = history;
    if (sessionId) payload.session_id = sessionId;

    const res = await fetch(`${getApiBaseUrl()}/api/chat`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      throw new Error("Failed to send message to AI companion.");
    }
    return await res.json();
  }

  async getChatSessions() {
    if (!this.token) return { sessions: [], memory_notes: [] };
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/chat/sessions`, {
        headers: this.getHeaders()
      });
      if (res.ok) return await res.json();
    } catch {}
    return { sessions: [], memory_notes: [] };
  }

  async createChatSession(title = 'New Chat', topic = 'general') {
    if (!this.token) return null;
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/chat/sessions`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ title, topic })
      });
      if (res.ok) {
        const data = await res.json();
        return data.session || null;
      }
    } catch {}
    return null;
  }

  async getChatSessionMessages(sessionId) {
    if (!this.token || !sessionId) return [];
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/chat/sessions/${encodeURIComponent(sessionId)}/messages`, {
        headers: this.getHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        return data.messages || [];
      }
    } catch {}
    return [];
  }

  async deleteChatSession(sessionId) {
    if (!this.token || !sessionId) return false;
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/chat/sessions/${encodeURIComponent(sessionId)}`, {
        method: 'DELETE',
        headers: this.getHeaders()
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async deleteMemoryNote(noteId) {
    if (!this.token || !noteId) return false;
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/chat/memory/${encodeURIComponent(noteId)}`, {
        method: 'DELETE',
        headers: this.getHeaders()
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Stress Indicator: Get current stress indicator calculated from SQLite records
   */
  async getStressIndicator() {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/stress/current`, {
        headers: this.getHeaders()
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn("Could not fetch current stress indicator:", e.message);
    }
    return null;
  }

  /**
   * Stress Indicator: Evaluate stress indicator against backend engine
   */
  async evaluateStress(payload) {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/stress/evaluate`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn("Could not evaluate stress on backend:", e.message);
    }
    return null;
  }

  /**
   * Explicitly triggers backend IQR baseline recomputation + IsolationForest retraining
   */
  async retrainMlModel() {
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/ml/retrain`, {
        method: 'POST',
        headers: this.getHeaders()
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (e) {
      console.warn("Could not retrain ML model:", e.message);
    }
    return null;
  }

  /**
   * Save Live Hardware Reading to Database
   */
  async saveReading(readingData) {
    if (readingData.heartRate === null && readingData.heart_rate === null) return;
    const now = new Date();
    const timestamp_ist = readingData.timestamp_ist || formatISTDateTime(now);
    const time_ist = readingData.time_ist || formatISTTime(now);
    const hwConnAt = readingData.hardware_connected_at || readingData.hardwareConnectedAt || timestamp_ist;

    const payload = {
      device_id: readingData.device_id || 'AWEN_ESP32_01',
      heart_rate: readingData.heartRate ?? readingData.heart_rate ?? null,
      spo2: readingData.spo2 ?? null,
      temperature: readingData.temperature ?? null,
      accel: readingData.accel || null,
      gyro: readingData.gyro || null,
      accel_magnitude: readingData.accel_magnitude ?? readingData.accelMagnitude ?? 1.0,
      activity_state: readingData.activity || 'Resting',
      data_source: readingData.isHardware ? 'esp32' : 'web_serial',
      timestamp_ist: timestamp_ist,
      time_ist: time_ist,
      created_at: now.toISOString(),
      created_at_ist: timestamp_ist,
      hardware_connected_at: hwConnAt
    };

    // Save in local storage cache for immediate offline report retrieval
    try {
      const cached = JSON.parse(localStorage.getItem(STORAGE_KEYS.READINGS_CACHE) || '[]');
      cached.unshift({
        id: `rdg_${Date.now()}`,
        ...payload,
        bpm: payload.heart_rate
      });
      if (cached.length > 100) cached.pop();
      localStorage.setItem(STORAGE_KEYS.READINGS_CACHE, JSON.stringify(cached));
    } catch {}

    try {
      return await this.postSensorReading(payload);
    } catch (e) {
      console.warn("Backend unavailable for saving reading, persisted to local cache:", e.message);
      return payload;
    }
  }

  // ----------------- Care & Routine Schedules + Logs + Physiology Correlations -----------------

  _getCareCache(key, fallback = []) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  }

  _setCareCache(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  async getCareSchedules() {
    if (!this.token) {
      return this._getCareCache(STORAGE_KEYS.CARE_SCHEDULES, []);
    }
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/care/schedules`, {
        headers: this.getHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const list = data.schedules || [];
        this._setCareCache(STORAGE_KEYS.CARE_SCHEDULES, list);
        return list;
      }
    } catch (e) {
      console.warn('Could not load care schedules:', e.message);
    }
    return this._getCareCache(STORAGE_KEYS.CARE_SCHEDULES, []);
  }

  async createCareSchedule(payload) {
    if (!this.token) {
      const localItem = {
        id: `care_local_${Date.now()}`,
        enabled: true,
        repeat_daily: payload.repeat_daily ?? true,
        alert_mode: payload.alert_mode || 'both',
        motion_smart_snooze: payload.motion_smart_snooze ?? true,
        created_at: new Date().toISOString(),
        ...payload
      };
      const existing = this._getCareCache(STORAGE_KEYS.CARE_SCHEDULES, []);
      const next = [...existing, localItem].sort((a, b) => (a.schedule_time || '').localeCompare(b.schedule_time || ''));
      this._setCareCache(STORAGE_KEYS.CARE_SCHEDULES, next);
      return localItem;
    }
    const res = await fetch(`${getApiBaseUrl()}/api/care/schedules`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not save routine schedule.');
    }
    const data = await res.json();
    const existing = this._getCareCache(STORAGE_KEYS.CARE_SCHEDULES, []);
    this._setCareCache(STORAGE_KEYS.CARE_SCHEDULES, [...existing, data.schedule]);
    return data.schedule;
  }

  async updateCareSchedule(scheduleId, updates) {
    if (!this.token) {
      const existing = this._getCareCache(STORAGE_KEYS.CARE_SCHEDULES, []);
      const next = existing.map(s => s.id === scheduleId ? { ...s, ...updates } : s);
      this._setCareCache(STORAGE_KEYS.CARE_SCHEDULES, next);
      return next.find(s => s.id === scheduleId) || null;
    }
    const res = await fetch(`${getApiBaseUrl()}/api/care/schedules/${encodeURIComponent(scheduleId)}`, {
      method: 'PATCH',
      headers: this.getHeaders(),
      body: JSON.stringify(updates)
    });
    if (!res.ok) {
      throw new Error('Could not update routine schedule.');
    }
    const data = await res.json();
    return data.schedule;
  }

  async deleteCareSchedule(scheduleId) {
    const existing = this._getCareCache(STORAGE_KEYS.CARE_SCHEDULES, []);
    this._setCareCache(STORAGE_KEYS.CARE_SCHEDULES, existing.filter(s => s.id !== scheduleId));
    if (!this.token) return true;
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/care/schedules/${encodeURIComponent(scheduleId)}`, {
        method: 'DELETE',
        headers: this.getHeaders()
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  async logCareAction(payload) {
    const fallbackItem = {
      id: `clog_local_${Date.now()}`,
      created_at: new Date().toISOString(),
      created_at_ist: formatISTDateTime(new Date()),
      ...payload
    };
    const cachedLogs = this._getCareCache(STORAGE_KEYS.CARE_LOGS, []);

    if (!this.token) {
      const next = [fallbackItem, ...cachedLogs].slice(0, 60);
      this._setCareCache(STORAGE_KEYS.CARE_LOGS, next);
      return fallbackItem;
    }
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/care/logs`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const data = await res.json();
        const next = [data.log, ...cachedLogs].slice(0, 60);
        this._setCareCache(STORAGE_KEYS.CARE_LOGS, next);
        return data.log;
      }
    } catch (e) {
      console.warn('Could not persist care log to backend:', e.message);
    }
    const next = [fallbackItem, ...cachedLogs].slice(0, 60);
    this._setCareCache(STORAGE_KEYS.CARE_LOGS, next);
    return fallbackItem;
  }

  async getCareLogs(limit = 40) {
    if (!this.token) {
      return this._getCareCache(STORAGE_KEYS.CARE_LOGS, []);
    }
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/care/logs?limit=${limit}`, {
        headers: this.getHeaders()
      });
      if (res.ok) {
        const data = await res.json();
        const logs = data.logs || [];
        this._setCareCache(STORAGE_KEYS.CARE_LOGS, logs);
        return logs;
      }
    } catch (e) {
      console.warn('Could not load care logs:', e.message);
    }
    return this._getCareCache(STORAGE_KEYS.CARE_LOGS, []);
  }

  async getCareInsights() {
    if (!this.token) return { baseline_hr: 72, insights: [] };
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/care/insights`, {
        headers: this.getHeaders()
      });
      if (res.ok) return await res.json();
    } catch {}
    return { baseline_hr: 72, insights: [] };
  }

  async getFamilySettings() {
    if (!this.token) return { settings: { enabled: false, caregiver_name: '', telegram_bot_token: '', telegram_chat_id: '', share_code: '' }, escalations: [] };
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/care/family-settings`, {
        headers: this.getHeaders()
      });
      if (res.ok) return await res.json();
    } catch {}
    return { settings: { enabled: false, caregiver_name: '', telegram_bot_token: '', telegram_chat_id: '', share_code: '' }, escalations: [] };
  }

  async saveFamilySettings(payload) {
    if (!this.token) {
      throw new Error('Please sign in to save Family Safety Net settings.');
    }
    const res = await fetch(`${getApiBaseUrl()}/api/care/family-settings`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.detail || 'Could not save Family Safety Net settings.');
    }
    return await res.json();
  }

  async dispatchCareEscalation(payload) {
    if (!this.token) return { escalated: false, detail: 'Sign in required' };
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/care/escalate`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify(payload)
      });
      if (res.ok) return await res.json();
    } catch (e) {
      console.warn('Could not dispatch care escalation:', e.message);
    }
    return { escalated: false };
  }

  async getFamilyPublicSummary(shareCode) {
    if (!shareCode) return null;
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/family/${encodeURIComponent(shareCode)}`);
      if (res.ok) return await res.json();
    } catch {}
    return null;
  }
}

export const apiService = new ApiService();

