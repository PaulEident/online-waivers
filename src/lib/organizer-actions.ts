"use server";

/**
 * Organizer tools: manage signups on volunteers' behalf, message volunteers,
 * reschedule and duplicate, and day-of check-in by waiver.
 */
import { prisma } from "./prisma";
import { revalidatePath } from "next/cache";
import { requireOrgAccess, requireEventAccess } from "./actions";
import { serializable, fillOpenSpots, emailPromoted, placeSignup } from "./slot-core";
import { getVolunteerProfile, matchFamilyMember } from "./volunteer-profile";
import {
  sendShiftSignupSummaryEmail,
  sendShiftCancellationEmail,
  sendOrganizerMessageEmail,
  sendShiftRescheduledEmail,
} from "./email";
import { parseFloating, nowFloating } from "./dates";
import { rateLimit } from "./rate-limit";
import { recordAudit } from "./audit";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function loadSlot(slotId: string) {
  return prisma.volunteerSlot.findUnique({
    where: { id: slotId },
    include: {
      shift: {
        include: {
          event: {
            select: {
              id: true,
              orgId: true,
              slug: true,
              name: true,
              location: true,
              org: { select: { name: true, slug: true, timezone: true } },
            },
          },
        },
      },
    },
  });
}

type LoadedSlot = NonNullable<Awaited<ReturnType<typeof loadSlot>>>;

function revalidateEvent(slot: LoadedSlot) {
  revalidatePath(`/admin/org/${slot.shift.event.orgId}/events/${slot.shift.event.id}`);
}

async function emailSummary(slot: LoadedSlot, email: string, signerName: string, name: string, status: "CONFIRMED" | "WAITLISTED") {
  try {
    await sendShiftSignupSummaryEmail({
      email,
      signerName,
      confirmed: status === "CONFIRMED" ? [name] : [],
      waitlisted: status === "WAITLISTED" ? [name] : [],
      shiftTitle: slot.shift.title,
      shiftDescription: slot.shift.description,
      eventName: slot.shift.event.name,
      eventSlug: slot.shift.event.slug,
      location: slot.shift.event.location,
      orgName: slot.shift.event.org.name,
      orgSlug: slot.shift.event.org.slug,
      timezone: slot.shift.event.org.timezone,
      slotId: slot.id,
      slotStart: slot.startTime,
      slotEnd: slot.endTime,
    });
  } catch (e) {
    console.error("Admin signup email error:", e);
  }
}

// ──────────────────────────────────────────
// Signups on a volunteer's behalf
// ──────────────────────────────────────────

/**
 * Add someone with a signed waiver in this org to a slot. They get a spot if
 * one is open, otherwise the waitlist (raise capacity to force them in).
 */
export async function adminAddSignup(slotId: string, emailInput: string, familyMemberInput: string = "") {
  const slot = await loadSlot(slotId);
  if (!slot) return { error: "Slot not found" };
  const actor = await requireOrgAccess(slot.shift.event.orgId);

  const email = emailInput.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { error: "Enter a valid email" };
  const profile = await getVolunteerProfile(slot.shift.event.orgId, email);
  if (!profile) return { error: `${email} hasn't signed a waiver for ${slot.shift.event.org.name} yet` };
  const familyMemberName = matchFamilyMember(profile, familyMemberInput);
  if (familyMemberName === null) return { error: `${familyMemberInput} isn't on ${profile.name}'s waiver` };

  try {
    const r = await serializable((tx) =>
      placeSignup(tx, { slotId, maxVolunteers: slot.maxVolunteers, email, volunteerName: profile.name, familyMemberName })
    );
    await emailSummary(slot, email, profile.name, familyMemberName || profile.name, r.status);
    await recordAudit({
      orgId: slot.shift.event.orgId, actor, action: "signup.add", targetType: "slot", targetId: slotId,
      summary: `Added ${familyMemberName || profile.name} <${email}> to ${slot.shift.title} (${r.status.toLowerCase()})`,
    });
    revalidateEvent(slot);
    return { success: true, status: r.status };
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY") return { error: "Already signed up for this slot" };
    console.error("adminAddSignup failed:", e);
    return { error: "Couldn't add the signup. Please try again." };
  }
}

/** Remove a signup (and notify the volunteer). Promotes from the waitlist. */
export async function adminRemoveSignup(signupId: string, notify: boolean = true) {
  const signup = await prisma.volunteerSlotSignup.findUnique({ where: { id: signupId } });
  if (!signup) return { error: "Signup not found" };
  const slot = await loadSlot(signup.slotId);
  if (!slot) return { error: "Slot not found" };
  const actor = await requireOrgAccess(slot.shift.event.orgId);

  const tz = slot.shift.event.org.timezone;
  const promoted = await serializable(async (tx) => {
    const res = await tx.volunteerSlotSignup.updateMany({
      where: { id: signupId, status: { not: "CANCELLED" } },
      data: { status: "CANCELLED", cancelledAt: new Date(), waitlistPosition: null },
    });
    if (res.count === 0) return null;
    const started = slot.startTime <= nowFloating(tz);
    return fillOpenSpots(tx, slot.id, started ? 0 : slot.maxVolunteers);
  });
  if (promoted === null) return { error: "Already removed" };
  await recordAudit({
    orgId: slot.shift.event.orgId, actor, action: "signup.remove", targetType: "signup", targetId: signupId,
    summary: `Removed ${signup.familyMemberName || signup.volunteerName} <${signup.volunteerEmail}> from ${slot.shift.title}`,
  });

  if (notify) {
    try {
      await sendShiftCancellationEmail(
        signup.volunteerEmail,
        signup.familyMemberName || signup.volunteerName,
        slot.shift.title,
        slot.shift.event.name,
        slot.shift.event.org.name,
        slot.startTime,
        slot.endTime,
        slot.shift.event.org.slug,
        slot.shift.event.slug
      );
    } catch (e) {
      console.error("Removal email error:", e);
    }
  }
  await emailPromoted(slot.id, promoted);
  revalidateEvent(slot);
  return { success: true };
}

/** Move a signup to another slot of the same event. */
export async function adminMoveSignup(signupId: string, targetSlotId: string) {
  const signup = await prisma.volunteerSlotSignup.findUnique({ where: { id: signupId } });
  if (!signup || signup.status === "CANCELLED") return { error: "Signup not found" };
  if (signup.slotId === targetSlotId) return { error: "Choose a different slot" };
  const [from, to] = await Promise.all([loadSlot(signup.slotId), loadSlot(targetSlotId)]);
  if (!from || !to) return { error: "Slot not found" };
  if (from.shift.event.id !== to.shift.event.id) return { error: "Slots must be in the same event" };
  const actor = await requireOrgAccess(from.shift.event.orgId);

  const tz = from.shift.event.org.timezone;
  try {
    const { placed, promoted } = await serializable(async (tx) => {
      const placed = await placeSignup(tx, {
        slotId: to.id,
        maxVolunteers: to.maxVolunteers,
        email: signup.volunteerEmail,
        volunteerName: signup.volunteerName,
        familyMemberName: signup.familyMemberName,
      });
      await tx.volunteerSlotSignup.update({
        where: { id: signup.id },
        data: { status: "CANCELLED", cancelledAt: new Date(), waitlistPosition: null },
      });
      const started = from.startTime <= nowFloating(tz);
      const promoted = await fillOpenSpots(tx, from.id, started ? 0 : from.maxVolunteers);
      return { placed, promoted };
    });
    await emailSummary(to, signup.volunteerEmail, signup.volunteerName, signup.familyMemberName || signup.volunteerName, placed.status);
    await emailPromoted(from.id, promoted);
    await recordAudit({
      orgId: from.shift.event.orgId, actor, action: "signup.move", targetType: "signup", targetId: signupId,
      summary: `Moved ${signup.familyMemberName || signup.volunteerName} <${signup.volunteerEmail}> to ${to.shift.title} (${placed.status.toLowerCase()})`,
    });
    revalidateEvent(from);
    return { success: true, status: placed.status };
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY") return { error: "They're already in that slot" };
    console.error("adminMoveSignup failed:", e);
    return { error: "Couldn't move the signup. Please try again." };
  }
}

// ──────────────────────────────────────────
// Reschedule a shift (keeps signups)
// ──────────────────────────────────────────

/**
 * Move a whole shift (and every slot in it) so it starts at `newStart`
 * ("YYYY-MM-DDTHH:MM", org-local). Signups are kept and notified.
 */
export async function rescheduleShift(shiftId: string, newStart: string, notify: boolean = true) {
  const shift = await prisma.volunteerShift.findUnique({
    where: { id: shiftId },
    include: {
      slots: { include: { signups: { where: { status: { in: ["CONFIRMED", "WAITLISTED"] } } } } },
      event: { select: { id: true, orgId: true, name: true, org: { select: { name: true, slug: true } } } },
    },
  });
  if (!shift) return { error: "Shift not found" };
  const actor = await requireOrgAccess(shift.event.orgId);

  const start = parseFloating(newStart);
  if (isNaN(start.getTime())) return { error: "Invalid start time" };
  const delta = start.getTime() - shift.startTime.getTime();
  if (delta === 0) return { success: true };
  const shiftBy = (d: Date) => new Date(d.getTime() + delta);

  await prisma.$transaction([
    prisma.volunteerShift.update({
      where: { id: shift.id },
      data: { startTime: shiftBy(shift.startTime), endTime: shiftBy(shift.endTime) },
    }),
    ...shift.slots.map((slot) =>
      prisma.volunteerSlot.update({
        where: { id: slot.id },
        data: { startTime: shiftBy(slot.startTime), endTime: shiftBy(slot.endTime) },
      })
    ),
    // New time = a fresh reminder.
    prisma.volunteerSlotSignup.updateMany({
      where: { slot: { shiftId: shift.id } },
      data: { reminderSentAt: null },
    }),
  ]);

  let notified = 0;
  if (notify) {
    for (const slot of shift.slots) {
      const byEmail = new Map<string, string[]>();
      for (const s of slot.signups) {
        byEmail.set(s.volunteerEmail, [...(byEmail.get(s.volunteerEmail) || []), s.familyMemberName || s.volunteerName]);
      }
      for (const [to, names] of byEmail) {
        try {
          await sendShiftRescheduledEmail({
            to,
            names,
            shiftTitle: shift.title,
            eventName: shift.event.name,
            orgName: shift.event.org.name,
            orgSlug: shift.event.org.slug,
            oldStart: slot.startTime,
            oldEnd: slot.endTime,
            newStart: shiftBy(slot.startTime),
            newEnd: shiftBy(slot.endTime),
          });
          notified++;
        } catch (e) {
          console.error("Reschedule email error:", e);
        }
      }
    }
  }

  await recordAudit({
    orgId: shift.event.orgId, actor, action: "shift.reschedule", targetType: "shift", targetId: shift.id,
    summary: `Moved "${shift.title}" from ${shift.startTime.toISOString().slice(0, 16)} to ${newStart} (${notified} emailed)`,
  });
  revalidatePath(`/admin/org/${shift.event.orgId}/events/${shift.event.id}`);
  return { success: true, notified };
}

// ──────────────────────────────────────────
// Messaging
// ──────────────────────────────────────────

async function eventVolunteerSignups(eventId: string, opts: { shiftId?: string; includeWaitlist?: boolean } = {}) {
  return prisma.volunteerSlotSignup.findMany({
    where: {
      status: { in: opts.includeWaitlist ? ["CONFIRMED", "WAITLISTED"] : ["CONFIRMED"] },
      slot: { shift: { eventId, ...(opts.shiftId ? { id: opts.shiftId } : {}) } },
    },
    select: { volunteerEmail: true, volunteerName: true },
  });
}

/** Unique volunteer emails for an event (for "Copy emails"). */
export async function getEventVolunteerEmails(eventId: string, includeWaitlist: boolean = true) {
  const event = await prisma.event.findUnique({ where: { id: eventId }, select: { orgId: true } });
  if (!event) return [];
  await requireOrgAccess(event.orgId);
  const rows = await eventVolunteerSignups(eventId, { includeWaitlist });
  return [...new Set(rows.map((r) => r.volunteerEmail))].sort();
}

/**
 * Email every volunteer signed up for an event (or one shift). Each person
 * gets their own email; addresses are never shared. Replies go to the sender.
 */
export async function messageEventVolunteers(
  eventId: string,
  data: { subject: string; body: string; shiftId?: string; includeWaitlist?: boolean }
) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { orgId: true, name: true, org: { select: { name: true, slug: true } } },
  });
  if (!event) return { error: "Event not found" };
  const user = await requireOrgAccess(event.orgId);

  const subject = (data.subject || "").trim();
  const body = (data.body || "").trim();
  if (!subject || subject.length > 150) return { error: "Subject is required (max 150 characters)" };
  if (!body || body.length > 5000) return { error: "Message is required (max 5,000 characters)" };
  if (!(await rateLimit(`message-volunteers:${eventId}`, 10, 3600))) {
    return { error: "Message limit reached for this event. Try again in an hour." };
  }

  const rows = await eventVolunteerSignups(eventId, { shiftId: data.shiftId, includeWaitlist: data.includeWaitlist });
  const recipients = [...new Set(rows.map((r) => r.volunteerEmail))];
  if (recipients.length === 0) return { error: "No volunteers to message yet" };

  let sent = 0;
  let failed = 0;
  for (const to of recipients) {
    try {
      const res = await sendOrganizerMessageEmail({
        to,
        orgName: event.org.name,
        orgSlug: event.org.slug,
        eventName: event.name,
        subject,
        body,
        replyTo: user.email || undefined,
      });
      if (res && "error" in res && res.error) failed++;
      else sent++;
    } catch {
      failed++;
    }
  }
  await recordAudit({
    orgId: event.orgId, actor: user, action: "message.send", targetType: "event", targetId: eventId,
    summary: `Messaged ${sent} volunteer(s): "${subject}"${failed ? ` (${failed} failed)` : ""}`,
    details: { subject, body, shiftId: data.shiftId ?? null, includeWaitlist: !!data.includeWaitlist },
  });
  return { success: true, sent, failed };
}

// ──────────────────────────────────────────
// Duplicate an event
// ──────────────────────────────────────────

function generateShortCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

/**
 * Copy an event's details, waiver template, RSVP setting and shifts (no
 * waivers or signups) to a new date. Shift times move by the same offset.
 */
export async function duplicateEvent(eventId: string, data: { name: string; slug: string; date?: string }) {
  const source = await prisma.event.findUnique({
    where: { id: eventId },
    include: { volunteerShifts: { include: { slots: true } } },
  });
  if (!source) return { error: "Event not found" };
  await requireOrgAccess(source.orgId);

  const name = data.name.trim();
  const slug = data.slug.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  if (!name || !slug) return { error: "Name and URL slug are required" };
  if (await prisma.event.findUnique({ where: { orgId_slug: { orgId: source.orgId, slug } } })) {
    return { error: "An event with this URL slug already exists" };
  }

  let newDate: Date | null = source.date;
  if (data.date) {
    newDate = parseFloating(data.date);
    if (isNaN(newDate.getTime())) return { error: "Invalid date" };
  }
  const delta = source.date && newDate ? newDate.getTime() - source.date.getTime() : 0;
  const move = (d: Date) => new Date(d.getTime() + delta);

  let shortCode = generateShortCode();
  while (await prisma.event.findUnique({ where: { shortCode } })) shortCode = generateShortCode();

  const created = await prisma.event.create({
    data: {
      orgId: source.orgId,
      name,
      slug,
      shortCode,
      date: newDate,
      endDate: source.endDate ? move(source.endDate) : null,
      location: source.location,
      description: source.description,
      waiverTemplate: source.waiverTemplate,
      rsvpMode: source.rsvpMode,
      volunteerShifts: {
        create: source.volunteerShifts.map((sh) => ({
          title: sh.title,
          description: sh.description,
          startTime: move(sh.startTime),
          endTime: move(sh.endTime),
          slotDurationMinutes: sh.slotDurationMinutes,
          defaultMaxVolunteers: sh.defaultMaxVolunteers,
          slots: {
            create: sh.slots.map((sl) => ({
              startTime: move(sl.startTime),
              endTime: move(sl.endTime),
              maxVolunteers: sl.maxVolunteers,
            })),
          },
        })),
      },
    },
  });
  revalidatePath(`/admin/org/${source.orgId}/events`);
  return { success: true, eventId: created.id };
}

// ──────────────────────────────────────────
// Check-in by waiver (works for guests)
// ──────────────────────────────────────────

export async function checkInWaiver(waiverId: string) {
  const waiver = await prisma.waiver.findUnique({ where: { id: waiverId }, select: { eventId: true } });
  if (!waiver) return { error: "Waiver not found" };
  const user = await requireEventAccess(waiver.eventId);
  try {
    await prisma.waiverCheckIn.create({ data: { waiverId, eventId: waiver.eventId, checkedInBy: user.id } });
  } catch {
    return { error: "Already checked in" };
  }
  revalidatePath(`/admin/event/${waiver.eventId}/checkin`);
  return { success: true };
}

export async function undoWaiverCheckIn(waiverId: string) {
  const waiver = await prisma.waiver.findUnique({ where: { id: waiverId }, select: { eventId: true, userId: true } });
  if (!waiver) return { error: "Waiver not found" };
  await requireEventAccess(waiver.eventId);
  await prisma.waiverCheckIn.deleteMany({ where: { waiverId } });
  // Older check-ins were recorded per user account.
  if (waiver.userId) await prisma.checkIn.deleteMany({ where: { userId: waiver.userId, eventId: waiver.eventId } });
  revalidatePath(`/admin/event/${waiver.eventId}/checkin`);
  return { success: true };
}
