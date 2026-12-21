import { prisma } from "./prisma";
import { nowFloating } from "./dates";
import { sendShiftReminderEmail } from "./email";

/**
 * Email a reminder for every confirmed signup whose slot starts within the
 * next 24 hours (in the org's zone). Idempotent: each signup is claimed with
 * reminderSentAt before sending, so overlapping or repeated runs never
 * double-send. Safe to run at any cadence (hourly recommended).
 */
export async function runShiftReminders(now: Date = new Date()) {
  // Floating times are wall-clock values; a ±14h pad around real UTC covers every zone.
  const candidates = await prisma.volunteerSlotSignup.findMany({
    where: {
      status: "CONFIRMED",
      reminderSentAt: null,
      slot: { startTime: { gt: new Date(now.getTime() - 14 * 3600000), lte: new Date(now.getTime() + 38 * 3600000) } },
    },
    include: {
      slot: {
        include: {
          shift: {
            select: {
              title: true,
              event: { select: { name: true, location: true, org: { select: { name: true, slug: true, timezone: true } } } },
            },
          },
        },
      },
    },
  });

  const due = candidates.filter((s) => {
    const nowF = nowFloating(s.slot.shift.event.org.timezone, now);
    return s.slot.startTime > nowF && s.slot.startTime.getTime() <= nowF.getTime() + 24 * 3600000;
  });

  // One email per person per slot, naming everyone on their signup.
  const groups = new Map<string, typeof due>();
  for (const s of due) {
    const key = `${s.slotId}|${s.volunteerEmail}`;
    groups.set(key, [...(groups.get(key) || []), s]);
  }

  let sent = 0;
  let failed = 0;
  for (const group of groups.values()) {
    const claim = await prisma.volunteerSlotSignup.updateMany({
      where: { id: { in: group.map((g) => g.id) }, reminderSentAt: null },
      data: { reminderSentAt: now },
    });
    if (claim.count === 0) continue;
    const first = group[0];
    try {
      const res = await sendShiftReminderEmail({
        to: first.volunteerEmail,
        names: group.map((g) => g.familyMemberName || g.volunteerName),
        shiftTitle: first.slot.shift.title,
        eventName: first.slot.shift.event.name,
        location: first.slot.shift.event.location,
        orgName: first.slot.shift.event.org.name,
        orgSlug: first.slot.shift.event.org.slug,
        slotStart: first.slot.startTime,
        slotEnd: first.slot.endTime,
      });
      if (res && "error" in res && res.error) throw new Error(String(res.error.message || res.error));
      sent++;
    } catch (e) {
      // Release the claim so the next run retries.
      await prisma.volunteerSlotSignup.updateMany({ where: { id: { in: group.map((g) => g.id) } }, data: { reminderSentAt: null } });
      console.error("Shift reminder failed:", e);
      failed++;
    }
  }
  return { due: due.length, sent, failed };
}
