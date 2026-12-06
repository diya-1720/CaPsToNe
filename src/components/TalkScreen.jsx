import React, { useState, useRef, useEffect } from 'react';
import { AwenSpirit } from './AwenSpirit';
import { aiEngine } from '../services/aiEngine';
import { apiService } from '../services/apiService';
import { formatISTTime, formatISTDate } from '../utils/timeFormat';
import {
  Send, User, Bot, Play, Compass, ShieldCheck, X, ShieldAlert,
  Activity, MessageSquarePlus, Trash2, History, Sparkles, PanelLeftClose
} from 'lucide-react';

export const TalkScreen = ({ 
  telemetry, 
  currentUser, 
  baselineData, 
  onOpenJourney,
  onOpenRecoveryHub
}) => {
  const firstName = currentUser?.name?.split(' ')[0] || '';
  const messagesEndRef = useRef(null);
  const chatContainerRef = useRef(null);
  const textareaRef = useRef(null);

  const [isBaselineModalOpen, setIsBaselineModalOpen] = useState(false);
  const [sessions, setSessions] = useState([]);
  const [memoryNotes, setMemoryNotes] = useState([]);
  const [activeSessionId, setActiveSessionId] = useState(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  const makeWelcomeMsg = () => ([
    {
      id: 'init-1',
      sender: 'awen',
      text: firstName
        ? `Hey ${firstName}! I'm AWEN, your personal wellness companion. How are you feeling right now?`
        : "Hey! I'm AWEN, your personal wellness companion. How are you feeling right now?",
      time: 'Just now',
      actions: null
    }
  ]);

  const restingHr = baselineData?.restingHr ? Number(baselineData.restingHr) : 64.0;
  const hrStdDev = baselineData?.hrStdDev ? Number(baselineData.hrStdDev) : 4.8;
  const confidenceState = baselineData?.confidence || currentUser?.baseline_confidence || 'Stable baseline';
  const signatureId = baselineData?.signatureId || 'AWEN-SIG-8841';
  const isHardware = telemetry?.isHardware || false;

  const [messages, setMessages] = useState(makeWelcomeMsg);

  const hr = telemetry?.heartRate || 64;
  const activity = telemetry?.activity || "Resting";

  // Context-aware prompt suggestions (safety-filtered)
  const getContextualPrompts = () => {
    if (activity === "Climbing Stairs" || activity === "Stairs" || activity === "Walking") {
      return [
        { label: "Why is my heart rate up?", text: "Why is my heart rate up?" },
        { label: "Is stair climbing expected?", text: "I just climbed stairs, is my heart rate okay?" },
        { label: "How am I doing today?", text: "How am I doing today?" }
      ];
    }
    if (activity === "Gym" || activity === "Running" || activity === "Exercise") {
      return [
        { label: "Post-workout check", text: "I just finished exercising. How is my recovery?" },
        { label: "Why is my heart rate elevated?", text: "Why is my heart rate elevated?" },
        { label: "How am I doing today?", text: "How am I doing today?" }
      ];
    }
    if (hr > 78) {
      return [
        { label: "Why is my heart rate elevated?", text: "Why is my heart rate elevated while resting?" },
        { label: "Ate chocolate today", text: "I ate a lot of chocolate today. Is it okay?" },
        { label: "Exams coming up", text: "I have exams coming up and I'm stressed." }
      ];
    }
    return [
      { label: "How am I doing today?", text: "How am I doing today?" },
      { label: "Why did AWEN notice this?", text: "Why is my heart rate at this level?" },
      { label: "Ate chocolate today", text: "I ate a lot of chocolate today. Is it okay?" },
      { label: "Exams coming up", text: "I have exams coming up." }
    ];
  };

  const currentPrompts = getContextualPrompts();
  const [inputMsg, setInputMsg] = useState('');
  const [isTyping, setIsTyping] = useState(false);

  const loadSessionMessages = async (sessId) => {
    if (!sessId) {
      setActiveSessionId(null);
      setMessages(makeWelcomeMsg());
      return;
    }
    setIsLoadingHistory(true);
    try {
      const rows = await apiService.getChatSessionMessages(sessId);
      setActiveSessionId(sessId);
      if (Array.isArray(rows) && rows.length > 0) {
        const mapped = [];
        rows.forEach((r) => {
          const tLabel = formatISTTime(r.created_at_ist || r.created_at, false);
          if (r.user_message) {
            mapped.push({
              id: `${r.id}_u`,
              sender: 'user',
              text: r.user_message,
              time: tLabel
            });
          }
          if (r.awen_response) {
            mapped.push({
              id: `${r.id}_a`,
              sender: 'awen',
              text: r.awen_response,
              time: tLabel,
              isSafety: r.topic === 'safety' || r.topic === 'medical_recovery',
              actions: null
            });
          }
        });
        setMessages(mapped);
      } else {
        setMessages(makeWelcomeMsg());
      }
    } finally {
      setIsLoadingHistory(false);
    }
  };

  const refreshSessions = async (autoSelectLatest = false) => {
    const data = await apiService.getChatSessions();
    const list = Array.isArray(data?.sessions) ? data.sessions : [];
    setSessions(list);
    setMemoryNotes(Array.isArray(data?.memory_notes) ? data.memory_notes : []);
    if (autoSelectLatest && list.length > 0) {
      await loadSessionMessages(list[0].id);
    }
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const data = await apiService.getChatSessions();
      if (cancelled) return;
      const list = Array.isArray(data?.sessions) ? data.sessions : [];
      setSessions(list);
      setMemoryNotes(Array.isArray(data?.memory_notes) ? data.memory_notes : []);
      if (list.length > 0) {
        await loadSessionMessages(list[0].id);
      }
    })();
    return () => { cancelled = true; };
  }, [currentUser?.id]);

  const handleNewChat = async () => {
    const created = await apiService.createChatSession('New Chat', 'general');
    setIsHistoryOpen(false);
    if (created?.id) {
      setActiveSessionId(created.id);
      setMessages(makeWelcomeMsg());
      await refreshSessions(false);
    } else {
      setActiveSessionId(null);
      setMessages(makeWelcomeMsg());
    }
  };

  const handleDeleteSession = async (e, sessId) => {
    e.stopPropagation();
    await apiService.deleteChatSession(sessId);
    if (activeSessionId === sessId) {
      setActiveSessionId(null);
      setMessages(makeWelcomeMsg());
    }
    await refreshSessions(false);
  };

  const handleDeleteMemory = async (noteId) => {
    await apiService.deleteMemoryNote(noteId);
    setMemoryNotes((prev) => prev.filter((m) => m.id !== noteId));
  };

  const scrollToBottom = () => {
    if (chatContainerRef.current) {
      chatContainerRef.current.scrollTo({
        top: chatContainerRef.current.scrollHeight,
        behavior: 'smooth'
      });
    }
  };

  useEffect(() => {
    if (messages.length > 1 || isTyping) {
      scrollToBottom();
    }
  }, [messages, isTyping]);

  const handleSend = (e, textOverride = null) => {
    e?.preventDefault();
    const userText = (textOverride || inputMsg).trim();
    if (!userText || isTyping) return;

    const userMsgObj = {
      id: `usr_${Date.now()}`,
      sender: 'user',
      text: userText,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };

    setMessages((prev) => [...prev, userMsgObj]);
    if (!textOverride) setInputMsg('');
    setIsTyping(true);

    // Reset textarea height
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }

    setTimeout(async () => {
      // 1. Evaluate Safety Guardrails (ACUTE_SYMPTOM & MEDICAL_RECOVERY)
      const safetyCheck = aiEngine.evaluateSafetyGuardrails(userText, telemetry);
      let replyText = "";
      let isSafetyTriggered = false;

      if (safetyCheck.triggered) {
        replyText = safetyCheck.reply;
        isSafetyTriggered = true;
      } else {
        try {
          // Format recent conversation turns for multi-turn Gemini memory
          const historyTurns = messages
            .filter(m => m.id !== 'init-1' && m.text)
            .slice(-10)
            .map(m => ({
              role: m.sender === 'user' ? 'user' : 'model',
              content: m.text
            }));

          const contextPayload = {
            baseline: baselineData,
            user: currentUser
          };

          const turnRes = await aiEngine.generateChatTurn(
            userText,
            telemetry,
            contextPayload,
            historyTurns,
            activeSessionId
          );
          replyText = turnRes?.reply || "AI service temporarily unavailable.";
          if (turnRes?.session_id) {
            setActiveSessionId(turnRes.session_id);
          }
          if (replyText && (replyText.includes("emergency medical attention") || replyText.includes("clinical clearance"))) {
            isSafetyTriggered = true;
          }
        } catch (error) {
          console.error("AI Error:", error);
          replyText = "AI service temporarily unavailable.";
        }
      }

      // 2. Attach safe action pills (STRICT RULE: Zero exertion pills if safety triggered)
      let actions = null;
      if (!isSafetyTriggered) {
        const lower = userText.toLowerCase();
        if (lower.includes("heart rate") || lower.includes("stress") || lower.includes("tired") || lower.includes("pause") || lower.includes("relax")) {
          actions = [
            { label: "Open Recovery Hub", type: "RECOVERY" },
            { label: "Check my journey", type: "JOURNEY" }
          ];
        } else if (lower.includes("doing") || lower.includes("baseline") || lower.includes("pattern")) {
          actions = [
            { label: "Check my baseline", type: "BASELINE" },
            { label: "Check my journey", type: "JOURNEY" }
          ];
        }
      }

      const awenMsgObj = {
        id: `awen_${Date.now()}`,
        sender: 'awen',
        text: replyText,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        actions,
        isSafety: isSafetyTriggered,
        telemetryContext: {
          hr: Math.round(telemetry?.heartRate || 64),
          activity: telemetry?.activity || "Resting"
        }
      };

      setMessages((prev) => [...prev, awenMsgObj]);
      setIsTyping(false);
      refreshSessions(false);
    }, 120);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend(e);
    }
  };

  const handleTextareaInput = (e) => {
    setInputMsg(e.target.value);
    e.target.style.height = 'auto';
    e.target.style.height = `${Math.min(e.target.scrollHeight, 120)}px`;
  };

  const isInitialWelcome = messages.length <= 1;

  return (
    <div className="w-full max-w-6xl mx-auto px-3 sm:px-6 lg:px-8 pt-3 pb-24 md:pb-6 animate-fadeIn">
      <div className="relative neo-surface border-2 border-[var(--border-strong)] bg-[var(--surface-primary)] shadow-[4px_4px_0px_#111] flex flex-col xl:flex-row xl:h-[calc(100dvh-118px)] min-h-[560px] overflow-hidden">

        {/* ── CHATGPT-STYLE PERSISTENT HISTORY RAIL (Unified Left Pane on xl+, Clean Toggle Drawer < xl) ── */}
        <aside className={`${
          isHistoryOpen
            ? 'flex absolute inset-y-0 left-0 z-30 w-72 sm:w-80 shadow-[6px_0px_0px_#111]'
            : 'hidden'
        } xl:static xl:flex xl:w-72 shrink-0 flex-col border-r-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] p-3.5 space-y-3 h-full overflow-hidden`}>
          <div className="flex items-center justify-between gap-2 pb-2.5 border-b-2 border-[var(--border-strong)] shrink-0">
            <button
              type="button"
              onClick={handleNewChat}
              className="flex-1 flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold uppercase tracking-wider bg-[var(--accent-green)] hover:bg-[#26d466] text-[#111] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all"
            >
              <MessageSquarePlus className="w-4 h-4" />
              <span>New Chat</span>
            </button>
            <button
              type="button"
              onClick={() => setIsHistoryOpen(false)}
              className="xl:hidden p-2 border-2 border-[var(--border-strong)] bg-[var(--surface-primary)]"
              aria-label="Close chat history"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>

          {/* Saved Conversations */}
          <div className="flex-1 min-h-0 flex flex-col space-y-1.5">
            <span className="text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--text-muted)] block px-1 shrink-0">
              Saved Conversations ({sessions.length})
            </span>
            <div className="flex-1 overflow-y-auto space-y-1.5 pr-1">
              {sessions.length === 0 ? (
                <p className="text-[11px] font-medium text-[var(--text-muted)] p-2.5 border border-dashed border-[var(--border-subtle)] bg-[var(--surface-primary)] text-center">
                  Start chatting — AWEN saves every thread automatically.
                </p>
              ) : (
                sessions.map((sess) => {
                  const isActive = sess.id === activeSessionId;
                  return (
                    <div
                      key={sess.id}
                      onClick={() => {
                        loadSessionMessages(sess.id);
                        setIsHistoryOpen(false);
                      }}
                      className={`group p-2.5 border-2 cursor-pointer transition-all flex items-start justify-between gap-2 ${
                        isActive
                          ? 'bg-[#111111] text-white border-[#111111] shadow-[2px_2px_0px_var(--accent-green)]'
                          : 'bg-[var(--surface-primary)] hover:bg-white border-[var(--border-strong)] text-[var(--text-primary)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1 text-left">
                        <p className="text-xs font-bold truncate">{sess.title || 'New Chat'}</p>
                        <p className={`text-[10px] font-mono truncate mt-0.5 ${isActive ? 'text-neutral-300' : 'text-[var(--text-muted)]'}`}>
                          {formatISTDate(sess.updated_at || sess.created_at)} · {sess.message_count || 0} msg
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteSession(e, sess.id)}
                        aria-label={`Delete ${sess.title}`}
                        className={`p-1 opacity-70 hover:opacity-100 shrink-0 ${isActive ? 'text-rose-300 hover:text-rose-200' : 'text-rose-600'}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Persistent Remembered Memory Notes across Chats */}
          <div className="pt-2.5 border-t-2 border-[var(--border-strong)] space-y-1.5 text-left shrink-0">
            <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-[var(--text-primary)]">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent-green-dark)]" />
              <span>Remembered Across Chats</span>
            </div>
            {memoryNotes.length === 0 ? (
              <p className="text-[11px] font-medium text-[var(--text-muted)]">
                Key triggers, sleep, caffeine, and routine facts you share appear here automatically.
              </p>
            ) : (
              <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                {memoryNotes.map((mem) => (
                  <div key={mem.id} className="p-2 bg-[var(--accent-green-bg)] border border-[var(--border-strong)] text-[11px] font-medium text-[#111] flex items-start justify-between gap-1.5">
                    <span className="leading-snug">{mem.fact}</span>
                    <button
                      type="button"
                      onClick={() => handleDeleteMemory(mem.id)}
                      aria-label="Forget memory note"
                      className="text-[var(--text-muted)] hover:text-red-700 shrink-0"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </aside>

        {/* ── UNIFIED MAIN CHAT CANVAS ── */}
        <div className="flex-1 flex flex-col min-w-0 h-[72dvh] xl:h-full bg-[var(--surface-primary)]">

      {/* ZONE A: COMPACT HEADER & DYNAMIC BASELINE STRIP */}
      <div className="px-4 sm:px-5 py-3 border-b-2 border-[var(--border-strong)] shrink-0 bg-[var(--surface-primary)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative hover:scale-105 transition-transform duration-300 shrink-0">
              <AwenSpirit 
                expression="listening" 
                size={44} 
                interactive={true} 
                onClick={() => handleSend(null, "How am I doing today?")} 
              />
            </div>
            <div className="text-left min-w-0">
              <h1 className="font-heading text-base sm:text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
                <span>AWEN</span>
                <span className="text-[10px] uppercase font-mono px-2 py-0.5 border border-[var(--border-strong)] bg-[var(--accent-green)] text-[var(--text-primary)] font-bold tracking-wide shrink-0">
                  Companion
                </span>
              </h1>
              <p className="text-[11px] text-[var(--text-secondary)] font-medium truncate">
                Persistent multi-chat memory · Non-clinical
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsHistoryOpen(prev => !prev)}
              className="xl:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold border-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] shadow-[2px_2px_0px_#111]"
            >
              <History className="w-3.5 h-3.5" />
              <span>History ({sessions.length})</span>
            </button>
            <button
              type="button"
              onClick={handleNewChat}
              className="xl:hidden inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-bold border-2 border-[var(--border-strong)] bg-[var(--accent-green)] text-[#111]"
              title="Start new conversation"
            >
              <MessageSquarePlus className="w-3.5 h-3.5" />
              <span>New</span>
            </button>
            <button
              onClick={() => setIsBaselineModalOpen(true)}
              className="flex items-center gap-1.5 text-xs text-[var(--accent-green-dark)] bg-[var(--accent-green-bg)] hover:bg-[var(--surface-secondary)] px-2.5 py-1.5 border border-[var(--border-strong)] font-bold transition-all shadow-[2px_2px_0px_#111]"
              title="Click to view baseline details"
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              <span>{restingHr.toFixed(1)} BPM</span>
              <span className="text-[var(--text-secondary)] hidden sm:inline">· {confidenceState}</span>
            </button>
            <span className={`hidden sm:inline-block text-[10px] font-mono px-2 py-1 font-bold tracking-wide border border-[var(--border-strong)] uppercase ${isHardware ? 'bg-[var(--accent-green)] text-[var(--text-primary)]' : 'bg-[var(--surface-secondary)] text-[var(--text-secondary)]'}`}>
              {isHardware ? '● ESP32' : '○ Demo'}
            </span>
          </div>
        </div>
      </div>

      {/* ZONE B: CONVERSATION STREAM (Fills remaining height naturally) */}
      <div
        ref={chatContainerRef}
        className="flex-1 min-h-0 overflow-y-auto p-4 sm:px-6 space-y-4 scroll-smooth"
      >
        {isLoadingHistory && (
          <div className="p-4 text-center text-xs font-mono text-[var(--text-muted)]">
            Loading conversation from SQLite...
          </div>
        )}
        
        {/* COMPACT FIRST-USE / EMPTY CONVERSATION STATE */}
        {isInitialWelcome && (
          <div className="my-4 p-6 sm:p-8 neo-surface text-center space-y-4 animate-fadeIn">
            <div className="flex justify-center hover:scale-105 transition-transform duration-300">
              <AwenSpirit expression="happy" size={110} interactive={true} caption="Tap AWEN" />
            </div>
            <div className="space-y-2 max-w-md mx-auto">
              <h2 className="font-heading text-xl font-bold text-[var(--text-primary)]">Talk to AWEN</h2>
              <p className="text-sm text-[var(--text-secondary)] font-medium leading-relaxed">
                Tell me how you're feeling, what you've noticed, or what you'd like to understand about your body pattern today. Select a quick prompt below or type your question.
              </p>
            </div>
          </div>
        )}

        {/* MESSAGE STREAM */}
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex items-start gap-3 ${m.sender === 'user' ? 'flex-row-reverse' : ''}`}
          >
            <div className={`w-7 h-7 flex items-center justify-center text-xs shrink-0 ${
              m.sender === 'user'
                ? 'bg-[var(--text-primary)] text-[var(--bg-base)]'
                : 'bg-[var(--accent-green)] border border-[var(--border-strong)] text-[var(--text-primary)]'
            }`}>
              {m.sender === 'user' ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
            </div>

            <div className={`max-w-[85%] sm:max-w-[78%] space-y-1 ${m.sender === 'user' ? 'text-right' : 'text-left'}`}>
              <div className={`p-3.5 text-sm leading-relaxed ${
                m.sender === 'user' 
                  ? 'bg-[var(--text-primary)] text-[var(--bg-base)] font-semibold whitespace-pre-wrap break-words border border-[var(--border-strong)] shadow-[2px_2px_0px_#111]' 
                  : m.isSafety
                  ? 'bg-[var(--accent-danger-bg)] border-2 border-[var(--accent-danger)] text-[var(--text-primary)] font-medium space-y-3'
                  : 'bg-[var(--surface-primary)] border border-[var(--border-strong)] text-[var(--text-primary)] font-medium space-y-3 shadow-[2px_2px_0px_#111]'
              }`}>
                {m.isSafety && (
                  <div className="flex items-center gap-2 text-xs font-semibold text-[var(--accent-danger)] pb-2 border-b border-[var(--accent-danger)]/20 uppercase tracking-wide">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>Medical Safety Guidance</span>
                  </div>
                )}

                <p className="whitespace-pre-wrap break-words">{m.text}</p>

                {/* AWEN Context Tag */}
                {m.sender === 'awen' && m.telemetryContext && !m.isSafety && (
                  <div className="pt-2 border-t border-[var(--border-light)] flex items-center gap-2 text-[11px] text-[var(--text-secondary)] font-mono font-bold tracking-wide uppercase">
                    <Activity className="w-3.5 h-3.5 text-[var(--accent-green-dark)]" />
                    <span>Context: {m.telemetryContext.hr} BPM ({m.telemetryContext.activity})</span>
                  </div>
                )}

                {/* Optional Action Pills */}
                {m.sender === 'awen' && m.actions && (
                  <div className="pt-2 border-t border-[var(--border-light)] flex flex-wrap gap-2">
                    {m.actions.map((act, aIdx) => (
                      <button
                        key={aIdx}
                        onClick={() => {
                          if (act.type === 'RECOVERY') {
                            if (onOpenRecoveryHub) onOpenRecoveryHub();
                          } else if (act.type === 'JOURNEY') {
                            if (onOpenJourney) onOpenJourney();
                          } else if (act.type === 'BASELINE') {
                            setIsBaselineModalOpen(true);
                          } else {
                            handleSend(null, "I'd like to take a 2-minute pause");
                          }
                        }}
                        className="px-3 py-1.5 bg-[var(--surface-secondary)] hover:bg-[var(--surface-tertiary)] text-[var(--text-primary)] border border-[var(--border-strong)] text-xs font-bold flex items-center gap-1.5 transition-all active:translate-x-[1px] active:translate-y-[1px] shadow-[1px_1px_0px_#111] active:shadow-none"
                      >
                        {act.type === 'JOURNEY' ? <Compass className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                        <span>{act.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <span className="text-[11px] text-[var(--text-secondary)] font-medium block px-1">{m.time}</span>
            </div>
          </div>
        ))}

        {/* POLISHED 3-DOT ANIMATED TYPING INDICATOR */}
        {isTyping && (
          <div className="flex items-start gap-3" aria-live="polite">
            <div className="w-7 h-7 flex items-center justify-center text-xs shrink-0 bg-[var(--accent-green)] border border-[var(--border-strong)] text-[var(--text-primary)]">
              <Bot className="w-3.5 h-3.5" />
            </div>
            <div className="px-4 py-3.5 bg-[var(--surface-primary)] border border-[var(--border-strong)] shadow-[2px_2px_0px_#111] flex items-center gap-2">
              <div className="w-2 h-2 rounded-full bg-[var(--text-primary)] animate-bounce" />
              <div className="w-2 h-2 rounded-full bg-[var(--text-primary)] animate-bounce [animation-delay:0.2s]" />
              <div className="w-2 h-2 rounded-full bg-[var(--text-primary)] animate-bounce [animation-delay:0.4s]" />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* PINNED FOOTER: QUICK CHIPS + COMPOSER */}
      <div className="p-3 sm:px-5 border-t-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] space-y-2.5 shrink-0">
        {/* ZONE C: CONTEXTUAL QUICK ACTION CHIPS */}
        <div className="flex flex-wrap gap-1.5">
          {currentPrompts.map((p, idx) => (
            <button 
              key={idx}
              onClick={() => handleSend(null, p.text)}
              disabled={isTyping}
              className="px-3 py-1.5 text-[11px] font-bold bg-[var(--surface-primary)] hover:bg-[var(--accent-green-bg)] text-[var(--text-primary)] border-2 border-[var(--border-strong)] shadow-[1px_1px_0px_#111] transition-colors disabled:opacity-50"
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* ZONE D: STICKY CHAT COMPOSER */}
        <form 
          onSubmit={handleSend} 
          className="border-2 border-[var(--border-strong)] bg-[var(--surface-primary)] flex items-end gap-2 relative shadow-[2px_2px_0px_#111] focus-within:shadow-[3px_3px_0px_#111] transition-all p-1.5"
        >
          <textarea
            id="talk-message-input"
            name="talkMessage"
            aria-label="Message AWEN"
            ref={textareaRef}
            rows={1}
            value={inputMsg}
            onChange={handleTextareaInput}
            onKeyDown={handleKeyDown}
            disabled={isTyping}
            placeholder={isTyping ? "AWEN is reflecting..." : "Talk to AWEN... (Enter to send, Shift+Enter for new line)"}
            className="flex-1 px-3 py-2 bg-transparent text-sm text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none resize-none max-h-28 min-h-[38px] leading-relaxed font-medium"
          />
          
          <button
            type="submit"
            disabled={!inputMsg.trim() || isTyping}
            className="p-2.5 bg-[var(--text-primary)] hover:bg-[var(--border-medium)] disabled:opacity-40 text-[var(--bg-base)] transition-colors shrink-0 border border-[var(--border-strong)] shadow-[2px_2px_0px_#111]"
            title="Send Message"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>

      {/* BASELINE DETAIL MODAL */}
      {isBaselineModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#111111]/80 animate-fadeIn">
          <div className="relative w-full max-w-md neo-surface p-6 text-left">
            <div className="flex items-center justify-between border-b border-[var(--border-light)] pb-4">
              <h3 className="font-heading text-base font-bold text-[var(--text-primary)] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[var(--accent-green-dark)]" />
                <span>Your Personal Baseline</span>
              </h3>
              <button onClick={() => setIsBaselineModalOpen(false)} className="p-1.5 border border-[var(--border-strong)] bg-[var(--surface-secondary)] hover:bg-[var(--surface-tertiary)] transition-colors">
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-[var(--text-secondary)] font-medium leading-relaxed mt-4">
              AWEN compares your daily readings against your personal baseline pattern rather than generic medical thresholds.
            </p>

            <div className="grid grid-cols-2 gap-3 pt-4">
              <div className="p-4 border border-[var(--border-strong)] bg-[var(--surface-secondary)] space-y-1">
                <span className="section-label block">Typical Resting</span>
                <span className="text-2xl font-heading font-bold text-[var(--text-primary)] block">{restingHr.toFixed(1)} <span className="text-xs font-sans font-normal text-[var(--text-secondary)]">BPM</span></span>
              </div>

              <div className="p-4 border border-[var(--border-strong)] bg-[var(--surface-secondary)] space-y-1">
                <span className="section-label block">Usual Variation</span>
                <span className="text-2xl font-heading font-bold text-[var(--accent-green-dark)] block">±{hrStdDev.toFixed(1)} <span className="text-xs font-sans font-normal text-[var(--text-secondary)]">BPM</span></span>
              </div>

              <div className="p-4 border border-[var(--border-strong)] bg-[var(--surface-secondary)] space-y-1">
                <span className="section-label block">Confidence Tier</span>
                <span className="text-sm font-heading font-bold text-[var(--accent-green-dark)] block truncate">{confidenceState}</span>
              </div>

              <div className="p-4 border border-[var(--border-strong)] bg-[var(--surface-secondary)] space-y-1">
                <span className="section-label block">Signature ID</span>
                <span className="text-sm font-mono font-bold text-[var(--text-primary)] block truncate">{signatureId}</span>
              </div>
            </div>

            <div className="pt-4 mt-4 flex justify-end">
              <button
                onClick={() => setIsBaselineModalOpen(false)}
                className="neo-btn neo-btn-primary px-6 py-2.5 text-sm font-bold"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

        </div>
      </div>
    </div>
  );
};
