import React, { useState, useEffect, useRef } from 'react';
import {
  Wind, Heart, Activity, Thermometer, ArrowLeft, Play, Pause,
  CheckCircle2, Sparkles, Send, Bot, User, Pill, MessageSquare,
  Volume2, VolumeX, CloudRain, Radio, Check
} from 'lucide-react';
import { AwenSpirit } from './AwenSpirit';
import { AWEN_STATES } from '../services/stateEngine';
import { apiService } from '../services/apiService';
import { aiEngine } from '../services/aiEngine';

const EXERCISES = [
  {
    id: '478',
    label: '4-7-8 Calm Breath',
    subtitle: 'Slows rapid resting pulse cleanly',
    phases: [
      { name: 'Inhale', secs: 4, hint: 'Breathe in gently through your nose', pitch: [432, 528] },
      { name: 'Hold', secs: 7, hint: 'Let your shoulders drop smoothly', pitch: [528, 528] },
      { name: 'Exhale', secs: 8, hint: 'Long slow exhale through your mouth', pitch: [432, 349] }
    ]
  },
  {
    id: 'box',
    label: 'Box Reset (4-4-4-4)',
    subtitle: 'Steadies focus during exams or deadlines',
    phases: [
      { name: 'Inhale', secs: 4, hint: 'Steady fill', pitch: [432, 528] },
      { name: 'Hold', secs: 4, hint: 'Calm pause', pitch: [528, 528] },
      { name: 'Exhale', secs: 4, hint: 'Even release', pitch: [432, 349] },
      { name: 'Rest', secs: 4, hint: 'Quiet stillness', pitch: [349, 349] }
    ]
  },
  {
    id: 'desk',
    label: 'Desk & Eye Release',
    subtitle: 'Posture, jaw & hydration reset',
    phases: [
      { name: 'Release Shoulders', secs: 15, hint: 'Unclench your jaw, roll shoulders back smoothly', pitch: [440, 494] },
      { name: '20-20-20 Eye Rest', secs: 20, hint: 'Look 20 ft away from bright screens calmly', pitch: [494, 440] },
      { name: 'Hydration Sip', secs: 15, hint: 'Take a slow sip of water and soften your breath', pitch: [440, 396] }
    ]
  },
  {
    id: 'grounding',
    label: '5-4-3-2-1 Senses',
    subtitle: 'Interactive anxiety & overwhelm reset',
    isInteractive: true,
    steps: [
      { count: 5, label: 'Notice 5 things you can see around you right now' },
      { count: 4, label: 'Notice 4 textures you can feel (desk, fabric, feet on floor)' },
      { count: 3, label: 'Listen for 3 quiet background sounds near or far' },
      { count: 2, label: 'Notice 2 calm scents or clean air temperature' },
      { count: 1, label: 'Take 1 slow, unhurried breath and drop your shoulders' }
    ]
  }
];

const CONTEXT_CHIPS = [
  { id: 'caffeine', label: 'Caffeine / Coffee ☕', mood: 'Okay', activity: 'Caffeine', note: 'Had coffee or chai recently' },
  { id: 'poor_sleep', label: 'Poor Sleep 😴', mood: 'Okay', activity: 'Poor Sleep', note: 'Short or disrupted sleep last night' },
  { id: 'exam', label: 'Exam / Deadline 📚', mood: 'Difficult', activity: 'Studying', note: 'Preparing for exam or tight deadline' },
  { id: 'rushed', label: 'Just Sat Down 🪜', mood: 'Good', activity: 'Walking', note: 'Recently walked or climbed stairs before sitting' },
  { id: 'hydration', label: 'Need Water 💧', mood: 'Okay', activity: 'Resting', note: 'May be slightly dehydrated' },
  { id: 'unwell', label: 'Feeling Unwell 🤒', mood: 'Difficult', activity: 'Feeling Unwell', note: 'Low physical energy today' }
];

export const RecoveryHubScreen = ({
  telemetry,
  latestReading,
  evaluation,
  backendStress,
  baselineData,
  currentUser,
  telemetryStream,
  onBack,
  onOpenTalk,
  onOpenCareModal,
  onResetLogged,
  onContextSaved
}) => {
  const firstName = currentUser?.name?.split(' ')[0] || 'there';
  const restingHr = Number(baselineData?.restingHr || 64.0);
  const currentHrRaw =
    telemetry?.stableHeartRate ??
    telemetry?.heartRate ??
    latestReading?.bpm ??
    latestReading?.heart_rate ??
    null;
  const currentHr = currentHrRaw != null ? Number(currentHrRaw) : null;
  const stressObj = evaluation?.stressIndicator || backendStress || null;
  const accelMag = telemetry?.accelMagnitude != null ? Number(telemetry.accelMagnitude) : 1.0;

  // Before -> Now Live Settlement Tracking + Settled Milestone Guard
  const [startHr, setStartHr] = useState(currentHr);
  const [hrSamples, setHrSamples] = useState(() => (currentHr ? [currentHr] : []));
  const [selectedExId, setSelectedExId] = useState('478');
  const [phaseIdx, setPhaseIdx] = useState(0);
  const [timer, setTimer] = useState(EXERCISES[0].phases[0].secs);
  const [isRunning, setIsRunning] = useState(false); // Starts paused so user opts in cleanly
  const [cyclesDone, setCyclesDone] = useState(0);
  const [loggedMsg, setLoggedMsg] = useState('');

  // Interactive 5-4-3-2-1 Grounding Steps Completed
  const [groundingDone, setGroundingDone] = useState({});

  // Sensory Cues & Ambient Brown/Rain Soundscape + Optional ESP32 OLED Sync
  const [audioCueMode, setAudioCueMode] = useState('chime'); // 'off' | 'chime' | 'voice'
  const [ambientOn, setAmbientOn] = useState(false);
  const [espSyncOn, setEspSyncOn] = useState(false);
  const ambientCtxRef = useRef(null);
  const lastPhaseCueKeyRef = useRef('');
  const autoOutcomeLoggedRef = useRef(false);

  // Context Tag Feedback
  const [savedContextTag, setSavedContextTag] = useState('');

  // Pre-contexted Recovery Mini-Chat
  const [chatSessionId, setChatSessionId] = useState(null);
  const [chatMsgs, setChatMsgs] = useState(() => ([
    {
      id: 'rec-init',
      sender: 'awen',
      text: currentHr != null
        ? `Hey ${firstName}, your pulse is ${Math.round(currentHr)} BPM (${(currentHr - restingHr >= 0 ? '+' : '')}${(currentHr - restingHr).toFixed(1)} vs your ${restingHr.toFixed(1)} BPM quiet baseline). Start a reset on the left or tell me what triggered it.`
        : `Hey ${firstName}, welcome to your Calm Recovery Hub. Try any guided reset on the left or tell me how your body feels right now.`
    }
  ]));
  const [chatInput, setChatInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const chatScrollRef = useRef(null);

  const activeEx = EXERCISES.find(e => e.id === selectedExId) || EXERCISES[0];
  const isInteractiveEx = Boolean(activeEx.isInteractive);
  const activePhase = !isInteractiveEx ? (activeEx.phases[phaseIdx] || activeEx.phases[0]) : null;

  // Derived Settlement Metrics
  const settledDelta = (startHr != null && currentHr != null) ? Number((currentHr - startHr).toFixed(1)) : null;
  const distFromBaseline = currentHr != null ? Number((currentHr - restingHr).toFixed(1)) : null;
  const isSettled = Boolean(
    currentHr != null &&
    (currentHr <= restingHr + 3.0 || (settledDelta !== null && settledDelta <= -4.0))
  );

  // Play soft Web Audio bowl chime (+ optional calm voice cue) on phase changes
  const playPhaseCue = (phase) => {
    if (!phase || audioCueMode === 'off') return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        if (ctx.state === 'suspended') ctx.resume();
        const nowT = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const [f1, f2] = phase.pitch || [432, 528];
        osc.type = 'sine';
        osc.frequency.setValueAtTime(f1, nowT);
        osc.frequency.exponentialRampToValueAtTime(f2, nowT + 0.25);
        gain.gain.setValueAtTime(0.001, nowT);
        gain.gain.linearRampToValueAtTime(0.055, nowT + 0.05);
        gain.gain.exponentialRampToValueAtTime(0.0008, nowT + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(nowT);
        osc.stop(nowT + 0.6);
        setTimeout(() => ctx.close().catch(() => {}), 750);
      }
    } catch {}

    if (audioCueMode === 'voice' && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(phase.name);
        u.rate = 0.88;
        u.pitch = 0.96;
        u.volume = 0.8;
        window.speechSynthesis.speak(u);
      } catch {}
    }
  };

  // Pure Web Audio Brownian Soft Rain Soundscape (zero external files)
  useEffect(() => {
    if (!ambientOn) {
      if (ambientCtxRef.current) {
        ambientCtxRef.current.close().catch(() => {});
        ambientCtxRef.current = null;
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume();
      const bufferSize = ctx.sampleRate * 2;
      const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const output = noiseBuffer.getChannelData(0);
      let lastOut = 0.0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        output[i] = (lastOut + 0.02 * white) / 1.02;
        lastOut = output[i];
        output[i] *= 2.4;
      }

      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 380;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.045, ctx.currentTime + 0.8);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      source.start(0);
      ambientCtxRef.current = ctx;
    } catch {}

    return () => {
      if (ambientCtxRef.current) {
        ambientCtxRef.current.close().catch(() => {});
        ambientCtxRef.current = null;
      }
    };
  }, [ambientOn]);

  // Clean up speech + ESP32 OLED breath guide on unmount
  useEffect(() => {
    return () => {
      try { window.speechSynthesis?.cancel(); } catch {}
      telemetryStream?.sendBreathPhase?.('OFF');
    };
  }, [telemetryStream]);

  // Track Start HR & rolling settlement samples
  useEffect(() => {
    if (currentHr != null && currentHr > 0) {
      setStartHr(prev => (prev === null ? currentHr : prev));
      setHrSamples(prev => {
        if (prev.length >= 2 && Math.abs(prev[prev.length - 1] - currentHr) < 0.2) {
          return prev;
        }
        return [...prev.slice(-17), currentHr];
      });
    }
  }, [currentHr]);

  // Auto-log Before -> After Recovery Outcome to SQLite Today Chronology when HR meaningfully settles
  useEffect(() => {
    if (
      !autoOutcomeLoggedRef.current &&
      cyclesDone >= 1 &&
      startHr != null &&
      currentHr != null &&
      (startHr - currentHr) >= 4.0
    ) {
      autoOutcomeLoggedRef.current = true;
      const dropVal = (startHr - currentHr).toFixed(1);
      apiService.logCareAction({
        schedule_id: null,
        title: `Calm Recovery (${activeEx.label})`,
        status: 'breathing',
        scheduled_for: '',
        note: `Settled ${Math.round(startHr)} → ${Math.round(currentHr)} BPM (-${dropVal} BPM)`,
        hr_at_action: startHr
      }).then(() => {
        setLoggedMsg(`Recovery Outcome saved: Pulse settled ${Math.round(startHr)} → ${Math.round(currentHr)} BPM (-${dropVal} BPM).`);
        onResetLogged?.();
      }).catch(() => {});
    }
  }, [cyclesDone, startHr, currentHr, activeEx.label, onResetLogged]);

  // Trigger audio + optional ESP32 OLED phase sync when active phase transitions
  useEffect(() => {
    if (isInteractiveEx || !isRunning || !activePhase) {
      if (espSyncOn && (!isRunning || isInteractiveEx)) {
        telemetryStream?.sendBreathPhase?.('OFF');
      }
      return;
    }

    const cueKey = `${activeEx.id}_${phaseIdx}`;
    if (lastPhaseCueKeyRef.current !== cueKey) {
      lastPhaseCueKeyRef.current = cueKey;
      playPhaseCue(activePhase);
      if (espSyncOn) {
        telemetryStream?.sendBreathPhase?.(`${activePhase.name.toUpperCase()} ${activePhase.secs}s`);
      }
    }
  }, [isRunning, isInteractiveEx, activeEx.id, phaseIdx, activePhase, espSyncOn, audioCueMode, telemetryStream]);

  // Countdown timer loop for timed breathing/desk exercises
  useEffect(() => {
    if (isInteractiveEx || !isRunning) return;
    const interval = setInterval(() => {
      setTimer(prev => {
        if (prev > 1) return prev - 1;
        const nextPhaseIdx = (phaseIdx + 1) % activeEx.phases.length;
        if (nextPhaseIdx === 0) {
          setCyclesDone(c => c + 1);
        }
        setPhaseIdx(nextPhaseIdx);
        return activeEx.phases[nextPhaseIdx].secs;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [isRunning, isInteractiveEx, phaseIdx, activeEx]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMsgs, isSending]);

  const handleSelectExercise = (exId) => {
    const found = EXERCISES.find(e => e.id === exId) || EXERCISES[0];
    setSelectedExId(found.id);
    setPhaseIdx(0);
    setTimer(found.phases ? found.phases[0].secs : 0);
    setCyclesDone(0);
    setGroundingDone({});
    lastPhaseCueKeyRef.current = '';
    setIsRunning(!found.isInteractive);
    if (found.isInteractive && espSyncOn) {
      telemetryStream?.sendBreathPhase?.('OFF');
    }
  };

  const handleToggleGroundingStep = async (count) => {
    const next = { ...groundingDone, [count]: !groundingDone[count] };
    setGroundingDone(next);
    const doneCount = Object.values(next).filter(Boolean).length;
    if (doneCount === 5) {
      await apiService.logCareAction({
        schedule_id: null,
        title: '5-4-3-2-1 Grounding Reset',
        status: 'breathing',
        scheduled_for: '',
        note: `Completed all 5 sensory grounding steps${startHr != null && currentHr != null ? ` (${Math.round(startHr)} → ${Math.round(currentHr)} BPM)` : ''}`,
        hr_at_action: startHr ?? currentHr ?? null
      });
      setLoggedMsg('Completed 5-4-3-2-1 Grounding Reset — logged to Today Chronology.');
      onResetLogged?.();
    }
  };

  const handleLogReset = async () => {
    const logHr = startHr ?? currentHr ?? null;
    const outcomeNote = (startHr != null && currentHr != null)
      ? `Pulse ${Math.round(startHr)} → ${Math.round(currentHr)} BPM · Completed ${Math.max(1, cyclesDone)} cycle(s)`
      : `Completed ${Math.max(1, cyclesDone)} cycle(s) in Recovery Hub`;
    await apiService.logCareAction({
      schedule_id: null,
      title: activeEx.label,
      status: 'breathing',
      scheduled_for: '',
      note: outcomeNote,
      hr_at_action: logHr
    });
    setLoggedMsg(`Saved "${activeEx.label}" to Care & Today Chronology.`);
    onResetLogged?.();
  };

  const handleTagContext = async (chip) => {
    await apiService.saveCheckin({
      mood: chip.mood,
      activity: chip.activity,
      notes: chip.note
    });
    setSavedContextTag(chip.label);
    await onContextSaved?.();
  };

  const handleSendMiniChat = async (e, overrideText = null) => {
    e?.preventDefault();
    const text = (overrideText || chatInput).trim();
    if (!text || isSending) return;
    setChatMsgs(prev => [...prev, { id: `u_${Date.now()}`, sender: 'user', text }]);
    if (!overrideText) setChatInput('');
    setIsSending(true);
    try {
      const history = chatMsgs.slice(-8).map(m => ({
        role: m.sender === 'user' ? 'user' : 'model',
        content: m.text
      }));
      const res = await aiEngine.generateChatTurn(
        text,
        telemetry,
        { baseline: baselineData, user: currentUser },
        history,
        chatSessionId
      );
      if (res?.session_id) setChatSessionId(res.session_id);
      setChatMsgs(prev => [...prev, {
        id: `a_${Date.now()}`,
        sender: 'awen',
        text: res?.reply || "Take one slow breath — I'm right here with you."
      }]);
    } catch {
      setChatMsgs(prev => [...prev, {
        id: `a_${Date.now()}`,
        sender: 'awen',
        text: "I'm having trouble reaching the chat backend, try the guided reset on the left."
      }]);
    } finally {
      setIsSending(false);
    }
  };

  // Build Dual-Wave SVG Sparkline + Personal Baseline Dotted Target Line
  const allVals = [...hrSamples, restingHr];
  const minVal = Math.min(...allVals) - 4;
  const maxVal = Math.max(...allVals) + 4;
  const span = Math.max(10, maxVal - minVal);
  const toY = (v) => 46 - ((v - minVal) / span) * 38;
  const baselineY = toY(restingHr);
  const sparkPoints = hrSamples.map((val, idx) => {
    const x = hrSamples.length === 1 ? 120 : (idx / (hrSamples.length - 1)) * 240;
    return `${x.toFixed(1)},${toY(val).toFixed(1)}`;
  }).join(' ');

  // Map current guided phase cleanly onto AWEN Mascot breathing motion
  const breathPhaseKey = !isRunning
    ? 'idle'
    : activePhase?.name === 'Inhale'
      ? 'inhale'
      : activePhase?.name === 'Hold'
        ? 'hold'
        : activePhase?.name === 'Exhale'
          ? 'exhale'
          : activePhase?.name === 'Rest'
            ? 'rest'
            : 'idle';

  const mascotState = isRunning
    ? AWEN_STATES.BALANCED
    : stressObj?.status === 'HIGH' || stressObj?.status === 'MODERATE'
      ? AWEN_STATES.WATCHFUL
      : AWEN_STATES.BALANCED;

  return (
    <div className="w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-10 space-y-6 animate-fadeIn text-left">

      {/* ── TOP CONTEXT TRIGGER BANNER ── */}
      <div className="neo-surface p-5 sm:p-6 bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] shadow-[4px_4px_0px_#111] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-bold uppercase bg-[var(--surface-secondary)] hover:bg-white border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111]"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Dashboard</span>
            </button>
            <span className="px-2.5 py-1 text-[10px] font-mono font-bold uppercase bg-[var(--accent-green)] text-[#111] border-2 border-[var(--border-strong)]">
              Calm Recovery Hub
            </span>
            {stressObj?.status && stressObj.status !== 'STANDBY' && (
              <span className={`px-2.5 py-1 text-[10px] font-mono font-bold uppercase border-2 border-[var(--border-strong)] ${
                stressObj.status === 'LOW' ? 'bg-[var(--accent-green-bg)] text-[var(--accent-green-dark)]' : 'bg-amber-100 text-amber-950'
              }`}>
                {stressObj.status} {stressObj.score != null ? `(${stressObj.score}/100)` : ''}
              </span>
            )}
          </div>
          <h1 className="font-heading text-2xl sm:text-3xl font-extrabold text-[var(--text-primary)] tracking-tight">
            Guided Reset &amp; Body Context
          </h1>
          <p className="text-xs sm:text-sm font-medium text-[var(--text-secondary)]">
            Interactive non-clinical recovery tools with audio pacing, ambient calm noise, live baseline targeting, and root-cause calibration.
          </p>
        </div>

        {/* Live Telemetry Snapshot Pills */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3 shrink-0">
          <div className="p-2.5 border-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] text-center">
            <Heart className="w-3.5 h-3.5 text-red-600 mx-auto mb-0.5" />
            <span className="font-heading text-base font-extrabold block">{currentHr != null ? Math.round(currentHr) : '--'}</span>
            <span className="text-[9px] font-mono uppercase text-[var(--text-muted)] font-bold">BPM (Base {Math.round(restingHr)})</span>
          </div>
          <div className="p-2.5 border-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] text-center">
            <Activity className="w-3.5 h-3.5 text-indigo-600 mx-auto mb-0.5" />
            <span className="font-heading text-base font-extrabold block">{accelMag.toFixed(2)}g</span>
            <span className="text-[9px] font-mono uppercase text-[var(--text-muted)] font-bold">{telemetry?.isMoving ? 'Moving' : 'Stationary'}</span>
          </div>
          <div className="p-2.5 border-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] text-center">
            <Thermometer className="w-3.5 h-3.5 text-amber-600 mx-auto mb-0.5" />
            <span className="font-heading text-base font-extrabold block">{telemetry?.temperature != null ? `${telemetry.temperature}°` : '--'}</span>
            <span className="text-[9px] font-mono uppercase text-[var(--text-muted)] font-bold">Skin Temp</span>
          </div>
        </div>
      </div>

      {/* ── MAIN TWO-COLUMN WORKSPACE ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">

        {/* ── LEFT COLUMN (7 Cols): Exercises + Sensory Audio Controls + Dual Graph + Triggers ── */}
        <div className="lg:col-span-7 space-y-6">

          {/* 1. Interactive Guided Reset Card */}
          <div className="neo-surface p-5 sm:p-6 bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] shadow-[4px_4px_0px_#111] space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[var(--border-strong)] pb-3">
              <span className="font-heading text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-2">
                <Wind className="w-4 h-4 text-[var(--accent-green-dark)]" />
                <span>Guided Recovery Exercises</span>
              </span>

              {/* Sensory Audio + Rain + ESP32 OLED Toggles */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAudioCueMode(m => m === 'chime' ? 'voice' : m === 'voice' ? 'off' : 'chime')}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-[var(--border-strong)] ${
                    audioCueMode !== 'off' ? 'bg-[var(--accent-green-bg)] text-[#111]' : 'bg-[var(--surface-secondary)] text-[var(--text-muted)]'
                  }`}
                  title="Cycle eyes-closed phase cue: Chime -> Voice -> Off"
                >
                  {audioCueMode === 'off' ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                  <span>{audioCueMode === 'voice' ? 'Voice Cue' : audioCueMode === 'chime' ? 'Chime Cue' : 'Muted'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setAmbientOn(prev => !prev)}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-[var(--border-strong)] ${
                    ambientOn ? 'bg-[#111] text-[var(--accent-green)]' : 'bg-[var(--surface-secondary)] text-[var(--text-primary)]'
                  }`}
                  title="Synthesized soft calm rain noise (100% browser Web Audio)"
                >
                  <CloudRain className="w-3 h-3" />
                  <span>{ambientOn ? 'Rain ON' : 'Calm Rain'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !espSyncOn;
                    setEspSyncOn(next);
                    if (!next) telemetryStream?.sendBreathPhase?.('OFF');
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 text-[10px] font-bold uppercase border border-[var(--border-strong)] ${
                    espSyncOn ? 'bg-[var(--accent-green)] text-[#111]' : 'bg-[var(--surface-secondary)] text-[var(--text-muted)]'
                  }`}
                  title="Mirror breathing phase text onto ESP32 OLED cleanly"
                >
                  <Radio className="w-3 h-3" />
                  <span>{espSyncOn ? 'OLED Sync ON' : 'ESP32 Sync'}</span>
                </button>
              </div>
            </div>

            {/* Exercise Selector Tabs (4 Modes) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {EXERCISES.map((ex) => {
                const sel = ex.id === selectedExId;
                return (
                  <button
                    key={ex.id}
                    type="button"
                    onClick={() => handleSelectExercise(ex.id)}
                    className={`p-2.5 text-left border-2 transition-all ${
                      sel
                        ? 'bg-[#111] text-white border-[#111] shadow-[2px_2px_0px_var(--accent-green)]'
                        : 'bg-[var(--surface-secondary)] text-[var(--text-primary)] border-[var(--border-strong)] hover:bg-white'
                    }`}
                  >
                    <span className="text-xs font-bold block">{ex.label}</span>
                    <span className={`text-[10px] block mt-0.5 leading-tight ${sel ? 'text-neutral-300' : 'text-[var(--text-muted)]'}`}>
                      {ex.subtitle}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Active Mode Area: Interactive 5-4-3-2-1 OR Timed Aura Breath + Dual-Wave Target Graph */}
            {isInteractiveEx ? (
              <div className="p-4 bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)] space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                    Tap each step as you notice it calmly ({Object.values(groundingDone).filter(Boolean).length}/5)
                  </span>
                  <button
                    type="button"
                    onClick={() => setGroundingDone({})}
                    className="text-[10px] font-mono font-bold underline text-[var(--text-muted)] hover:text-[#111]"
                  >
                    Reset Checklist
                  </button>
                </div>
                <div className="space-y-2">
                  {activeEx.steps.map((st) => {
                    const checked = Boolean(groundingDone[st.count]);
                    return (
                      <button
                        key={st.count}
                        type="button"
                        onClick={() => handleToggleGroundingStep(st.count)}
                        className={`w-full p-3 border-2 border-[var(--border-strong)] flex items-center gap-3 text-left transition-all ${
                          checked
                            ? 'bg-[var(--accent-green)] text-[#111] shadow-[2px_2px_0px_#111]'
                            : 'bg-[var(--surface-primary)] hover:bg-white text-[var(--text-primary)]'
                        }`}
                      >
                        <span className="w-7 h-7 flex items-center justify-center font-heading font-extrabold text-sm border-2 border-[#111] bg-white shrink-0">
                          {checked ? <Check className="w-4 h-4 text-[var(--accent-green-dark)]" /> : st.count}
                        </span>
                        <span className="text-xs font-bold">{st.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center p-4 bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)]">
                {/* Living Breathing AWEN Mascot Stage (No generic circles) */}
                <div className="sm:col-span-5 flex flex-col items-center justify-center relative py-4 min-h-[210px]">
                  <AwenSpirit
                    expression={isRunning ? 'happy' : (stressObj?.status === 'HIGH' ? 'concerned' : 'happy')}
                    wellnessState={mascotState}
                    size={164}
                    interactive={true}
                    breathPhase={breathPhaseKey}
                    breathDuration={activePhase?.secs || 4}
                    caption={isRunning ? `${activePhase.name.toUpperCase()} · ${timer}s` : 'TAP START TO BREATHE WITH AWEN'}
                  />
                </div>

                <div className="sm:col-span-7 space-y-3">
                  <div>
                    <span className="text-[10px] font-mono uppercase font-bold text-[var(--text-muted)] block">
                      Current Phase · Cycle #{cyclesDone + 1}
                    </span>
                    <div className="flex items-baseline gap-2">
                      <span className="font-heading text-2xl font-extrabold text-[var(--accent-green-dark)]">
                        {activePhase.name}
                      </span>
                      <span className="font-mono text-lg font-bold text-[var(--text-primary)]">
                        {timer}s
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[var(--text-secondary)] mt-0.5">
                      {activePhase.hint}
                    </p>
                  </div>

                  {/* Dual-Wave Settlement + Dotted Baseline Target Chart */}
                  <div className="p-3 bg-[var(--surface-primary)] border border-[var(--border-strong)] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] font-mono font-bold">
                      <span>Before → Now</span>
                      <span className={isSettled ? 'text-[var(--accent-green-dark)]' : 'text-[var(--text-primary)]'}>
                        {startHr != null ? Math.round(startHr) : '--'} → {currentHr != null ? Math.round(currentHr) : '--'} BPM
                        {settledDelta != null ? ` (${settledDelta > 0 ? '+' : ''}${settledDelta})` : ''}
                      </span>
                    </div>

                    <svg viewBox="0 0 240 50" className="w-full h-12 overflow-visible">
                      {/* Dotted Quiet Baseline Target Line */}
                      <line
                        x1="0"
                        y1={baselineY}
                        x2="240"
                        y2={baselineY}
                        stroke="#6B7280"
                        strokeWidth="1.2"
                        strokeDasharray="4 3"
                      />
                      {hrSamples.length >= 2 && (
                        <polyline
                          fill="none"
                          stroke="#15803D"
                          strokeWidth="2.5"
                          points={sparkPoints}
                        />
                      )}
                    </svg>

                    <div className="flex items-center justify-between text-[10px] font-mono">
                      <span className="text-[var(--text-muted)]">--- Quiet Baseline ({Math.round(restingHr)} BPM)</span>
                      {isSettled ? (
                        <span className="font-bold text-[var(--accent-green-dark)]">✓ Settled in Your Pattern</span>
                      ) : distFromBaseline != null ? (
                        <span className="text-[var(--text-secondary)]">{distFromBaseline > 0 ? `${distFromBaseline} BPM above baseline` : 'Inside baseline'}</span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setIsRunning(r => !r)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold uppercase bg-[#111] text-white border-2 border-[#111] shadow-[2px_2px_0px_var(--accent-green)]"
                    >
                      {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{isRunning ? 'Pause' : 'Start Guided Cue'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleLogReset}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold uppercase bg-[var(--accent-green)] hover:bg-[#26d466] text-[#111] border-2 border-[#111] shadow-[2px_2px_0px_#111]"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Save Reset</span>
                    </button>
                  </div>
                </div>
              </div>
            )}

            {loggedMsg && (
              <div className="p-2.5 bg-[var(--accent-green-bg)] border-2 border-[var(--border-strong)] text-xs font-bold text-[#111] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-[var(--accent-green-dark)] shrink-0" />
                <span>{loggedMsg}</span>
              </div>
            )}
          </div>

          {/* 2. 1-Click "What triggered this?" Root-Cause Calibration */}
          <div className="neo-surface p-5 bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] shadow-[4px_4px_0px_#111] space-y-3">
            <div className="flex items-center justify-between gap-2 border-b-2 border-[var(--border-strong)] pb-2.5">
              <span className="font-heading text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[var(--accent-green-dark)]" />
                <span>What triggered this right now? (Calibrates Tolerance)</span>
              </span>
            </div>
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              Tell AWEN the real reason — choosing <strong>Caffeine</strong> or <strong>Poor Sleep</strong> widens today&apos;s Adaptive Context Corridor by +5 BPM to prevent false alerts.
            </p>
            <div className="flex flex-wrap gap-2">
              {CONTEXT_CHIPS.map((chip) => {
                const isActive = savedContextTag === chip.label;
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => handleTagContext(chip)}
                    className={`px-3 py-1.5 text-xs font-bold border-2 border-[var(--border-strong)] transition-all ${
                      isActive
                        ? 'bg-[var(--accent-green)] text-[#111] shadow-[2px_2px_0px_#111]'
                        : 'bg-[var(--surface-secondary)] hover:bg-white text-[var(--text-primary)]'
                    }`}
                  >
                    {chip.label}
                  </button>
                );
              })}
            </div>
            {savedContextTag && (
              <p className="text-xs font-bold text-[var(--accent-green-dark)]">
                ✓ Saved &quot;{savedContextTag}&quot; to SQLite and updated your ML baseline tolerance.
              </p>
            )}
          </div>
        </div>

        {/* ── RIGHT COLUMN (5 Cols): Pre-Contexted Recovery Chatbot + Quick Shortcuts ── */}
        <div className="lg:col-span-5 space-y-5">
          <div className="neo-surface p-4 sm:p-5 bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] shadow-[4px_4px_0px_#111] flex flex-col space-y-3">
            <div className="flex items-center justify-between border-b-2 border-[var(--border-strong)] pb-2.5">
              <div className="flex items-center gap-2">
                <Bot className="w-4 h-4 text-[var(--accent-green-dark)]" />
                <span className="font-heading text-xs font-bold uppercase tracking-wider">
                  Recovery Companion Chat
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenTalk}
                className="inline-flex items-center gap-1 text-[10px] font-bold uppercase px-2 py-1 border border-[var(--border-strong)] bg-[var(--surface-secondary)] hover:bg-white"
              >
                <MessageSquare className="w-3 h-3" />
                <span>Full History</span>
              </button>
            </div>

            <div ref={chatScrollRef} className="h-64 overflow-y-auto space-y-3 pr-1">
              {chatMsgs.map((m) => (
                <div key={m.id} className={`flex items-start gap-2 ${m.sender === 'user' ? 'flex-row-reverse' : ''}`}>
                  <div className={`w-6 h-6 flex items-center justify-center shrink-0 border border-[#111] ${
                    m.sender === 'user' ? 'bg-[#111] text-white' : 'bg-[var(--accent-green)] text-[#111]'
                  }`}>
                    {m.sender === 'user' ? <User className="w-3 h-3" /> : <Bot className="w-3 h-3" />}
                  </div>
                  <div className={`p-2.5 text-xs leading-relaxed border border-[#111] max-w-[85%] ${
                    m.sender === 'user' ? 'bg-[#111] text-white font-semibold' : 'bg-[var(--surface-secondary)] text-[#111] font-medium'
                  }`}>
                    {m.text}
                  </div>
                </div>
              ))}
              {isSending && (
                <p className="text-[11px] font-mono text-[var(--text-muted)]">AWEN is thinking...</p>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                'Why did my pulse spike?',
                'I drank coffee earlier',
                'I have an exam coming up'
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => handleSendMiniChat(null, q)}
                  disabled={isSending}
                  className="px-2 py-1 text-[10px] font-bold border border-[var(--border-strong)] bg-[var(--surface-secondary)] hover:bg-[var(--accent-green-bg)]"
                >
                  {q}
                </button>
              ))}
            </div>

            <form onSubmit={handleSendMiniChat} className="flex items-center gap-2">
              <label htmlFor="recovery-chat-input" className="sr-only">Message AWEN</label>
              <input
                id="recovery-chat-input"
                name="recoveryChatInput"
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Share what's happening..."
                className="flex-1 px-3 py-2 text-xs bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)] focus:outline-none focus:bg-white"
              />
              <button
                type="submit"
                disabled={!chatInput.trim() || isSending}
                className="p-2 bg-[#111] text-white border-2 border-[#111] disabled:opacity-40"
                aria-label="Send message"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>

          {/* Care Routine Shortcut */}
          <div className="neo-surface p-4 bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Pill className="w-4 h-4 text-[var(--accent-green-dark)] shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-[var(--text-primary)] truncate">Need a Care / Medicine Check?</p>
                <p className="text-[11px] text-[var(--text-secondary)] truncate">View scheduled doses or family safety net</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCareModal}
              className="px-3 py-1.5 text-[10px] font-bold uppercase bg-[var(--surface-primary)] hover:bg-[var(--accent-green)] border-2 border-[var(--border-strong)] shrink-0"
            >
              Open Care
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
