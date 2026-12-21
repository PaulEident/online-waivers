/**
 * Format event date(s) for display.
 * Single day: "Saturday, March 14, 2026"
 * Multi-day same month: "March 14 – 16, 2026"
 * Multi-day different months: "March 14 – April 2, 2026"
 * Multi-day different years: "December 30, 2026 – January 2, 2027"
 */
export function formatEventDate(
  startDate: Date | string | null | undefined,
  endDate?: Date | string | null | undefined,
  options?: { short?: boolean }
): string {
  if (!startDate) return "No date set";

  const start = new Date(startDate);
  const end = endDate ? new Date(endDate) : null;

  if (!end || start.toISOString().slice(0, 10) === end.toISOString().slice(0, 10)) {
    // Single day
    if (options?.short) {
      return start.toLocaleDateString("en-US", {
        timeZone: "UTC",
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
      });
    }
    return start.toLocaleDateString("en-US", {
      timeZone: "UTC",
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }

  // Multi-day
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const sameMonth = sameYear && start.getUTCMonth() === end.getUTCMonth();

  if (sameMonth) {
    const month = start.toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
    return `${month} ${start.getUTCDate()} – ${end.getUTCDate()}, ${start.getUTCFullYear()}`;
  }

  if (sameYear) {
    const startStr = start.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
    const endStr = end.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });
    return `${startStr} – ${endStr}, ${start.getUTCFullYear()}`;
  }

  const startStr = start.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const endStr = end.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  return `${startStr} – ${endStr}`;
}

/**
 * Format event date for waiver template variables.
 * Returns a concise date string or range.
 */
export function formatEventDateForTemplate(
  startDate: Date | string | null | undefined,
  endDate?: Date | string | null | undefined
): string {
  if (!startDate) return "TBD";

  const start = new Date(startDate);
  const end = endDate ? new Date(endDate) : null;

  if (!end || start.toISOString().slice(0, 10) === end.toISOString().slice(0, 10)) {
    return start.toLocaleDateString("en-US", { timeZone: "UTC" });
  }

  return `${start.toLocaleDateString("en-US", { timeZone: "UTC" })} – ${end.toLocaleDateString("en-US", { timeZone: "UTC" })}`;
}

// ──────────────────────────────────────────
// Time zones
//
// Event dates and shift/slot times are stored as "floating" wall-clock times:
// what the organizer typed (e.g. 6:00 PM) is saved in the UTC fields, and is
// displayed with UTC formatting. That's correct for display, but comparing
// those values against the real current time is off by the org's UTC offset
// (a 6 PM Central slot would "start" at noon). Use these helpers instead.
//
// Volunteer time logs (clock in/out) are real instants.
// ──────────────────────────────────────────

export const DEFAULT_TIMEZONE = "America/Chicago";

export const US_TIMEZONES: { value: string; label: string }[] = [
  { value: "America/New_York", label: "Eastern (New York)" },
  { value: "America/Detroit", label: "Eastern (Michigan)" },
  { value: "America/Chicago", label: "Central (Chicago)" },
  { value: "America/Menominee", label: "Central (Upper Peninsula, MI)" },
  { value: "America/Denver", label: "Mountain (Denver)" },
  { value: "America/Phoenix", label: "Mountain – no DST (Phoenix)" },
  { value: "America/Los_Angeles", label: "Pacific (Los Angeles)" },
  { value: "America/Anchorage", label: "Alaska" },
  { value: "Pacific/Honolulu", label: "Hawaii" },
];

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function safeTz(tz: string | null | undefined): string {
  return tz && isValidTimeZone(tz) ? tz : DEFAULT_TIMEZONE;
}

/** Wall-clock parts of a real instant in `tz`. */
function partsInTz(instant: Date, tz: string) {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTz(tz),
    hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  const p: Record<string, number> = {};
  for (const { type, value } of fmt.formatToParts(instant)) {
    if (type !== "literal") p[type] = parseInt(value, 10);
  }
  return p as { year: number; month: number; day: number; hour: number; minute: number; second: number };
}

/** A real instant re-expressed as a floating wall-clock Date in `tz`. */
export function instantToFloating(instant: Date, tz: string | null | undefined): Date {
  const p = partsInTz(instant, safeTz(tz));
  return new Date(Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, instant.getUTCMilliseconds()));
}

/** "Now" as a floating wall-clock Date in `tz` — compare against event/slot times. */
export function nowFloating(tz: string | null | undefined, now: Date = new Date()): Date {
  return instantToFloating(now, tz);
}

/** The real instant for a floating wall-clock Date (or "YYYY-MM-DDTHH:MM" string) in `tz`. */
export function floatingToInstant(floating: Date | string, tz: string | null | undefined): Date {
  const f = typeof floating === "string" ? parseFloating(floating) : floating;
  if (isNaN(f.getTime())) return f;
  // Iterate: guess = floating-as-UTC, then correct by the zone offset at that instant (twice handles DST edges).
  let guess = new Date(f.getTime());
  for (let i = 0; i < 2; i++) {
    const offset = instantToFloating(guess, tz).getTime() - guess.getTime();
    guess = new Date(f.getTime() - offset);
  }
  return guess;
}

/** Parse "YYYY-MM-DDTHH:MM[:SS]" as a floating (UTC-field) Date, independent of the server's zone. */
export function parseFloating(s: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?/.exec(s || "");
  if (!m) return new Date(NaN);
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)));
}

/** Format a real instant in the org's zone, e.g. "6:05 PM". */
export function formatInTz(instant: Date, tz: string | null | undefined, opts: Intl.DateTimeFormatOptions): string {
  return instant.toLocaleString("en-US", { ...opts, timeZone: safeTz(tz) });
}

/** Format a floating wall-clock Date (event/slot times) — always via UTC fields. */
export function formatFloating(floating: Date | string, opts: Intl.DateTimeFormatOptions): string {
  return new Date(floating).toLocaleString("en-US", { ...opts, timeZone: "UTC" });
}
