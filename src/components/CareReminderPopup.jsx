import React from 'react';
import { Pill, CheckCircle2, AlarmClock, X, Volume2, VolumeX, Radio } from 'lucide-react';

const formatTime12h = (hhmm) => {
  if (!hhmm || !hhmm.includes(':')) return hhmm || 'Now';
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mStr} ${ampm}`;
};

export const CareReminderPopup = ({
  activeReminder,
  isModalOpen = false,
  hwStatusText = '',
  isVoiceMuted = false,
  onToggleVoiceMute,
  onTaken,
  onSnooze,
  onDismiss
}) => {
  if (!activeReminder || isModalOpen) return null;

  return (
    <div
      className="fixed z-[60] w-[calc(100vw-2rem)] max-w-sm neo-surface border-2 border-[var(--border-strong)] shadow-[6px_6px_0px_#111] overflow-hidden animate-fadeIn bottom-24 lg:bottom-6 right-4 sm:right-6"
    >
      {/* Top Banner */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-[var(--accent-green)] border-b-2 border-[var(--border-strong)]">
        <div className="flex items-center gap-2 text-[#111111]">
          <Pill className="w-4 h-4" />
          <span className="text-xs font-bold uppercase tracking-wider">Care Routine Time</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onToggleVoiceMute}
            className="p-1 bg-[#FFFFFF]/80 border border-[#111111] hover:bg-white transition-colors"
            title={isVoiceMuted ? 'Unmute calm voice prompt' : 'Mute voice prompt'}
          >
            {isVoiceMuted ? <VolumeX className="w-3.5 h-3.5 text-[#111]" /> : <Volume2 className="w-3.5 h-3.5 text-[#111]" />}
          </button>
          <button
            type="button"
            onClick={onDismiss}
            className="p-1 bg-[#FFFFFF]/80 border border-[#111111] hover:bg-white transition-colors"
            title="Dismiss"
          >
            <X className="w-3.5 h-3.5 text-[#111]" />
          </button>
        </div>
      </div>

      {/* Body */}
      <div className="p-4 space-y-3 bg-[var(--surface-primary)]">
        <div>
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-heading text-lg font-bold text-[var(--text-primary)] leading-tight">
              {activeReminder.title}
            </h4>
            <span className="px-2 py-0.5 text-[10px] font-bold bg-[#111111] text-white shrink-0">
              {formatTime12h(activeReminder.schedule_time)}
            </span>
          </div>
          {activeReminder.dose_note && (
            <p className="text-xs font-medium text-[var(--text-secondary)] mt-1">
              {activeReminder.dose_note}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 px-2.5 py-1.5 bg-[var(--surface-secondary)] border border-[var(--border-subtle)] text-[11px] font-semibold text-[var(--text-secondary)]">
          <Radio className="w-3.5 h-3.5 text-[var(--accent-green-dark)] shrink-0" />
          <span>
            {hwStatusText || 'Press ESP32 BOOT button (GPIO 0) or confirm below.'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => onTaken(activeReminder)}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-bold uppercase tracking-wider bg-[var(--accent-green)] hover:bg-[#26d466] text-[#111111] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Taken</span>
          </button>
          <button
            type="button"
            onClick={() => onSnooze(activeReminder)}
            className="inline-flex items-center justify-center gap-1.5 py-2.5 px-3 text-xs font-bold uppercase tracking-wider bg-[var(--surface-secondary)] hover:bg-[var(--surface-primary)] text-[var(--text-primary)] border-2 border-[var(--border-strong)] shadow-[2px_2px_0px_#111] transition-all"
          >
            <AlarmClock className="w-4 h-4" />
            <span>Snooze 10m</span>
          </button>
        </div>
      </div>
    </div>
  );
};
