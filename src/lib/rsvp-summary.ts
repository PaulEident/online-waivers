import { prisma } from "./prisma";
import { arrivalSlots, slotKey, formatSlotLabel } from "./rsvp";
import { floatingToInstant } from "./dates";

export interface RsvpSummary {
  /** Waivers signed before the event started. */
  rsvpWaivers: number;
  /** People on those waivers (signer + family members). */
  rsvpPeople: number;
  /** All waivers / people, including day-of signatures. */
  totalWaivers: number;
  totalPeople: number;
  slots: { key: string; label: string; waivers: number; people: number }[];
  noTime: { waivers: number; people: number };
}

function peopleOn(familyMembers: unknown): number {
  return 1 + (Array.isArray(familyMembers) ? familyMembers.length : 0);
}

/** Caller must have already checked org access. */
export async function getRsvpSummary(event: {
  id: string;
  date: Date | null;
  endDate: Date | null;
  timezone: string;
}): Promise<RsvpSummary> {
  const waivers = await prisma.waiver.findMany({
    where: { eventId: event.id },
    select: { signedAt: true, arrivalTime: true, familyMembers: true },
  });
  const startInstant = event.date ? floatingToInstant(event.date, event.timezone) : null;
  const slots = arrivalSlots(event.date, event.endDate).map((d) => ({
    key: slotKey(d),
    label: formatSlotLabel(d),
    waivers: 0,
    people: 0,
  }));
  const byKey = new Map(slots.map((s) => [s.key, s]));
  const summary: RsvpSummary = {
    rsvpWaivers: 0,
    rsvpPeople: 0,
    totalWaivers: waivers.length,
    totalPeople: 0,
    slots,
    noTime: { waivers: 0, people: 0 },
  };
  for (const w of waivers) {
    const n = peopleOn(w.familyMembers);
    summary.totalPeople += n;
    const isRsvp = startInstant ? w.signedAt < startInstant : false;
    if (!isRsvp) continue;
    summary.rsvpWaivers += 1;
    summary.rsvpPeople += n;
    const slot = w.arrivalTime ? byKey.get(slotKey(w.arrivalTime)) : undefined;
    if (slot) {
      slot.waivers += 1;
      slot.people += n;
    } else {
      summary.noTime.waivers += 1;
      summary.noTime.people += n;
    }
  }
  return summary;
}
