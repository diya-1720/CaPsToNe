import React, { useState, useEffect } from 'react';
import {
  X, Pill, Clock, Plus, Trash2, Volume2, Radio,
  Activity, CheckCircle2, Play, Sparkles, Power, ShieldAlert, Send, Eye
} from 'lucide-react';

const formatTime12h = (hhmm) => {
  if (!hhmm || !hhmm.includes(':')) return hhmm || '--:--';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${ampm}`;
};

export const CareScheduleModal = ({
  isOpen,
  onClose,
  schedules = [],
  careLogs = [],
  insightsData = null,
  activeReminder = null,
  hwStatusText = '',
  onTakenReminder,
  onSnoozeReminder,
  onDismissReminder,
  onCreateSchedule,
  onToggleSchedule,
  onDeleteSchedule,
  onTestReminder,
  familySettings = null,
  familyEscalations = [],
  onSaveFamilySettings,
  onTestEscalation,
  onLoadFamilyPreview,
  isHardwareConnected = false,
  connectionType = null
}) => {
  const [title, setTitle] = useState('');
  const [doseNote, setDoseNote] = useState('');
  const [scheduleTime, setScheduleTime] = useState('09:00');
  const [alertMode, setAlertMode] = useState('both');
  const [priority, setPriority] = useState('standard');
  const [repeatDaily, setRepeatDaily] = useState(true);
  const [motionSmartSnooze, setMotionSmartSnooze] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Opt-In Family Safety Net UI state
  const [isFamilyOpen, setIsFamilyOpen] = useState(false);
  const [familyEnabled, setFamilyEnabled] = useState(Boolean(familySettings?.enabled));
  const [caregiverName, setCaregiverName] = useState(familySettings?.caregiver_name || '');
  const [tgToken, setTgToken] = useState(familySettings?.telegram_bot_token || '');
  const [tgChatId, setTgChatId] = useState(familySettings?.telegram_chat_id || '');
  const [familyStatusMsg, setFamilyStatusMsg] = useState('');
  const [familyPreview, setFamilyPreview] = useState(null);

  useEffect(() => {
    if (familySettings) {
      setFamilyEnabled(Boolean(familySettings.enabled));
      setCaregiverName(familySettings.caregiver_name || '');
      setTgToken(familySettings.telegram_bot_token || '');
      setTgChatId(familySettings.telegram_chat_id || '');
    }
  }, [familySettings]);

  if (!isOpen) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setErrorMsg('Please enter a routine or medicine name.');
      return;
    }
    setErrorMsg('');
    setIsSaving(true);
    try {
      await onCreateSchedule({
        title: title.trim(),
        dose_note: doseNote.trim(),
        schedule_time: scheduleTime,
        repeat_daily: repeatDaily,
        alert_mode: alertMode,
        motion_smart_snooze: motionSmartSnooze,
        priority
      });
      setTitle('');
      setDoseNote('');
    } catch (err) {
      setErrorMsg(err.message || 'Could not add reminder.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleSaveFamily = async (e) => {
    e.preventDefault();
    setFamilyStatusMsg('');
    try {
      await onSaveFamilySettings?.({
        enabled: familyEnabled,
        caregiver_name: caregiverName,
        telegram_bot_token: tgToken,
        telegram_chat_id: tgChatId
      });
      setFamilyStatusMsg('Family Safety Net saved.');
    } catch (err) {
      setFamilyStatusMsg(err.message || 'Failed to save settings.');
    }
  };

  const handlePreviewFamilyCard = async () => {
    if (!familySettings?.share_code || !onLoadFamilyPreview) return;
    if (familyPreview) {
      setFamilyPreview(null);
      return;
    }
    const data = await onLoadFamilyPreview(familySettings.share_code);
    setFamilyPreview(data);
  };

  const insights = insightsData?.insights || [];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#111111]/75 animate-fadeIn">
      <div className="relative w-full max-w-2xl neo-surface p-5 sm:p-6 max-h-[88dvh] overflow-y-auto space-y-4">
        {/* Close Button */}
        <button
          onClick={onClose}
          className="absolute top-5 right-5 p-2 border-2 border-[var(--border-strong)] bg-[var(--surface-primary)] hover:bg-[var(--surface-secondary)] shadow-[2px_2px_0px_#111] transition-colors"
          aria-label="Close Care Schedule Modal"
        >
          <X className="w-5 h-5 text-[var(--text-primary)]" />
        </button>

        {/* Header */}
        <div className="space-y-2 pr-10">
          <div className="inline-flex items-center gap-2 px-3 py-1 bg-[var(--accent-green-bg)] border-2 border-[var(--border-strong)] text-xs font-bold uppercase tracking-wider shadow-[2px_2px_0px_#111]">
            <Pill className="w-3.5 h-3.5 text-[var(--accent-green-dark)]" />
            <span>Care &amp; Medicine Routine</span>
          </div>
          <h2 className="font-heading text-2xl font-bold text-[var(--text-primary)] tracking-tight">
            Personal Care Schedule
          </h2>
          <p className="text-xs font-medium text-[var(--text-secondary)] leading-relaxed">
            Set personal medicine or daily care reminders. AWEN gently speaks when it is time and signals your ESP32 node
            ({isHardwareConnected ? `Connected via ${connectionType === 'serial' ? 'USB' : 'Wi-Fi'}` : 'Ready when paired'}).
            Personal logs only — never diagnostic.
          </p>
        </div>

        {/* Inline Active Alert Preview when Modal is open (zero overlap with buttons) */}
        {activeReminder && (
          <div className="p-3.5 border-2 border-[var(--border-strong)] bg-[var(--accent-green-bg)] shadow-[3px_3px_0px_#111] flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fadeIn">
            <div className="space-y-0.5 min-w-0">
              <div className="flex items-center gap-2">
                <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase bg-[var(--accent-green)] text-[#111] border border-[#111]">
                  Live Alert Active
                </span>
                <span className="font-heading text-sm font-bold text-[#111] truncate">
                  {activeReminder.title}
                </span>
              </div>
              <p className="text-[11px] font-semibold text-[var(--text-secondary)]">
                {hwStatusText || 'Press ESP32 BOOT button (GPIO 0) or confirm here.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onTakenReminder?.(activeReminder)}
                className="px-3 py-1.5 text-[11px] font-bold uppercase bg-[var(--accent-green)] hover:bg-[#26d466] text-[#111] border-2 border-[#111]"
              >
                ✓ Taken
              </button>
              <button
                type="button"
                onClick={() => onSnoozeReminder?.(activeReminder)}
                className="px-3 py-1.5 text-[11px] font-bold uppercase bg-[var(--surface-primary)] hover:bg-white text-[#111] border-2 border-[#111]"
              >
                Snooze 10m
              </button>
              <button
                type="button"
                onClick={() => onDismissReminder?.()}
                aria-label="Dismiss active reminder"
                className="p-1.5 bg-[var(--surface-primary)] border-2 border-[#111] text-[#111]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Quick Add Form */}
        <form onSubmit={handleSubmit} className="p-3.5 border-2 border-[var(--border-strong)] bg-[var(--surface-secondary)] space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label htmlFor="care-title" className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                Routine or Medicine Name
              </label>
              <input
                id="care-title"
                name="careTitle"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Vitamin D3, Hydration, Evening Dose"
                maxLength={80}
                className="w-full px-3 py-2 text-sm font-medium bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="care-time" className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                Reminder Time
              </label>
              <input
                id="care-time"
                name="careTime"
                type="time"
                value={scheduleTime}
                onChange={(e) => setScheduleTime(e.target.value)}
                className="w-full px-3 py-2 text-sm font-bold bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label htmlFor="care-dose-note" className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                Optional Note / Amount
              </label>
              <input
                id="care-dose-note"
                name="careDoseNote"
                type="text"
                value={doseNote}
                onChange={(e) => setDoseNote(e.target.value)}
                placeholder="e.g. 1 tablet after food"
                maxLength={120}
                className="w-full px-3 py-2 text-sm font-medium bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
              />
            </div>
            <div>
              <label htmlFor="care-alert-mode" className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                Alert Delivery
              </label>
              <select
                id="care-alert-mode"
                name="careAlertMode"
                value={alertMode}
                onChange={(e) => setAlertMode(e.target.value)}
                className="w-full px-3 py-2 text-sm font-bold bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
              >
                <option value="both">ESP32 Buzzer + Calm Voice</option>
                <option value="esp32">ESP32 Buzzer &amp; OLED Only</option>
                <option value="voice">Browser Calm Voice Only</option>
              </select>
            </div>
            <div>
              <label htmlFor="care-priority" className="block text-[11px] font-bold uppercase tracking-wider text-[var(--text-secondary)] mb-1">
                Priority Level
              </label>
              <select
                id="care-priority"
                name="carePriority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full px-3 py-2 text-sm font-bold bg-[var(--surface-primary)] border-2 border-[var(--border-strong)] text-[var(--text-primary)] focus:outline-none"
              >
                <option value="standard">Standard</option>
                <option value="high">High (Family Escalation)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-4 text-xs font-semibold text-[var(--text-primary)]">
              <label htmlFor="care-repeat-daily" className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  id="care-repeat-daily"
                  name="careRepeatDaily"
                  type="checkbox"
                  checked={repeatDaily}
                  onChange={(e) => setRepeatDaily(e.target.checked)}
                  className="w-4 h-4 accent-[#111]"
                />
                <span>Repeat Daily</span>
              </label>
              <label htmlFor="care-motion-snooze" className="inline-flex items-center gap-2 cursor-pointer" title="Pauses alert for 2 mins if MPU-6050 shows active walking or running">
                <input
                  id="care-motion-snooze"
                  name="careMotionSnooze"
                  type="checkbox"
                  checked={motionSmartSnooze}
                  onChange={(e) => setMotionSmartSnooze(e.target.checked)}
                  className="w-4 h-4 accent-[#111]"
                />
                <span>Motion-Smart Snooze (pause while moving)</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold uppercase tracking-wider bg-[var(--accent-green)] text-[#111111] border-2 border-[var(--border-strong)] shadow-[3px_3px_0px_#111] hover:translate-y-[-1px] active:translate-y-[1px] transition-all disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              <span>{isSaving ? 'Saving...' : 'Add Reminder'}</span>
            </button>
          </div>

          {errorMsg && (
            <p className="text-xs font-bold text-[#EF4444]">{errorMsg}</p>
          )}
        </form>

        {/* Active Schedule List */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              Saved Routines ({schedules.length})
            </h3>
            <button
              type="button"
              onClick={() => onTestReminder(schedules[0] || {
                id: 'demo_preview',
                title: title.trim() || 'Evening Vitamin Dose',
                dose_note: doseNote.trim() || 'Demo hardware buzzer & voice alert',
                schedule_time: scheduleTime,
                alert_mode: 'both',
                motion_smart_snooze: false
              })}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider bg-[#111111] text-white border-2 border-[#111111] shadow-[2px_2px_0px_var(--accent-green)] hover:bg-[#262626] transition-colors"
            >
              <Play className="w-3.5 h-3.5 text-[var(--accent-green)]" />
              <span>Test Alert Now</span>
            </button>
          </div>

          {schedules.length === 0 ? (
            <div className="p-5 border-2 border-dashed border-[var(--border-subtle)] text-center text-xs font-medium text-[var(--text-muted)]">
              No reminders scheduled yet. Add one above or click &quot;Test Alert Now&quot; for an instant ESP32 + Voice preview.
            </div>
          ) : (
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {schedules.map((item) => (
                <div
                  key={item.id}
                  className={`p-3.5 border-2 border-[var(--border-strong)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                    item.enabled ? 'bg-[var(--surface-primary)]' : 'bg-[var(--surface-secondary)] opacity-70'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-bold bg-[#111111] text-white">
                        <Clock className="w-3 h-3 text-[var(--accent-green)]" />
                        {formatTime12h(item.schedule_time)}
                      </span>
                      <span className="font-heading text-sm font-bold text-[var(--text-primary)]">
                        {item.title}
                      </span>
                      {item.priority === 'high' && (
                        <span className="px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase bg-amber-100 text-amber-900 border border-amber-800">
                          High Priority
                        </span>
                      )}
                      {item.dose_note && (
                        <span className="text-xs font-medium text-[var(--text-secondary)]">
                          — {item.dose_note}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      <span className="inline-flex items-center gap-1">
                        {item.alert_mode === 'voice' ? <Volume2 className="w-3 h-3" /> : <Radio className="w-3 h-3" />}
                        {item.alert_mode === 'both' ? 'ESP32 + Voice' : item.alert_mode === 'esp32' ? 'ESP32 Node' : 'Voice Only'}
                      </span>
                      <span>•</span>
                      <span>{item.repeat_daily ? 'Daily' : 'One-Time'}</span>
                      {item.motion_smart_snooze && (
                        <>
                          <span>•</span>
                          <span className="inline-flex items-center gap-1 text-[var(--accent-green-dark)]">
                            <Activity className="w-3 h-3" /> Motion-Smart
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onTestReminder(item)}
                      className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider border-2 border-[var(--border-strong)] bg-[var(--accent-green-bg)] hover:bg-[var(--accent-green)] text-[#111111] transition-colors"
                      title="Trigger ESP32 buzz + voice immediately"
                    >
                      Test Alert
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleSchedule(item.id, !item.enabled)}
                      className={`p-1.5 border-2 border-[var(--border-strong)] transition-colors ${
                        item.enabled ? 'bg-[var(--surface-secondary)] text-[#111]' : 'bg-[var(--surface-primary)] text-[var(--text-muted)]'
                      }`}
                      title={item.enabled ? 'Pause reminder' : 'Enable reminder'}
                    >
                      <Power className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteSchedule(item.id)}
                      className="p-1.5 border-2 border-[var(--border-strong)] bg-[var(--surface-primary)] hover:bg-[#FEE2E2] text-[#B91C1C] transition-colors"
                      title="Delete reminder"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Physiology Correlation Insights (Before -> After Recovery Proof) */}
        <div className="p-4 border-2 border-[var(--border-strong)] bg-[var(--surface-primary)] space-y-2.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[var(--accent-green-dark)]" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              Before → After Body Settlement (Care &amp; Breathing Proof)
            </h3>
          </div>
          {insights.length === 0 ? (
            <p className="text-xs font-medium text-[var(--text-secondary)]">
              When you confirm a routine or finish a 4-7-8 Breathing Reset, AWEN compares your resting heart rate before vs afterwards against your personal resting baseline.
            </p>
          ) : (
            <div className="space-y-2">
              {insights.map((ins, i) => (
                <div key={i} className="text-xs font-medium text-[var(--text-primary)] p-2.5 bg-[var(--surface-secondary)] border border-[var(--border-subtle)] flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[var(--accent-green-dark)] shrink-0 mt-0.5" />
                  <span>{ins.summary}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Opt-In Caregiver / Family Escalation Safety Net */}
        <div className="border-2 border-[var(--border-strong)] bg-[var(--surface-secondary)]">
          <div className="p-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <div>
                <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] block">
                  Caregiver / Family Escalation (Opt-In Safety Net)
                </span>
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  If a High-Priority routine hits 3 snoozes or stays unconfirmed 20 min, send a polite check-in.
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsFamilyOpen(prev => !prev)}
              className="px-3 py-1.5 text-[10px] font-bold uppercase border-2 border-[var(--border-strong)] bg-[var(--surface-primary)] hover:bg-[var(--accent-green-bg)] shrink-0"
            >
              {isFamilyOpen ? 'Hide Setup' : (familyEnabled ? 'Configured ✓' : 'Configure')}
            </button>
          </div>

          {isFamilyOpen && (
            <form onSubmit={handleSaveFamily} className="p-4 pt-2 border-t border-[var(--border-subtle)] space-y-3 bg-[var(--surface-primary)]">
              <label htmlFor="family-safety-enabled" className="inline-flex items-center gap-2 text-xs font-bold text-[var(--text-primary)] cursor-pointer">
                <input
                  id="family-safety-enabled"
                  name="familySafetyEnabled"
                  type="checkbox"
                  checked={familyEnabled}
                  onChange={(e) => setFamilyEnabled(e.target.checked)}
                  className="w-4 h-4 accent-[#111]"
                />
                <span>Enable Opt-In Family Safety Net (for High-Priority routines)</span>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label htmlFor="caregiver-name" className="block text-[10px] font-bold uppercase text-[var(--text-secondary)] mb-1">
                    Caregiver Name
                  </label>
                  <input
                    id="caregiver-name"
                    name="caregiverName"
                    type="text"
                    value={caregiverName}
                    onChange={(e) => setCaregiverName(e.target.value)}
                    placeholder="e.g. Mom / Rohan"
                    className="w-full px-2.5 py-1.5 text-xs bg-[var(--surface-secondary)] border border-[var(--border-strong)]"
                  />
                </div>
                <div>
                  <label htmlFor="tg-bot-token" className="block text-[10px] font-bold uppercase text-[var(--text-secondary)] mb-1">
                    Telegram Bot Token (Optional)
                  </label>
                  <input
                    id="tg-bot-token"
                    name="tgBotToken"
                    type="password"
                    autoComplete="off"
                    value={tgToken}
                    onChange={(e) => setTgToken(e.target.value)}
                    placeholder="123456:ABC-DEF..."
                    className="w-full px-2.5 py-1.5 text-xs bg-[var(--surface-secondary)] border border-[var(--border-strong)]"
                  />
                </div>
                <div>
                  <label htmlFor="tg-chat-id" className="block text-[10px] font-bold uppercase text-[var(--text-secondary)] mb-1">
                    Telegram Chat ID (Optional)
                  </label>
                  <input
                    id="tg-chat-id"
                    name="tgChatId"
                    type="text"
                    value={tgChatId}
                    onChange={(e) => setTgChatId(e.target.value)}
                    placeholder="e.g. 987654321"
                    className="w-full px-2.5 py-1.5 text-xs bg-[var(--surface-secondary)] border border-[var(--border-strong)]"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-[10px] font-bold uppercase bg-[var(--accent-green)] text-[#111] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111]"
                  >
                    Save Safety Net
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await onTestEscalation?.(schedules.find(s => s.priority === 'high') || schedules[0] || {
                        id: null,
                        title: title.trim() || 'High-Priority Care Routine'
                      });
                      setFamilyStatusMsg(res?.telegram_ok ? 'Telegram alert sent & logged to Family Summary.' : 'Logged to Family Care Summary (add Bot Token + Chat ID for live Telegram push).');
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-[10px] font-bold uppercase bg-[#111] text-white border-2 border-[#111]"
                  >
                    <Send className="w-3 h-3 text-[var(--accent-green)]" />
                    <span>Test Escalation Alert</span>
                  </button>
                  {familySettings?.share_code && (
                    <button
                      type="button"
                      onClick={handlePreviewFamilyCard}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[10px] font-bold uppercase bg-[var(--surface-secondary)] border-2 border-[var(--border-strong)]"
                    >
                      <Eye className="w-3 h-3" />
                      <span>{familyPreview ? 'Hide Family Card' : 'Family Care View'}</span>
                    </button>
                  )}
                </div>
                {familySettings?.share_code && (
                  <span className="text-[10px] font-mono text-[var(--text-muted)]">
                    Code: <strong>{familySettings.share_code}</strong>
                  </span>
                )}
              </div>

              {familyStatusMsg && (
                <p className="text-[11px] font-bold text-[var(--accent-green-dark)]">{familyStatusMsg}</p>
              )}

              {familyPreview && (
                <div className="p-3 border border-[var(--border-strong)] bg-[var(--surface-secondary)] text-xs space-y-1">
                  <div className="font-bold text-[var(--text-primary)]">
                    Family Care Summary for {familyPreview.care_person} (Caregiver: {familyPreview.caregiver_name})
                  </div>
                  <div className="text-[11px] text-[var(--text-secondary)]">
                    Baseline HR: {familyPreview.resting_baseline_hr} BPM · Latest: {familyPreview.latest_reading ? `${familyPreview.latest_reading.heart_rate} BPM (${familyPreview.latest_reading.activity})` : 'Awaiting sensor'}
                  </div>
                </div>
              )}

              {familyEscalations.length > 0 && (
                <div className="space-y-1 pt-1">
                  <span className="text-[10px] font-bold uppercase text-[var(--text-muted)] block">
                    Recent Family Check-In Escalations
                  </span>
                  {familyEscalations.slice(0, 3).map((esc) => (
                    <div key={esc.id} className="p-2 text-[11px] bg-amber-50 border border-amber-300 flex items-center justify-between gap-2">
                      <span className="font-semibold text-amber-950 truncate">
                        {esc.title} — {esc.reason} ({esc.telemetry_snapshot})
                      </span>
                      <span className="text-[9px] font-mono font-bold uppercase shrink-0">
                        {esc.telegram_ok ? 'Telegram Sent' : 'Logged'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </form>
          )}
        </div>

        {/* Recent Action Logs */}
        {careLogs.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Recent Confirmations
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {careLogs.slice(0, 4).map((log) => (
                <div key={log.id} className="px-3 py-2 border border-[var(--border-subtle)] bg-[var(--surface-secondary)] flex items-center justify-between text-xs">
                  <span className="font-bold text-[var(--text-primary)] truncate mr-2">{log.title}</span>
                  <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 bg-[var(--surface-primary)] border border-[var(--border-strong)] shrink-0">
                    {log.status}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
