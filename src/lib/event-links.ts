/** Paths for an event's public pages, and validation of paths we send people back to. */

/** The event's waiver page. Pass `next` to return somewhere (e.g. shift signup) after signing. */
export function eventWaiverPath(orgSlug: string, eventSlug: string, next?: string): string {
  const path = `/events/${encodeURIComponent(orgSlug)}/${encodeURIComponent(eventSlug)}`;
  return next ? `${path}?next=${encodeURIComponent(next)}` : path;
}

/** The event's volunteer shift signup page. */
export function eventVolunteerPath(orgSlug: string, eventSlug: string): string {
  return `/events/${encodeURIComponent(orgSlug)}/${encodeURIComponent(eventSlug)}/volunteer`;
}

/**
 * Returns `raw` if it's a path to one of our public volunteer/event pages, else
 * null. An allowlist, so a crafted link can't bounce someone to another site.
 */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 500) return null;
  return /^\/(volunteer|events)\/[A-Za-z0-9/_-]*(\?[A-Za-z0-9=&_%.-]*)?$/.test(raw) ? raw : null;
}

export function withQueryParam(path: string, key: string, value: string): string {
  return `${path}${path.includes("?") ? "&" : "?"}${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
}
