/**
 * Shared shift-signup internals. Deliberately NOT a "use server" module:
 * these take a transaction client and must never be callable from the browser.
 */
import { prisma } from "./prisma";
import { Prisma } from "@prisma/client";
import { sendWaitlistPromotionEmail } from "./email";

// ──────────────────────────────────────────
// Waitlist helpers
// ──────────────────────────────────────────

export type Tx = Prisma.TransactionClient;

/** Email everyone just promoted off a slot's waitlist. */
export async function emailPromoted(slotId: string, promoted: { volunteerEmail: string; volunteerName: string; familyMemberName: string }[]) {
  if (promoted.length === 0) return;
  const slot = await prisma.volunteerSlot.findUnique({
    where: { id: slotId },
    include: { shift: { include: { event: { select: { name: true, slug: true, org: { select: { name: true, slug: true } } } } } } },
  });
  if (!slot) return;
  for (const p of promoted) {
    try {
      await sendWaitlistPromotionEmail(
        p.volunteerEmail,
        p.familyMemberName || p.volunteerName,
        slot.shift.title,
        slot.shift.event.name,
        slot.shift.event.org.name,
        slot.startTime,
        slot.endTime,
        slot.shift.event.org.slug,
        slot.shift.event.slug
      );
    } catch (e) {
      console.error("Waitlist promotion email error:", e);
    }
  }
}

/** Run a transaction at Serializable isolation, retrying write conflicts (P2034). */
export async function serializable<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await prisma.$transaction(fn, { isolationLevel: "Serializable" });
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "P2034" && attempt < 4) {
        await new Promise((r) => setTimeout(r, 30 * (attempt + 1) + Math.random() * 50));
        continue;
      }
      throw e;
    }
  }
}

/**
 * Promote waitlisted signups into open spots (up to maxVolunteers) and
 * renumber whoever is still waiting as 1..n. Returns the promoted signups so
 * the caller can email them after the transaction commits.
 */
export async function fillOpenSpots(tx: Tx, slotId: string, maxVolunteers: number) {
  const confirmed = await tx.volunteerSlotSignup.count({ where: { slotId, status: "CONFIRMED" } });
  const waitlisted = await tx.volunteerSlotSignup.findMany({
    where: { slotId, status: "WAITLISTED" },
    orderBy: [{ waitlistPosition: "asc" }, { createdAt: "asc" }],
  });
  const open = Math.max(0, maxVolunteers - confirmed);
  const promoted = waitlisted.slice(0, open);
  const remaining = waitlisted.slice(open);
  for (const p of promoted) {
    await tx.volunteerSlotSignup.update({ where: { id: p.id }, data: { status: "CONFIRMED", waitlistPosition: null } });
  }
  for (let i = 0; i < remaining.length; i++) {
    if (remaining[i].waitlistPosition !== i + 1) {
      await tx.volunteerSlotSignup.update({ where: { id: remaining[i].id }, data: { waitlistPosition: i + 1 } });
    }
  }
  return promoted;
}

/**
 * Give one person a spot (or the next waitlist position) in a slot. Throws
 * Error("ALREADY") if they already hold an active signup there.
 */
export async function placeSignup(
  tx: Tx,
  opts: { slotId: string; maxVolunteers: number; email: string; volunteerName: string; familyMemberName: string }
): Promise<{ status: "CONFIRMED" | "WAITLISTED"; position?: number }> {
  const { slotId, email, familyMemberName } = opts;
  const existing = await tx.volunteerSlotSignup.findUnique({
    where: { slotId_volunteerEmail_familyMemberName: { slotId, volunteerEmail: email, familyMemberName } },
  });
  if (existing && existing.status !== "CANCELLED") throw new Error("ALREADY");
  if (existing) await tx.volunteerSlotSignup.delete({ where: { id: existing.id } });

  const confirmedCount = await tx.volunteerSlotSignup.count({ where: { slotId, status: "CONFIRMED" } });
  if (confirmedCount < opts.maxVolunteers) {
    await tx.volunteerSlotSignup.create({
      data: { slotId, volunteerEmail: email, volunteerName: opts.volunteerName, familyMemberName, status: "CONFIRMED" },
    });
    return { status: "CONFIRMED" };
  }
  const maxPos = await tx.volunteerSlotSignup.aggregate({
    where: { slotId, status: "WAITLISTED" },
    _max: { waitlistPosition: true },
  });
  const position = (maxPos._max.waitlistPosition ?? 0) + 1;
  await tx.volunteerSlotSignup.create({
    data: {
      slotId,
      volunteerEmail: email,
      volunteerName: opts.volunteerName,
      familyMemberName,
      status: "WAITLISTED",
      waitlistPosition: position,
    },
  });
  return { status: "WAITLISTED", position };
}
