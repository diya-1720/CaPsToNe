/**
 * Indian Standard Time (IST, UTC+5:30) Formatting Utilities
 * Enforces clean 12-hour AM/PM formatting with unambiguous IST designation.
 */

export const IST_TIMEZONE = 'Asia/Kolkata';

/**
 * Safely parse UTC/ISO/SQLite timestamp strings.
 * SQLite datetime('now') and Python datetime.utcnow().isoformat() omit trailing 'Z'.
 */
export function parseUtcDate(dateOrStr) {
  if (!dateOrStr) return null;
  if (dateOrStr instanceof Date) return isNaN(dateOrStr.getTime()) ? null : dateOrStr;

  const raw = String(dateOrStr).trim();
  if (!raw) return null;

  // Already formatted IST string like "05 Dec 2026, 01:55:00 PM IST"
  if (raw.endsWith('IST')) {
    const cleaned = raw.replace(/\s+IST$/, '');
    const parsed = new Date(cleaned);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  let normalized = raw;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(normalized)) {
    normalized = normalized.replace(' ', 'T');
  }
  if (/^\d{4}-\d{2}-\d{2}T/.test(normalized) && !/[Z+\-]\d{0,4}:?\d{0,2}$/.test(normalized)) {
    normalized += 'Z';
  }

  const d = new Date(normalized);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * Check whether a timestamp falls on today's calendar day in IST (Asia/Kolkata).
 */
export function isTodayIST(dateOrStr) {
  const d = parseUtcDate(dateOrStr);
  if (!d) return false;
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: IST_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
    return fmt.format(d) === fmt.format(new Date());
  } catch {
    return d.toDateString() === new Date().toDateString();
  }
}

/**
 * Format a Date or date string to 12-hour IST time with AM/PM
 * Example output: "07:35:13 PM IST" (or "07:35 PM IST" if includeSeconds is false)
 */
export function formatISTTime(dateOrStr, includeSeconds = true) {
  if (!dateOrStr) return '--';
  const d = parseUtcDate(dateOrStr);
  if (!d) return String(dateOrStr);

  const options = {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  };
  if (includeSeconds) {
    options.second = '2-digit';
  }

  try {
    const formatted = d.toLocaleTimeString('en-US', options);
    return `${formatted} IST`;
  } catch {
    return `${d.toLocaleTimeString()} IST`;
  }
}

/**
 * Format a Date or date string to full IST Date & Time with AM/PM
 * Example output: "23 Sep 2026, 07:35:13 PM IST"
 */
export function formatISTDateTime(dateOrStr, includeSeconds = true) {
  if (!dateOrStr) return '--';
  const d = parseUtcDate(dateOrStr);
  if (!d) return String(dateOrStr);

  const dateOptions = {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  };

  const timeOptions = {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  };
  if (includeSeconds) {
    timeOptions.second = '2-digit';
  }

  try {
    const datePart = d.toLocaleDateString('en-US', dateOptions);
    const timePart = d.toLocaleTimeString('en-US', timeOptions);
    return `${datePart}, ${timePart} IST`;
  } catch {
    return `${d.toLocaleString()} IST`;
  }
}

/**
 * Format a Date or date string to short IST Date
 * Example output: "23 Sep 2026"
 */
export function formatISTDate(dateOrStr) {
  if (!dateOrStr) return '--';
  const d = parseUtcDate(dateOrStr);
  if (!d) return String(dateOrStr);

  const dateOptions = {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric'
  };

  try {
    return d.toLocaleDateString('en-US', dateOptions);
  } catch (e) {
    return d.toLocaleDateString();
  }
}

/**
 * Get current system time formatted as full IST Date and Time
 */
export function getNowISTDateTime(includeSeconds = true) {
  return formatISTDateTime(new Date(), includeSeconds);
}

/**
 * Get current system time formatted as 12-hour IST time
 */
export function getNowISTTime(includeSeconds = true) {
  return formatISTTime(new Date(), includeSeconds);
}
