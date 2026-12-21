/**
 * Event RSVP helpers. Signing the waiver before the event *is* the RSVP;
 * events can also offer 30-minute arrival times from start to end so
 * organizers can see when people plan to show up.
 *
 * All times here are floating wall-clock Dates (UTC fields), like Event.date.
 */
import { nowFloating, formatFloating } from "./dates";

export type RsvpModeValue = "OFF" | "OPTIONAL" | "REQUIRED";
export const RSVP_SLOT_MINUTES = 30;
const MAX_SLOTS = 48; // 24 hours of 30-minute slots

/** Arrival slot starts: every 30 minutes from start, strictly before end. */
export function arrivalSlots(start: Date | null | undefined, end: Date | null | undefined): Date[] {
  if (!start || !end || end <= start) return [];
  const slots: Date[] = [];
  for (let t = start.getTime(); t < end.getTime() && slots.length < MAX_SLOTS; t += RSVP_SLOT_MINUTES * 60000) {
    slots.push(new Date(t));
  }
  return slots;
}

/** "YYYY-MM-DDTHH:MM" key for a floating slot time (stable across client/server). */
export function slotKey(d: Date): string {
  return d.toISOString().slice(0, 16);
}

export function formatSlotLabel(d: Date): string {
  return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

export interface RsvpState {
  mode: RsvpModeValue;
  /** True until the event starts (and only when RSVP is on and the event has a start). */
  open: boolean;
  /** Arrival choices while open; empty when the event has no end time. */
  slots: Date[];
}

export function rsvpState(
  event: { rsvpMode: RsvpModeValue; date: Date | null; endDate: Date | null },
  timezone: string,
  now: Date = nowFloating(timezone)
): RsvpState {
  const open = event.rsvpMode !== "OFF" && !!event.date && now < event.date;
  return { mode: event.rsvpMode, open, slots: open ? arrivalSlots(event.date, event.endDate) : [] };
}

/**
 * Validate a submitted arrival choice against the event's current RSVP state.
 * Returns the floating Date to store, null for "no choice", or an error.
 */
export function resolveArrivalChoice(
  state: RsvpState,
  submitted: string | null | undefined
): { arrivalTime: Date | null } | { error: string } {
  // Once the event has started (or RSVP is off) the picker is gone: ignore
  // whatever a stale form sent rather than failing a walk-up signature.
  if (!state.open || state.slots.length === 0) return { arrivalTime: null };
  if (!submitted) {
    return state.mode === "REQUIRED" ? { error: "Please choose your arrival time" } : { arrivalTime: null };
  }
  const match = state.slots.find((s) => slotKey(s) === submitted);
  if (!match) return { error: "Please choose one of the listed arrival times" };
  return { arrivalTime: match };
}

export function describeArrival(d: Date | null | undefined): string {
  return d ? formatFloating(d, { hour: "numeric", minute: "2-digit" }) : "";
}
