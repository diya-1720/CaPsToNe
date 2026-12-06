import React, { useState, useEffect, useRef } from 'react';
import { BottomNav } from './components/BottomNav';
import { HomeScreen } from './components/HomeScreen';
import { TodayScreen } from './components/TodayScreen';
import { JourneyScreen } from './components/JourneyScreen';
import { InsightsScreen } from './components/InsightsScreen';
import { TalkScreen } from './components/TalkScreen';
import { SettingsScreen } from './components/SettingsScreen';
import { YouScreen } from './components/YouScreen';
import { AuthModal } from './components/AuthModal';
import { ObservationModal } from './components/ObservationModal';
import { LandingPage } from './components/LandingPage';
import { CommandPalette } from './components/CommandPalette';
import { NotificationCenter } from './components/NotificationCenter';
import { HealthReportModal } from './components/HealthReportModal';
import { IoTConfigModal } from './components/IoTConfigModal';
import { AbnormalReadingPopup } from './components/AbnormalReadingPopup';
import { PrivacyModal } from './components/PrivacyModal';
import { BreathingModal } from './components/BreathingModal';
import { CareScheduleModal } from './components/CareScheduleModal';
import { CareReminderPopup } from './components/CareReminderPopup';
import { RecoveryHubScreen } from './components/RecoveryHubScreen';

import { 
  Home, Sun, Compass, BarChart3, Bot, FileText, Settings, User, 
  ArrowLeft, Search, Bell, Cpu, ShieldCheck, ChevronDown, LogOut, 
  Shield, Pill, Wind
} from 'lucide-react';

import { BaselineEngine, DEFAULT_BASELINE } from './services/baselineEngine';
import { TelemetryStream } from './services/telemetryStream';
import { stateEngine, AWEN_STATES } from './services/stateEngine';
import { apiService } from './services/apiService';
import { formatISTTime, formatISTDateTime } from './utils/timeFormat';

export default function App() {
  const [activeTab, setActiveTab] = useState('home');
  const [previousTab, setPreviousTab] = useState('home');
  const [settingsSubTab, setSettingsSubTab] = useState('general');
  const [currentUser, setCurrentUser] = useState(apiService.currentUser);

  // Modals state
  const [isAuthOpen, setIsAuthOpen] = useState(false);
  const [isObsModalOpen, setIsObsModalOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState(false);
  const [isIoTModalOpen, setIsIoTModalOpen] = useState(false);
  const [isPrivacyModalOpen, setIsPrivacyModalOpen] = useState(false);
  const [isProfileDropdownOpen, setIsProfileDropdownOpen] = useState(false);
  const [isBreathingOpen, setIsBreathingOpen] = useState(false);
  const [isCareModalOpen, setIsCareModalOpen] = useState(false);

  // Care & Routine Scheduler States
  const [careSchedules, setCareSchedules] = useState([]);
  const [careLogs, setCareLogs] = useState([]);
  const [careInsights, setCareInsights] = useState(null);
  const [familySettings, setFamilySettings] = useState(null);
  const [familyEscalations, setFamilyEscalations] = useState([]);
  const [activeCareReminder, setActiveCareReminder] = useState(null);
  const [careHwStatus, setCareHwStatus] = useState('');
  const [isCareVoiceMuted, setIsCareVoiceMuted] = useState(() => {
    try { return localStorage.getItem('awen_care_voice_muted') === 'true'; } catch { return false; }
  });

  const baselineEngineRef = useRef(new BaselineEngine(DEFAULT_BASELINE));
  const telemetryStreamRef = useRef(null);
  const telemetryRef = useRef(null);
  const careSnoozedUntilRef = useRef({});
  const careSnoozeCountRef = useRef({});
  const careOpenedAtRef = useRef(null);
  const careFiredKeyRef = useRef({});
  const lastHwAckTimeRef = useRef(0);
  const triggerCareAlertRef = useRef(null);
  const handleCareTakenRef = useRef(null);

  // Initial telemetry: disconnected with null values (truthful hardware initial state)
  const [telemetry, setTelemetry] = useState({
    heartRate: null,
    spo2: null,
    temperature: null,
    hasTemperatureSensor: false,
    accel: { x: 0.0, y: 0.0, z: 1.0 },
    accelMagnitude: 1.0,
    isMoving: false,
    fingerDetected: false,
    activity: "Resting",
    mood: "Normal",
    isHardware: false,
    timestamp: null,
    timestamp_ist: null,
    hardwareConnectedAt: null,
    hardwareConnectedTime: null
  });

  const [latestReading, setLatestReading] = useState(null);
  const [evaluation, setEvaluation] = useState(null);
  const [awenState, setAwenState] = useState(null);
  const [userBaseline, setUserBaseline] = useState(null);
  const [backendStress, setBackendStress] = useState(null);
  const stableStressRef = useRef({ score: null, status: null, updatedAt: 0, evaluation: null });

  telemetryRef.current = telemetry;

  const refreshCareData = async () => {
    const [scheds, logs, insights, famData] = await Promise.all([
      apiService.getCareSchedules(),
      apiService.getCareLogs(40),
      apiService.getCareInsights(),
      apiService.getFamilySettings()
    ]);
    setCareSchedules(Array.isArray(scheds) ? scheds : []);
    setCareLogs(Array.isArray(logs) ? logs : []);
    setCareInsights(insights || null);
    setFamilySettings(famData?.settings || null);
    setFamilyEscalations(Array.isArray(famData?.escalations) ? famData.escalations : []);
  };

  useEffect(() => {
    refreshCareData();
  }, [currentUser?.id]);

  const playCareChimeAndVoice = (item) => {
    if (isCareVoiceMuted) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume();
        const nowT = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, nowT);
        osc.frequency.setValueAtTime(659.25, nowT + 0.16);
        gain.gain.setValueAtTime(0.07, nowT);
        gain.gain.exponentialRampToValueAtTime(0.001, nowT + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(nowT);
        osc.stop(nowT + 0.48);
      }
    } catch {}

    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const firstName = currentUser?.name?.split(' ')[0] || 'there';
        const notePart = item?.dose_note ? ` — ${item.dose_note}` : '';
        const text = `Hi ${firstName}, gentle reminder for your routine: ${item.title}${notePart}.`;
        const utter = new SpeechSynthesisUtterance(text);
        utter.rate = 0.94;
        utter.pitch = 1.0;
        utter.volume = 0.9;
        window.speechSynthesis.speak(utter);
      }
    } catch {}
  };

  const triggerCareAlert = async (item, { bypassMotion = false } = {}) => {
    if (!item) return;
    if (!bypassMotion && item.motion_smart_snooze && telemetryRef.current?.isMoving) {
      // Defer 2 minutes while user is walking/running cleanly
      careSnoozedUntilRef.current[item.id] = { until: Date.now() + 120000, item };
      return;
    }

    setActiveCareReminder(item);
    careOpenedAtRef.current = { id: item.id, openedAt: Date.now(), item, escalated: false };
    setCareHwStatus(item.alert_mode === 'voice' ? 'Calm Voice & Popup active.' : 'Signaling ESP32 buzzer & OLED...');

    if (item.alert_mode !== 'esp32') {
      playCareChimeAndVoice(item);
    }

    if (item.alert_mode !== 'voice' && telemetryStreamRef.current) {
      const hwRes = await telemetryStreamRef.current.sendHardwareReminder(item.title, item.dose_note);
      if (hwRes?.dispatched || hwRes?.sentViaSerial) {
        setCareHwStatus('ESP32 Beep & OLED active — press BOOT (GPIO 0) to confirm.');
      } else {
        setCareHwStatus('Calm Voice & Popup active (ESP32 not reachable right now).');
      }
    }
  };

  const handleCareTaken = async (item, customNote = '') => {
    if (!item) return;
    delete careSnoozedUntilRef.current[item.id];
    delete careSnoozeCountRef.current[item.id];
    careOpenedAtRef.current = null;
    const currentHr = telemetryRef.current?.heartRate ?? null;
    await apiService.logCareAction({
      schedule_id: item.id === 'demo_preview' ? null : item.id,
      title: item.title,
      status: 'taken',
      scheduled_for: item.schedule_time || '',
      note: customNote || item.dose_note || '',
      hr_at_action: currentHr
    });
    if (item.repeat_daily === false && item.id !== 'demo_preview') {
      await apiService.updateCareSchedule(item.id, { enabled: false }).catch(() => {});
    }
    setActiveCareReminder(null);
    await refreshCareData();
  };

  const handleCareSnooze = async (item) => {
    if (!item) return;
    careOpenedAtRef.current = null;
    const nextSnoozeCount = (careSnoozeCountRef.current[item.id] || 0) + 1;
    careSnoozeCountRef.current[item.id] = nextSnoozeCount;
    careSnoozedUntilRef.current[item.id] = { until: Date.now() + 10 * 60 * 1000, item };
    await apiService.logCareAction({
      schedule_id: item.id === 'demo_preview' ? null : item.id,
      title: item.title,
      status: 'snoozed',
      scheduled_for: item.schedule_time || '',
      note: `Snoozed 10 minutes (#${nextSnoozeCount})`,
      hr_at_action: telemetryRef.current?.heartRate ?? null
    });

    if (item.priority === 'high' && nextSnoozeCount >= 3) {
      await apiService.dispatchCareEscalation({
        schedule_id: item.id === 'demo_preview' ? null : item.id,
        title: item.title,
        reason: `Routine snoozed ${nextSnoozeCount} times without confirmation`,
        heart_rate: telemetryRef.current?.heartRate ?? null,
        is_moving: Boolean(telemetryRef.current?.isMoving)
      });
    }
    setActiveCareReminder(null);
    await refreshCareData();
  };

  // Background 10-second scheduler matching local HH:MM + deferred snoozes + 20m unconfirmed timeout
  triggerCareAlertRef.current = triggerCareAlert;
  handleCareTakenRef.current = handleCareTaken;

  useEffect(() => {
    const checkSchedules = () => {
      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const dateKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;

      // 0. Check 20-minute unconfirmed timeout on active high-priority reminder
      const openTrack = careOpenedAtRef.current;
      if (openTrack && !openTrack.escalated && openTrack.item?.priority === 'high') {
        if (Date.now() - openTrack.openedAt >= 20 * 60 * 1000) {
          openTrack.escalated = true;
          apiService.dispatchCareEscalation({
            schedule_id: openTrack.item.id === 'demo_preview' ? null : openTrack.item.id,
            title: openTrack.item.title,
            reason: 'Unconfirmed for 20 minutes (no ESP32 BOOT / button response)',
            heart_rate: telemetryRef.current?.heartRate ?? null,
            is_moving: Boolean(telemetryRef.current?.isMoving)
          }).then(() => refreshCareData()).catch(() => {});
        }
      }

      // 1. Check deferred snoozes first
      Object.entries(careSnoozedUntilRef.current).forEach(([id, entry]) => {
        if (entry && Date.now() >= entry.until) {
          delete careSnoozedUntilRef.current[id];
          triggerCareAlertRef.current?.(entry.item, { bypassMotion: false });
        }
      });

      // 2. Check enabled schedules matching current HH:MM
      careSchedules.forEach((sched) => {
        if (!sched.enabled) return;
        if (sched.schedule_time !== hhmm) return;
        const fireKey = `${sched.id}_${dateKey}_${hhmm}`;
        if (careFiredKeyRef.current[fireKey]) return;
        careFiredKeyRef.current[fireKey] = true;
        triggerCareAlertRef.current?.(sched, { bypassMotion: false });
      });
    };

    const interval = setInterval(checkSchedules, 10000);
    return () => clearInterval(interval);
  }, [careSchedules]);

  // Listen for ESP32 GPIO 0 hardware acknowledgment button (care_ack: true)
  useEffect(() => {
    if (telemetry?.careAck && activeCareReminder && Date.now() - lastHwAckTimeRef.current > 5000) {
      lastHwAckTimeRef.current = Date.now();
      handleCareTakenRef.current?.(activeCareReminder, 'Confirmed via ESP32 hardware BOOT button');
    }
  }, [telemetry?.careAck, activeCareReminder]);

  // Reset window scroll & close open notification popover on screen/auth changes
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    setIsNotificationOpen(false);
    setIsProfileDropdownOpen(false);
  }, [activeTab, settingsSubTab, currentUser?.id]);

  // Keyboard shortcut listener: Ctrl+K / Cmd+K for Command Palette
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsCommandPaletteOpen(prev => !prev);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Poll for latest real sensor reading persisted in SQLite
  useEffect(() => {
    if (!currentUser) return;
    let isSubscribed = true;

    async function loadLatest() {
      try {
        const [res, stressRes, bslRes] = await Promise.all([
          apiService.getLatestReading(),
          apiService.getStressIndicator(),
          apiService.fetchUserBaseline()
        ]);
        if (isSubscribed) {
          if (res && res.bpm) {
            setLatestReading(res);
          } else {
            setLatestReading(null);
          }
          if (stressRes) {
            setBackendStress(stressRes);
          }
          if (bslRes) {
            setUserBaseline(prev => {
              if (
                prev &&
                Math.abs((Number(prev.restingHr) || 0) - (Number(bslRes.restingHr) || 0)) < 0.2 &&
                Math.abs((Number(prev.hrStdDev) || 0) - (Number(bslRes.hrStdDev) || 0)) < 0.2 &&
                prev.confidence === bslRes.confidence
              ) {
                return prev;
              }
              return bslRes;
            });
            if (baselineEngineRef.current) {
              baselineEngineRef.current.setBaseline(bslRes);
            }
          }
        }
      } catch {
        // silent catch
      }
    }

    loadLatest();
    const interval = setInterval(loadLatest, 4000);
    return () => {
      isSubscribed = false;
      clearInterval(interval);
    };
  }, [currentUser]);

  // Restore Active User Session & Baseline from SQLite Backend / Local Storage
  useEffect(() => {
    async function initAuth() {
      const user = await apiService.restoreSession();
      if (user) {
        setCurrentUser(user);
      }
      const fetchedBaseline = await apiService.fetchUserBaseline(user?.id);
      if (fetchedBaseline) {
        setUserBaseline(fetchedBaseline);
        if (baselineEngineRef.current) {
          baselineEngineRef.current.setBaseline(fetchedBaseline);
        }
      }
    }

    initAuth();
  }, []);

  // Initialize Telemetry Stream (Web Serial ESP32 hardware connector)
  useEffect(() => {
    let lastPersistTime = 0;

    const stream = new TelemetryStream(
      (reading) => {
        const now = new Date();
        const istTime = reading.time_ist || formatISTTime(now);
        const istDateTime = reading.timestamp_ist || formatISTDateTime(now);
        const hwConnAt = reading.hardware_connected_at || formatISTDateTime(now);
        const hwConnTime = reading.hardware_connected_time || formatISTTime(now);

        setTelemetry(prev => ({
          ...prev,
          ...reading,
          isHardware: true,
          timestamp: istTime,
          timestamp_ist: istDateTime,
          hardwareConnectedAt: prev.hardwareConnectedAt || hwConnAt,
          hardwareConnectedTime: prev.hardwareConnectedTime || hwConnTime
        }));

        // Throttled persistence of stabilized hardware readings to SQLite (prevents noisy PPG artifact rows)
        const nowMs = Date.now();
        const hrToSave = reading.stableHeartRate ?? reading.heartRate;
        if (reading.fingerDetected && hrToSave && hrToSave >= 42 && (nowMs - lastPersistTime > 3500)) {
          lastPersistTime = nowMs;
          apiService.saveReading({
            ...reading,
            heart_rate: hrToSave,
            heartRate: hrToSave,
            bpm: hrToSave,
            timestamp_ist: istDateTime,
            hardware_connected_at: hwConnAt
          }).catch((e) => console.warn("Auto-persist reading failed:", e));
        }
      },
      (stateObj) => {
        if (stateObj.isHardwareConnected) {
          setTelemetry(prev => ({
            ...prev,
            isHardware: true,
            connectionType: stateObj.connectionType || prev.connectionType || 'serial',
            hardwareConnectedAt: stateObj.hardwareConnectedAt || prev.hardwareConnectedAt || formatISTDateTime(new Date()),
            hardwareConnectedTime: stateObj.hardwareConnectedTime || prev.hardwareConnectedTime || formatISTTime(new Date())
          }));
        } else {
          setTelemetry(prev => ({
            ...prev,
            heartRate: null,
            spo2: null,
            temperature: null,
            hasTemperatureSensor: false,
            accel: { x: 0.0, y: 0.0, z: 1.0 },
            accelMagnitude: 1.0,
            isMoving: false,
            fingerDetected: false,
            isHardware: false,
            connectionType: null,
            hardwareConnectedAt: null,
            hardwareConnectedTime: null
          }));
        }
      }
    );

    telemetryStreamRef.current = stream;
    stream.start();

    return () => {
      stream.stop();
    };
  }, []);

  // Check if first-time user needs Observation Mode modal onboarding
  useEffect(() => {
    if (currentUser && !currentUser.isGuest) {
      const obsSeen = localStorage.getItem(`awen_obs_modal_${currentUser.id}`);
      if (!obsSeen && currentUser.observation_mode) {
        setIsObsModalOpen(true);
      }
    }
  }, [currentUser]);

  // Compute baseline evaluation & Centralized AWEN State Engine via Unified Pipeline (with EMA Stress Stabilization)
  useEffect(() => {
    let isMounted = true;
    async function runAnalysis() {
      if (baselineEngineRef.current) {
        const analysisTelemetry = telemetry?.fingerDetected && telemetry?.stableHeartRate
          ? { ...telemetry, heartRate: telemetry.stableHeartRate, heart_rate: telemetry.stableHeartRate, bpm: telemetry.stableHeartRate }
          : telemetry;
        const evalResult = await apiService.analyzeTelemetry(analysisTelemetry, baselineEngineRef.current, userBaseline);
        if (!isMounted) return;

        // Compute AWEN State Engine Object (LEARNING, BALANCED, ACTIVE, WATCHFUL, WIND_DOWN)
        const effectiveHr = analysisTelemetry?.heartRate || baselineEngineRef.current.baseline.restingHr;
        const derivedActivity = analysisTelemetry?.isMoving ? "Walking" : (analysisTelemetry?.activity || "Resting");
        const computedState = stateEngine.evaluateState({
          observationMode: currentUser?.observation_mode || false,
          daysObserved: currentUser?.observation_day || 5,
          heartRate: effectiveHr,
          baselineHeartRate: baselineEngineRef.current.baseline.restingHr,
          activityState: derivedActivity,
          isNightMode: false
        });

        setAwenState(prevState => {
          if (prevState && prevState.wellnessState === computedState.wellnessState && prevState.auraColor === computedState.auraColor) {
            return prevState;
          }
          return computedState;
        });

        if (evalResult) {
          if (computedState.wellnessState === AWEN_STATES.LEARNING) {
            evalResult.emotionalState = "thinking";
          } else if (computedState.wellnessState === AWEN_STATES.WIND_DOWN) {
            evalResult.emotionalState = "sleeping";
          } else if (computedState.wellnessState === AWEN_STATES.ACTIVE) {
            evalResult.emotionalState = "celebrating";
          } else if (computedState.wellnessState === AWEN_STATES.WATCHFUL) {
            evalResult.emotionalState = "concerned";
          } else {
            evalResult.emotionalState = "happy";
          }

          // Smooth Stress Score with EMA + Hysteresis so single-second jitter does not bounce score
          if (evalResult.stressIndicator && evalResult.stressIndicator.score != null) {
            const rawScore = Number(evalResult.stressIndicator.score);
            const prev = stableStressRef.current;
            let smoothedScore = rawScore;
            if (prev.score != null && (Date.now() - prev.updatedAt < 15000)) {
              smoothedScore = Math.round(prev.score * 0.65 + rawScore * 0.35);
            }
            // Hysteresis around 40 and 70 thresholds (±2 pts deadband)
            let stableStatus = evalResult.stressIndicator.status;
            if (prev.status === 'LOW' && smoothedScore < 43) stableStatus = 'LOW';
            else if (prev.status === 'ELEVATED' && smoothedScore >= 38 && smoothedScore < 73) stableStatus = 'ELEVATED';
            else if (prev.status === 'POSSIBLE STRESS' && smoothedScore >= 67) stableStatus = 'POSSIBLE STRESS';
            else if (smoothedScore >= 70) stableStatus = 'POSSIBLE STRESS';
            else if (smoothedScore >= 40) stableStatus = 'ELEVATED';
            else stableStatus = 'LOW';

            evalResult.stressIndicator = {
              ...evalResult.stressIndicator,
              score: smoothedScore,
              status: stableStatus
            };
            stableStressRef.current = {
              score: smoothedScore,
              status: stableStatus,
              updatedAt: Date.now(),
              evaluation: evalResult
            };
          } else if (
            telemetry?.isHardware &&
            stableStressRef.current.evaluation &&
            (Date.now() - stableStressRef.current.updatedAt < 8000)
          ) {
            // 8-second grace hold if optical PPG briefly loses finger contact for 1-2s
            evalResult.stressIndicator = stableStressRef.current.evaluation.stressIndicator;
          }

          setEvaluation(evalResult);
        }
      }
    }

    runAnalysis();
    return () => { isMounted = false; };
  }, [telemetry, currentUser, userBaseline]);

  const handleSelectActivity = (activity) => {
    if (telemetryStreamRef.current) {
      telemetryStreamRef.current.setActivity(activity);
    }
  };

  const handleSelectMood = (mood) => {
    if (telemetryStreamRef.current) {
      telemetryStreamRef.current.setMood(mood);
    }
  };

  const handleToggleObservation = async (enable) => {
    if (currentUser) {
      const updated = { ...currentUser, observation_mode: enable, observation_day: enable ? 1 : 5 };
      setCurrentUser(updated);
      apiService.saveLocalSession(updated);
      if (!currentUser.isGuest) {
        await apiService.updateProfileObservationMode(currentUser.id, enable);
      }
    }
  };

  const handleLogout = async () => {
    await apiService.logout();
    setCurrentUser(null);
    setCareSchedules([]);
    setCareLogs([]);
    setCareInsights(null);
    setActiveCareReminder(null);
    setActiveTab('home');
    window.scrollTo({ top: 0, behavior: 'instant' });
  };

  const handleAuthSuccess = (user) => {
    setCurrentUser(user);
    setIsAuthOpen(false);
  };

  const handleOpenTalk = () => {
    setPreviousTab(activeTab === 'talk' ? 'home' : activeTab);
    setActiveTab('talk');
  };

  const handleBackFromTalk = () => {
    setActiveTab(previousTab || 'home');
  };

  const handleNavigate = (tab) => {
    if (tab === 'settings-about') {
      setSettingsSubTab('about');
      setActiveTab('settings');
    } else {
      setActiveTab(tab);
    }
  };

  // If user is unauthenticated, render the Landing Page
  if (!currentUser) {
    return (
      <>
        <LandingPage 
          onGetStarted={() => setIsAuthOpen(true)}
          onOpenAuth={() => setIsAuthOpen(true)}
          onTryDemo={() => setIsAuthOpen(true)}
          onStartDemo={() => setIsAuthOpen(true)}
        />

        <AuthModal 
          isOpen={isAuthOpen}
          onClose={() => setIsAuthOpen(false)}
          onAuthSuccess={handleAuthSuccess}
        />
      </>
    );
  }

  // Navigation Items Definition (7 Editorial Buttons)
  const NAV_ITEMS = [
    { id: 'home', num: '01', label: 'Home', icon: Home, isAction: false },
    { id: 'today', num: '02', label: 'Today', icon: Sun, isAction: false },
    { id: 'journey', num: '03', label: 'Journey', icon: Compass, isAction: false },
    { id: 'insights', num: '04', label: 'Insights', icon: BarChart3, isAction: false },
    { id: 'talk', num: '05', label: 'AI Companion', icon: Bot, isAction: false },
    { id: 'reports', num: '06', label: 'Reports', icon: FileText, isAction: true, onClick: () => setIsReportModalOpen(true) },
    { id: 'settings', num: '07', label: 'Settings', icon: Settings, isAction: false },
  ];

  // Screen Title for Breadcrumb Header
  const getScreenTitle = () => {
    switch (activeTab) {
      case 'home': return '01 / Executive Overview';
      case 'today': return '02 / Daily Chronology & Recovery';
      case 'journey': return '03 / 7-Day Baseline Evolution';
      case 'insights': return '04 / Comparative Analytics & Dispersion';
      case 'talk': return '05 / AI Wellness Companion';
      case 'recovery': return 'Calm / Recovery Hub';
      case 'settings': return '07 / System Preferences & Hardware';
      case 'you': return 'Profile / Personal Baseline Corridor';
      default: return 'AWEN Dashboard';
    }
  };

  const confidenceState = currentUser?.baseline_confidence || baselineEngineRef.current?.baseline?.confidence || 'Stable baseline';

  return (
    <div 
      className="min-h-[100dvh] w-full flex font-sans relative antialiased"
      style={{ backgroundColor: 'var(--bg-base)', color: 'var(--text-primary)' }}
    >
      
      {/* ── DESKTOP LEFT SIDEBAR NAVIGATION (w-56 lg:w-60, hidden md:flex) ── */}
      <aside className="hidden md:flex flex-col justify-between w-56 lg:w-60 shrink-0 border-r-2 border-[var(--border-strong)] bg-[var(--surface-primary)] h-screen sticky top-0 z-30 select-none">
        
        {/* Zone 1: Brand Nexus */}
        <div className="px-4 py-3 border-b-2 border-[var(--border-strong)] space-y-0.5 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="text-lg text-[var(--accent-green-dark)] font-mono animate-pulse">✦</span>
            <span className="font-heading text-xl font-bold tracking-wider uppercase text-[var(--text-primary)]">
              AWEN
            </span>
          </div>
          <p className="text-[10px] font-mono uppercase tracking-widest text-[var(--text-secondary)] font-bold">
            Physiological Baseline
          </p>
        </div>

        {/* Zone 2: Navigation Stack (7 Editorial Buttons) */}
        <nav className="flex-1 py-2.5 px-3 space-y-1 overflow-y-auto min-h-0" aria-label="Desktop Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;

            return (
              <button
                key={item.id}
                onClick={() => {
                  if (item.isAction && item.onClick) {
                    item.onClick();
                  } else {
                    setActiveTab(item.id);
                  }
                }}
                className={`w-full flex items-center justify-between px-3 py-2 text-xs font-bold transition-all border-2 ${
                  isActive
                    ? 'bg-[var(--text-primary)] text-[var(--bg-base)] border-[var(--border-strong)] shadow-[2px_2px_0px_#111]'
                    : 'bg-transparent border-transparent text-[var(--text-secondary)] hover:bg-[var(--surface-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <div className="flex items-center gap-2.5 truncate">
                  <span className={`text-[10px] font-mono opacity-60 ${isActive ? 'text-[var(--accent-green)]' : ''}`}>
                    {item.num}
                  </span>
                  <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-[var(--accent-green)]' : ''}`} />
                  <span className="truncate">{item.label}</span>
                </div>
                {isActive && (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--accent-green)] shrink-0" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: System Status & Philosophy Block */}
        <div className="p-3 border-t-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] space-y-2 shrink-0">
          <div className="space-y-1">
            <span className="text-[9px] font-mono uppercase tracking-wider text-[var(--text-secondary)] font-bold block">
              Confidence Tier
            </span>
            <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--text-primary)]">
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-green-dark)] shrink-0" />
              <span className="truncate">{confidenceState}</span>
            </div>
          </div>

          <button
            onClick={() => setIsIoTModalOpen(true)}
            className={`w-full text-left p-2 border border-2 text-[10px] font-mono font-bold flex items-center gap-2 transition-all ${
              telemetry.isHardware
                ? 'bg-[var(--accent-green-bg)] text-[var(--accent-green-dark)] border-[var(--accent-green-dark)]'
                : 'bg-red-50 text-red-700 border-red-600 shadow-[1px_1px_0px_#dc2626] hover:bg-red-100'
            }`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${telemetry.isHardware ? 'bg-[var(--accent-green-dark)] animate-pulse' : 'bg-red-600'}`} />
            <span className="truncate">{telemetry.isHardware ? 'ESP32: Connected' : 'ESP32: Disconnected'}</span>
          </button>

          <p className="text-[9px] text-[var(--text-secondary)] leading-relaxed italic border-t border-[var(--border-light)] pt-1.5">
            "Compares against your personal normal, not generic medical thresholds."
          </p>
        </div>

      </aside>

      {/* ── MAIN VIEWPORT (Header + Content) ── */}
      <div className="flex-1 flex flex-col min-w-0 min-h-screen">
        
        {/* ── TOP GLOBAL HEADER ROW (Adapts cleanly to active tab & viewport width) ── */}
        <header className="sticky top-0 z-40 w-full bg-[var(--bg-base)] border-b-2 border-[var(--border-strong)] pt-safe">
          <div className="w-full px-3 sm:px-6 py-2.5 flex items-center justify-between gap-2 sm:gap-3">
            
            {/* Left: Contextual Back / Mobile Brand + Tab-Adaptive Breadcrumb */}
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
              {activeTab === 'talk' ? (
                <button
                  onClick={handleBackFromTalk}
                  className="neo-btn px-2.5 py-1.5 text-xs flex items-center gap-1.5 shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span className="hidden sm:inline">Back</span>
                </button>
              ) : (
                <div className="md:hidden flex items-center gap-2 px-2.5 py-1 bg-[var(--text-primary)] text-[var(--bg-base)] border-2 border-[var(--border-strong)] rounded-sm shadow-[2px_2px_0px_#111] shrink-0">
                  <span className="text-xs font-mono text-[var(--accent-green)]">✦</span>
                  <span className="font-heading font-bold text-xs tracking-widest uppercase">AWEN</span>
                </div>
              )}

              {/* Adaptive Tab Title Pill */}
              <div className="hidden sm:flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 text-[10px] font-mono font-bold uppercase bg-[var(--surface-secondary)] border border-[var(--border-strong)] text-[var(--text-primary)] shrink-0">
                  {activeTab === 'you' ? 'PROFILE' : activeTab.toUpperCase()}
                </span>
                <span className="text-xs font-mono font-bold uppercase tracking-wider text-[var(--text-secondary)] truncate">
                  {getScreenTitle().replace(/^[^/]+\/\s*/, '')}
                </span>
              </div>
            </div>

            {/* Center: Responsive Command Palette Trigger (compact icon on narrow viewports, full bar on lg+) */}
            <button
              onClick={() => setIsCommandPaletteOpen(true)}
              className="hidden lg:flex items-center gap-2 px-3 py-1.5 bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all text-xs font-medium text-[var(--text-secondary)] w-48 xl:w-64 shrink-0"
              title="Search features or jump to tab (Ctrl + K)"
            >
              <Search className="w-3.5 h-3.5 text-[var(--text-primary)] shrink-0" />
              <span className="truncate">Search features...</span>
              <kbd className="ml-auto px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase bg-[var(--surface-secondary)] border border-[var(--border-strong)] shadow-[1px_1px_0px_#111] shrink-0">
                Ctrl K
              </kbd>
            </button>
            <button
              onClick={() => setIsCommandPaletteOpen(true)}
              className="lg:hidden p-2 bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all shrink-0"
              title="Search features or jump to tab (Ctrl + K)"
              aria-label="Open Command Palette"
            >
              <Search className="w-4 h-4 text-[var(--text-primary)]" />
            </button>

            {/* Right: Contextual Tab Action + Hardware Status + Care + Notifications + Profile */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              
              {/* Tab-Adaptive Quick Action: Recovery Hub shortcut (highlighted when stress >= 40) */}
              {activeTab !== 'recovery' && (
                <button
                  onClick={() => setActiveTab('recovery')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-bold uppercase border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all shrink-0 ${
                    (evaluation?.stressIndicator?.score >= 40 || backendStress?.score >= 40)
                      ? 'bg-amber-200 hover:bg-amber-300 text-amber-950'
                      : 'bg-[var(--surface-secondary)] hover:bg-[var(--accent-green-bg)] text-[var(--text-primary)]'
                  }`}
                  title="Open Calm Recovery Hub (Guided Exercises & Context Check-in)"
                >
                  <Wind className="w-3.5 h-3.5 text-[var(--accent-green-dark)]" />
                  <span className="hidden md:inline">Recovery</span>
                </button>
              )}

              {/* Tab-Adaptive Quick Action: Show Report CTA on Journey/Insights */}
              {(activeTab === 'journey' || activeTab === 'insights') && (
                <button
                  onClick={() => setIsReportModalOpen(true)}
                  className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-bold uppercase bg-[var(--surface-secondary)] hover:bg-[var(--accent-green-bg)] text-[var(--text-primary)] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all"
                  title="Generate Wellness Report"
                >
                  <FileText className="w-3.5 h-3.5 text-[var(--accent-green-dark)]" />
                  <span>Report</span>
                </button>
              )}

              {/* Hardware Status Pill */}
              <button
                onClick={() => setIsIoTModalOpen(true)}
                className={`text-[10px] font-mono font-bold px-2 sm:px-2.5 py-1.5 border-2 rounded-sm shrink-0 inline-flex items-center gap-1.5 uppercase tracking-wider transition-all ${
                  telemetry.isHardware
                    ? 'bg-[var(--accent-green)] text-[var(--text-primary)] border-[var(--border-strong)]'
                    : 'bg-red-50 text-red-700 border-red-600 shadow-[1px_1px_0px_#dc2626] hover:bg-red-100'
                }`}
                title="Click to pair ESP32 hardware via USB / Wi-Fi"
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${telemetry.isHardware ? 'bg-black' : 'bg-red-600 animate-pulse'}`} />
                <span className="hidden xl:inline">{telemetry.isHardware ? 'ESP32: Connected' : 'ESP32: Disconnected'}</span>
                <span className="xl:hidden">{telemetry.isHardware ? 'ESP32' : 'Offline'}</span>
              </button>

              {/* Care & Medicine Schedule Button */}
              <button
                onClick={() => setIsCareModalOpen(true)}
                className="flex items-center gap-1.5 px-2.5 py-1.5 neo-surface hover:bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all relative"
                title="Care & Medicine Reminders"
                aria-label="Open Care and Medicine Reminders"
              >
                <Pill className="w-4 h-4 text-[var(--accent-green-dark)]" />
                <span className="hidden md:inline text-[11px] font-bold text-[var(--text-primary)]">
                  {careSchedules.find(s => s.enabled)?.schedule_time || 'Care'}
                </span>
                {careSchedules.some(s => s.enabled) && (
                  <span className="w-2 h-2 bg-[var(--accent-green)] border border-[var(--border-strong)] rounded-full" />
                )}
              </button>

              {/* Notification Bell Dropdown Container */}
              <div className="relative">
                <button
                  onClick={() => setIsNotificationOpen(prev => !prev)}
                  className="p-2 neo-surface hover:bg-[var(--surface-secondary)] border border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all relative"
                  title="Notifications"
                  aria-label="Toggle Notifications"
                >
                  <Bell className="w-4 h-4 text-[var(--text-primary)]" />
                  <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-[var(--accent-green)] border border-[var(--border-strong)] rounded-full" />
                </button>

                <NotificationCenter 
                  isOpen={isNotificationOpen}
                  onClose={() => setIsNotificationOpen(false)}
                  onNavigate={(tab) => {
                    handleNavigate(tab);
                    setIsNotificationOpen(false);
                  }}
                />
              </div>

              {/* User Profile Dropdown Container */}
              <div className="relative">
                <button
                  onClick={() => setIsProfileDropdownOpen(prev => !prev)}
                  className="neo-btn px-2.5 py-1.5 text-xs flex items-center gap-1.5"
                >
                  <div className="w-5 h-5 rounded-full bg-[var(--text-primary)] text-[var(--bg-base)] flex items-center justify-center font-bold text-[10px]">
                    {currentUser?.name ? currentUser.name.charAt(0).toUpperCase() : 'U'}
                  </div>
                  <span className="hidden sm:inline max-w-[100px] truncate font-bold">
                    {currentUser?.name?.split(' ')[0] || 'Profile'}
                  </span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>

                {isProfileDropdownOpen && (
                  <div className="absolute right-0 top-11 z-50 w-52 neo-surface border-2 border-[var(--border-strong)] bg-[var(--surface-primary)] shadow-[4px_4px_0px_#111] animate-fadeIn text-left divide-y divide-[var(--border-light)] text-xs">
                    <div className="p-3 space-y-0.5 bg-[var(--surface-secondary)]">
                      <span className="font-bold text-[var(--text-primary)] block truncate">
                        {currentUser?.name || 'Local User'}
                      </span>
                      <span className="text-[10px] font-mono text-[var(--text-secondary)] block truncate">
                        {currentUser?.email || 'guest@awen.local'}
                      </span>
                    </div>

                    <div className="p-1 space-y-0.5">
                      <button
                        onClick={() => { setActiveTab('you'); setIsProfileDropdownOpen(false); }}
                        className="w-full px-3 py-2 text-left font-semibold hover:bg-[var(--surface-secondary)] flex items-center gap-2"
                      >
                        <User className="w-3.5 h-3.5" />
                        <span>Profile & Baseline</span>
                      </button>
                      <button
                        onClick={() => { setActiveTab('settings'); setIsProfileDropdownOpen(false); }}
                        className="w-full px-3 py-2 text-left font-semibold hover:bg-[var(--surface-secondary)] flex items-center gap-2"
                      >
                        <Settings className="w-3.5 h-3.5" />
                        <span>System Preferences</span>
                      </button>
                      <button
                        onClick={() => { setIsReportModalOpen(true); setIsProfileDropdownOpen(false); }}
                        className="w-full px-3 py-2 text-left font-semibold hover:bg-[var(--surface-secondary)] flex items-center gap-2"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>Clinical Health Report</span>
                      </button>
                      <button
                        onClick={() => { setIsIoTModalOpen(true); setIsProfileDropdownOpen(false); }}
                        className="w-full px-3 py-2 text-left font-semibold hover:bg-[var(--surface-secondary)] flex items-center gap-2"
                      >
                        <Cpu className="w-3.5 h-3.5" />
                        <span>Pair ESP32 Hardware</span>
                      </button>
                      <button
                        onClick={() => { handleNavigate('settings-about'); setIsProfileDropdownOpen(false); }}
                        className="w-full px-3 py-2 text-left font-semibold hover:bg-[var(--surface-secondary)] flex items-center gap-2"
                      >
                        <Cpu className="w-3.5 h-3.5 text-[var(--accent-green-dark)]" />
                        <span>About: Hardware Suite</span>
                      </button>
                      <button
                        onClick={() => { setIsPrivacyModalOpen(true); setIsProfileDropdownOpen(false); }}
                        className="w-full px-3 py-2 text-left font-semibold hover:bg-[var(--surface-secondary)] flex items-center gap-2"
                      >
                        <Shield className="w-3.5 h-3.5 text-[var(--accent-green-dark)]" />
                        <span>Privacy &amp; Data Note</span>
                      </button>
                    </div>

                    <div className="p-1">
                      <button
                        onClick={() => { handleLogout(); setIsProfileDropdownOpen(false); }}
                        className="w-full px-3 py-2 text-left font-semibold text-red-600 hover:bg-red-50 flex items-center gap-2"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Sign Out</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

            </div>

          </div>
        </header>

        {/* ── SCREEN ROUTING VIEWPORT ── */}
        <main className="flex-1 w-full flex flex-col min-h-0 pb-28 md:pb-8">
          
          {/* TAB 01: HOME (Executive Overview) */}
          {activeTab === 'home' && (
            <HomeScreen
              telemetry={telemetry}
              latestReading={latestReading}
              evaluation={evaluation}
              awenState={awenState}
              backendStress={backendStress}
              baselineData={baselineEngineRef.current?.baseline}
              currentUser={currentUser}
              telemetryStream={telemetryStreamRef.current}
              onOpenTalk={handleOpenTalk}
              onOpenHardware={() => setIsIoTModalOpen(true)}
              onNavigate={(tab) => setActiveTab(tab)}
              onSelectActivity={handleSelectActivity}
              onSelectMood={handleSelectMood}
              onOpenPrivacyModal={() => setIsPrivacyModalOpen(true)}
            />
          )}

          {/* TAB 02: TODAY (Chronology & Recovery) */}
          {activeTab === 'today' && (
            <TodayScreen 
              telemetry={telemetry}
              latestReading={latestReading}
              evaluation={evaluation}
              awenState={awenState}
              backendStress={backendStress}
              onSelectActivity={handleSelectActivity}
              onSelectMood={handleSelectMood}
              onOpenTalk={handleOpenTalk}
              onOpenInsights={() => setActiveTab('insights')}
              onOpenJourney={() => setActiveTab('journey')}
              isNightMode={false}
              currentUser={currentUser}
              baselineData={baselineEngineRef.current?.baseline}
              telemetryStream={telemetryStreamRef.current}
              careSchedules={careSchedules}
              careLogs={careLogs}
              onOpenCareModal={() => setIsCareModalOpen(true)}
              onCareTaken={handleCareTaken}
              onCareSnooze={handleCareSnooze}
              onCheckinSaved={async () => {
                const updatedStress = await apiService.getStressIndicator();
                if (updatedStress) setBackendStress(updatedStress);
              }}
            />
          )}

          {/* TAB 03: JOURNEY (7-Day Baseline Evolution) */}
          {activeTab === 'journey' && (
            <JourneyScreen 
              baselineData={baselineEngineRef.current?.baseline}
              evaluation={evaluation}
              currentUser={currentUser}
            />
          )}

          {/* TAB 04: INSIGHTS (Comparative Analytics & Dispersion) */}
          {activeTab === 'insights' && (
            <InsightsScreen
              baselineData={baselineEngineRef.current?.baseline}
              evaluation={evaluation}
              currentUser={currentUser}
              telemetry={telemetry}
            />
          )}

          {/* TAB 05: TALK (AI Companion) */}
          {activeTab === 'talk' && (
            <TalkScreen 
              telemetry={telemetry}
              evaluation={evaluation}
              currentUser={currentUser}
              baselineData={baselineEngineRef.current?.baseline}
              onOpenJourney={() => setActiveTab('journey')}
              onOpenBaseline={() => setActiveTab('you')}
              onOpenRecoveryHub={() => setActiveTab('recovery')}
              onBack={handleBackFromTalk}
            />
          )}

          {/* CALM RECOVERY HUB (Interactive Action Workspace when elevated or opened manually) */}
          {activeTab === 'recovery' && (
            <RecoveryHubScreen
              telemetry={telemetry}
              latestReading={latestReading}
              evaluation={evaluation}
              backendStress={backendStress}
              baselineData={baselineEngineRef.current?.baseline}
              telemetryStream={telemetryStreamRef.current}
              currentUser={currentUser}
              onBack={() => setActiveTab('home')}
              onOpenTalk={() => setActiveTab('talk')}
              onOpenCareModal={() => setIsCareModalOpen(true)}
              onResetLogged={() => refreshCareData()}
              onContextSaved={async () => {
                const updatedStress = await apiService.getStressIndicator();
                if (updatedStress) setBackendStress(updatedStress);
              }}
            />
          )}

          {/* TAB 07: SETTINGS & PREFERENCES */}
          {activeTab === 'settings' && (
            <SettingsScreen
              currentUser={currentUser}
              onLogout={handleLogout}
              onOpenAuth={() => setIsAuthOpen(true)}
              onToggleObservation={handleToggleObservation}
              baselineData={baselineEngineRef.current?.baseline}
              telemetryStream={telemetryStreamRef.current}
              telemetry={telemetry}
              onUpdateUserBaseline={(newB) => {
                setUserBaseline(newB);
                if (baselineEngineRef.current) {
                  baselineEngineRef.current.setBaseline(newB);
                }
              }}
              onOpenReportModal={() => setIsReportModalOpen(true)}
              onOpenIoTModal={() => setIsIoTModalOpen(true)}
              initialSubTab={settingsSubTab}
            />
          )}

          {/* TAB: YOU (Baseline Profile Detail) */}
          {activeTab === 'you' && (
            <YouScreen 
              currentUser={currentUser}
              onLogout={handleLogout}
              onOpenAuth={() => setIsAuthOpen(true)}
              onToggleObservation={handleToggleObservation}
              onProfileUpdated={(updated) => {
                setCurrentUser(updated);
                apiService.saveLocalSession(updated);
              }}
              baselineData={baselineEngineRef.current?.baseline}
              telemetryStream={telemetryStreamRef.current}
              telemetry={telemetry}
              onUpdateUserBaseline={(newB) => {
                setUserBaseline(newB);
                if (baselineEngineRef.current) {
                  baselineEngineRef.current.setBaseline(newB);
                }
              }}
            />
          )}

        </main>

      </div>

      {/* ── MOBILE BOTTOM NAVIGATION (md:hidden) ── */}
      <BottomNav 
        activeTab={activeTab}
        setActiveTab={setActiveTab}
      />

      {/* ── REAL-TIME ABNORMAL READING NOTIFICATION POPUP ── */}
      <AbnormalReadingPopup
        telemetry={telemetry}
        baselineData={baselineEngineRef.current?.baseline}
        latestReading={latestReading}
        onOpenTalk={handleOpenTalk}
        onOpenBreathing={() => setIsBreathingOpen(true)}
        onOpenRecoveryHub={() => setActiveTab('recovery')}
        onNavigate={(tab) => setActiveTab(tab)}
      />

      <BreathingModal
        isOpen={isBreathingOpen}
        onClose={() => setIsBreathingOpen(false)}
        currentHr={telemetry?.stableHeartRate ?? telemetry?.heartRate ?? latestReading?.bpm ?? null}
        onCompleteSession={async ({ preHr, cyclesCompleted }) => {
          await apiService.logCareAction({
            schedule_id: null,
            title: '4-7-8 Breathing Reset',
            status: 'breathing',
            scheduled_for: '',
            note: `Completed ${cyclesCompleted} cycle(s) for calm reset`,
            hr_at_action: preHr
          });
          await refreshCareData();
        }}
      />

      <CareScheduleModal
        isOpen={isCareModalOpen}
        onClose={() => setIsCareModalOpen(false)}
        schedules={careSchedules}
        careLogs={careLogs}
        insightsData={careInsights}
        familySettings={familySettings}
        familyEscalations={familyEscalations}
        onSaveFamilySettings={async (payload) => {
          await apiService.saveFamilySettings(payload);
          await refreshCareData();
        }}
        onTestEscalation={async (item) => {
          const res = await apiService.dispatchCareEscalation({
            schedule_id: item?.id && item.id !== 'demo_preview' ? item.id : null,
            title: item?.title || 'High-Priority Care Routine',
            reason: 'Live safety-net verification test (3 snoozes / 20m unconfirmed simulation)',
            heart_rate: telemetryRef.current?.heartRate ?? null,
            is_moving: Boolean(telemetryRef.current?.isMoving),
            force_demo: true
          });
          await refreshCareData();
          return res;
        }}
        onLoadFamilyPreview={(code) => apiService.getFamilyPublicSummary(code)}
        activeReminder={activeCareReminder}
        hwStatusText={careHwStatus}
        onTakenReminder={(item) => handleCareTaken(item)}
        onSnoozeReminder={(item) => handleCareSnooze(item)}
        onDismissReminder={() => setActiveCareReminder(null)}
        isHardwareConnected={Boolean(telemetry?.isHardware)}
        connectionType={telemetry?.connectionType}
        onCreateSchedule={async (payload) => {
          await apiService.createCareSchedule(payload);
          await refreshCareData();
        }}
        onToggleSchedule={async (id, enabled) => {
          await apiService.updateCareSchedule(id, { enabled });
          await refreshCareData();
        }}
        onDeleteSchedule={async (id) => {
          await apiService.deleteCareSchedule(id);
          await refreshCareData();
        }}
        onTestReminder={(item) => triggerCareAlert(item, { bypassMotion: true })}
      />

      <CareReminderPopup
        activeReminder={activeCareReminder}
        isModalOpen={isCareModalOpen}
        hwStatusText={careHwStatus}
        isVoiceMuted={isCareVoiceMuted}
        onToggleVoiceMute={() => {
          setIsCareVoiceMuted((prev) => {
            const next = !prev;
            try { localStorage.setItem('awen_care_voice_muted', String(next)); } catch {}
            return next;
          });
        }}
        onTaken={(item) => handleCareTaken(item)}
        onSnooze={(item) => handleCareSnooze(item)}
        onDismiss={() => setActiveCareReminder(null)}
      />

      {/* ── GLOBAL MODALS ── */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onNavigate={handleNavigate}
        onOpenHardware={() => setIsIoTModalOpen(true)}
        onOpenReport={() => setIsReportModalOpen(true)}
        onOpenPrivacy={() => setIsPrivacyModalOpen(true)}
        onOpenBreathing={() => setIsBreathingOpen(true)}
        onOpenCareSchedule={() => setIsCareModalOpen(true)}
        onOpenRecoveryHub={() => setActiveTab('recovery')}
      />

      <PrivacyModal
        isOpen={isPrivacyModalOpen}
        onClose={() => setIsPrivacyModalOpen(false)}
      />

      <HealthReportModal
        isOpen={isReportModalOpen}
        onClose={() => setIsReportModalOpen(false)}
        currentUser={currentUser}
        baselineData={baselineEngineRef.current?.baseline}
        telemetry={telemetry}
      />

      <IoTConfigModal
        isOpen={isIoTModalOpen}
        onClose={() => setIsIoTModalOpen(false)}
        telemetryStream={telemetryStreamRef.current}
        telemetry={telemetry}
      />

      <AuthModal 
        isOpen={isAuthOpen}
        onClose={() => setIsAuthOpen(false)}
        onAuthSuccess={handleAuthSuccess}
      />

      <ObservationModal 
        isOpen={isObsModalOpen}
        onClose={() => {
          setIsObsModalOpen(false);
          if (currentUser) {
            localStorage.setItem(`awen_obs_modal_${currentUser.id}`, 'true');
          }
        }}
        onStartObservation={() => {
          handleToggleObservation(true);
          setIsObsModalOpen(false);
          if (currentUser) {
            localStorage.setItem(`awen_obs_modal_${currentUser.id}`, 'true');
          }
        }}
        onSkipObservation={() => {
          handleToggleObservation(false);
          setIsObsModalOpen(false);
          if (currentUser) {
            localStorage.setItem(`awen_obs_modal_${currentUser.id}`, 'true');
          }
        }}
      />

    </div>
  );
}
