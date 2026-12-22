"use server";

import { prisma } from "./prisma";
import { revalidatePath } from "next/cache";
import { requireOrgAccess } from "./actions";
import { sendShiftSignupSummaryEmail, sendShiftCancellationEmail } from "./email";
import { getVerifiedVolunteerEmail } from "./volunteer-session";
import { getVolunteerProfile, matchFamilyMember } from "./volunteer-profile";
import { nowFloating, parseFloating } from "./dates";
import { serializable, fillOpenSpots, emailPromoted, placeSignup } from "./slot-core";

// ──────────────────────────────────────────
// Types
// ──────────────────────────────────────────

// Type available via: Awaited<ReturnType<typeof getEventShifts>>[number]


// ──────────────────────────────────────────
// Admin Actions
// ──────────────────────────────────────────

export async function createShift(
  eventId: string,
  data: {
    title: string;
    description?: string;
    startTime: string;
    endTime: string;
    slotDurationMinutes: number;
    defaultMaxVolunteers: number;
  }
) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { orgId: true },
  });
  if (!event) return { error: "Event not found" };
  await requireOrgAccess(event.orgId);

  const start = parseFloating(data.startTime);
  const end = parseFloating(data.endTime);

  if (end <= start) return { error: "End time must be after start time" };
  if (data.slotDurationMinutes <= 0) return { error: "Slot duration must be positive" };
  if (data.defaultMaxVolunteers < 1) return { error: "Need at least 1 volunteer per slot" };

  const totalMinutes = (end.getTime() - start.getTime()) / 60000;
  const slotCount = Math.floor(totalMinutes / data.slotDurationMinutes);

  if (slotCount === 0) return { error: "Duration too short for even one slot" };

  const slots = Array.from({ length: slotCount }, (_, i) => {
    const slotStart = new Date(start.getTime() + i * data.slotDurationMinutes * 60000);
    const slotEnd = new Date(slotStart.getTime() + data.slotDurationMinutes * 60000);
    return {
      startTime: slotStart,
      endTime: slotEnd,
      maxVolunteers: data.defaultMaxVolunteers,
    };
  });

  const shift = await prisma.$transaction(async (tx) => {
    const created = await tx.volunteerShift.create({
      data: {
        eventId,
        title: data.title,
        description: data.description || null,
        startTime: start,
        endTime: end,
        slotDurationMinutes: data.slotDurationMinutes,
        defaultMaxVolunteers: data.defaultMaxVolunteers,
        slots: { create: slots },
      },
      include: { slots: true },
    });
    return created;
  });

  revalidatePath(`/admin/org/${event.orgId}/events/${eventId}`);
  return { success: true, shift };
}

export async function createShiftsForDays(
  eventId: string,
  data: {
    title: string;
    description?: string;
    startTimeOfDay: string; // "HH:MM"
    endTimeOfDay: string; // "HH:MM"
    slotDurationMinutes: number;
    defaultMaxVolunteers: number;
  },
  dates: string[] // ISO date strings "YYYY-MM-DD"
) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { orgId: true },
  });
  if (!event) return { error: "Event not found" };
  await requireOrgAccess(event.orgId);

  if (data.slotDurationMinutes <= 0) return { error: "Slot duration must be positive" };
  if (data.defaultMaxVolunteers < 1) return { error: "Need at least 1 volunteer per slot" };
  if (dates.length === 0) return { error: "Select at least one date" };

  const shifts = await prisma.$transaction(async (tx) => {
    const created = [];
    for (const dateStr of dates) {
      const start = parseFloating(`${dateStr}T${data.startTimeOfDay}`);
      const end = parseFloating(`${dateStr}T${data.endTimeOfDay}`);

      if (end <= start) continue;

      const totalMinutes = (end.getTime() - start.getTime()) / 60000;
      const slotCount = Math.floor(totalMinutes / data.slotDurationMinutes);
      if (slotCount === 0) continue;

      const slots = Array.from({ length: slotCount }, (_, i) => {
        const slotStart = new Date(start.getTime() + i * data.slotDurationMinutes * 60000);
        const slotEnd = new Date(slotStart.getTime() + data.slotDurationMinutes * 60000);
        return {
          startTime: slotStart,
          endTime: slotEnd,
          maxVolunteers: data.defaultMaxVolunteers,
        };
      });

      const shift = await tx.volunteerShift.create({
        data: {
          eventId,
          title: data.title,
          description: data.description || null,
          startTime: start,
          endTime: end,
          slotDurationMinutes: data.slotDurationMinutes,
          defaultMaxVolunteers: data.defaultMaxVolunteers,
          slots: { create: slots },
        },
        include: { slots: true },
      });
      created.push(shift);
    }
    return created;
  });

  revalidatePath(`/admin/org/${event.orgId}/events/${eventId}`);
  return { success: true, shifts };
}

export async function updateShift(
  shiftId: string,
  data: { title?: string; description?: string }
) {
  const shift = await prisma.volunteerShift.findUnique({
    where: { id: shiftId },
    include: { event: { select: { orgId: true, id: true } } },
  });
  if (!shift) return { error: "Shift not found" };
  await requireOrgAccess(shift.event.orgId);

  await prisma.volunteerShift.update({
    where: { id: shiftId },
    data: {
      ...(data.title !== undefined && { title: data.title }),
      ...(data.description !== undefined && { description: data.description || null }),
    },
  });

  revalidatePath(`/admin/org/${shift.event.orgId}/events/${shift.event.id}`);
  return { success: true };
}

export async function deleteShift(shiftId: string) {
  const shift = await prisma.volunteerShift.findUnique({
    where: { id: shiftId },
    include: {
      event: { select: { orgId: true, id: true, name: true, slug: true, org: { select: { name: true, slug: true } } } },
      slots: {
        include: {
          signups: {
            where: { status: { not: "CANCELLED" } },
            select: { volunteerEmail: true, volunteerName: true, slotId: true },
          },
        },
      },
    },
  });
  if (!shift) return { error: "Shift not found" };
  await requireOrgAccess(shift.event.orgId);

  // Prefetch signup data for cancellation emails
  const affectedSignups = shift.slots.flatMap((slot) =>
    slot.signups.map((s) => ({
      email: s.volunteerEmail,
      name: s.volunteerName,
      slotStartTime: slot.startTime,
      slotEndTime: slot.endTime,
    }))
  );

  await prisma.volunteerShift.delete({ where: { id: shiftId } });

  // Send cancellation emails non-blockingly
  for (const signup of affectedSignups) {
    try {
      await sendShiftCancellationEmail(
        signup.email,
        signup.name,
        shift.title,
        shift.event.name,
        shift.event.org.name,
        signup.slotStartTime,
        signup.slotEndTime,
        shift.event.org.slug,
        shift.event.slug
      );
    } catch (e) {
      console.error("Shift cancellation email error:", e);
    }
  }

  revalidatePath(`/admin/org/${shift.event.orgId}/events/${shift.event.id}`);
  return { success: true };
}

export async function updateSlot(
  slotId: string,
  data: { maxVolunteers?: number; startTime?: string; endTime?: string }
) {
  const slot = await prisma.volunteerSlot.findUnique({
    where: { id: slotId },
    include: {
      shift: { include: { event: { select: { orgId: true, id: true } } } },
      _count: { select: { signups: true } },
    },
  });
  if (!slot) return { error: "Slot not found" };
  await requireOrgAccess(slot.shift.event.orgId);

  if (data.maxVolunteers !== undefined) {
    if (!Number.isInteger(data.maxVolunteers) || data.maxVolunteers < 1 || data.maxVolunteers > 1000) {
      return { error: "Capacity must be between 1 and 1000" };
    }
    const confirmedCount = await prisma.volunteerSlotSignup.count({
      where: { slotId, status: "CONFIRMED" },
    });
    if (data.maxVolunteers < confirmedCount) {
      return { error: `Cannot reduce capacity below ${confirmedCount} confirmed signups` };
    }
  }
  const startTime = data.startTime !== undefined ? parseFloating(data.startTime) : undefined;
  const endTime = data.endTime !== undefined ? parseFloating(data.endTime) : undefined;
  if ((startTime && isNaN(startTime.getTime())) || (endTime && isNaN(endTime.getTime()))) {
    return { error: "Invalid time" };
  }
  if ((startTime ?? slot.startTime) >= (endTime ?? slot.endTime)) {
    return { error: "End time must be after start time" };
  }

  // Raising capacity promotes people off the waitlist.
  const promoted = await serializable(async (tx) => {
    const updated = await tx.volunteerSlot.update({
      where: { id: slotId },
      data: {
        ...(data.maxVolunteers !== undefined && { maxVolunteers: data.maxVolunteers }),
        ...(startTime && { startTime }),
        ...(endTime && { endTime }),
      },
    });
    return fillOpenSpots(tx, slotId, updated.maxVolunteers);
  });
  await emailPromoted(slotId, promoted);

  revalidatePath(`/admin/org/${slot.shift.event.orgId}/events/${slot.shift.event.id}`);
  return { success: true };
}

export async function deleteSlot(slotId: string) {
  const slot = await prisma.volunteerSlot.findUnique({
    where: { id: slotId },
    include: {
      shift: {
        include: {
          event: { select: { orgId: true, id: true, name: true, slug: true, org: { select: { name: true, slug: true } } } },
        },
      },
      signups: {
        where: { status: { not: "CANCELLED" } },
        select: { volunteerEmail: true, volunteerName: true },
      },
    },
  });
  if (!slot) return { error: "Slot not found" };
  await requireOrgAccess(slot.shift.event.orgId);

  // Prefetch affected signups
  const affectedSignups = slot.signups.map((s) => ({
    email: s.volunteerEmail,
    name: s.volunteerName,
  }));

  await prisma.volunteerSlot.delete({ where: { id: slotId } });

  // Send cancellation emails non-blockingly
  for (const signup of affectedSignups) {
    try {
      await sendShiftCancellationEmail(
        signup.email,
        signup.name,
        slot.shift.title,
        slot.shift.event.name,
        slot.shift.event.org.name,
        slot.startTime,
        slot.endTime,
        slot.shift.event.org.slug,
        slot.shift.event.slug
      );
    } catch (e) {
      console.error("Slot cancellation email error:", e);
    }
  }

  revalidatePath(`/admin/org/${slot.shift.event.orgId}/events/${slot.shift.event.id}`);
  return { success: true };
}

export async function getEventShifts(eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { orgId: true },
  });
  if (!event) return [];
  await requireOrgAccess(event.orgId);

  return prisma.volunteerShift.findMany({
    where: { eventId },
    include: {
      slots: {
        include: {
          signups: {
            orderBy: { createdAt: "asc" },
          },
          _count: {
            select: { signups: true },
          },
        },
        orderBy: { startTime: "asc" },
      },
    },
    orderBy: { startTime: "asc" },
  });
}

// ──────────────────────────────────────────
// Volunteer Actions (public, no auth)
// ──────────────────────────────────────────

export async function getEventShiftsPublic(eventId: string) {
  const shifts = await prisma.volunteerShift.findMany({
    where: { eventId },
    include: {
      slots: {
        include: {
          _count: {
            select: { signups: true },
          },
          signups: {
            where: { status: { not: "CANCELLED" } },
            select: { status: true },
          },
        },
        orderBy: { startTime: "asc" },
      },
    },
    orderBy: { startTime: "asc" },
  });

  // Map to public-safe data (no PII)
  return shifts.map((shift) => ({
    id: shift.id,
    eventId: shift.eventId,
    title: shift.title,
    description: shift.description,
    startTime: shift.startTime,
    endTime: shift.endTime,
    slotDurationMinutes: shift.slotDurationMinutes,
    slots: shift.slots.map((slot) => ({
      id: slot.id,
      startTime: slot.startTime,
      endTime: slot.endTime,
      maxVolunteers: slot.maxVolunteers,
      confirmedCount: slot.signups.filter((s) => s.status === "CONFIRMED").length,
      waitlistCount: slot.signups.filter((s) => s.status === "WAITLISTED").length,
    })),
  }));
}

/**
 * Sign the verified volunteer (or a family member on their waiver) up for a
 * slot. Identity comes from the volunteer session — never from client input.
 */
/** Sign the verified volunteer (or one family member) up for a slot. */
export async function signupForSlot(slotId: string, familyMemberNameInput: string = "") {
  const result = await signupPeopleForSlot(slotId, [familyMemberNameInput]);
  if ("error" in result && result.error) return { error: result.error };
  const r = result.results?.[0];
  if (!r || r.error) return { error: r?.error || "Signup failed. Please try again." };
  return { success: true, status: r.status };
}

/**
 * Sign several people from the verified volunteer's waiver ("" = the signer,
 * otherwise a family member's full name) up for one slot. Each person gets a
 * confirmed spot or a waitlist position; one summary email goes out.
 * Identity comes from the volunteer session — never from client input.
 */
export async function signupPeopleForSlot(slotId: string, peopleInput: string[]) {
  const email = await getVerifiedVolunteerEmail();
  if (!email) return { error: "Please verify your email to sign up for shifts." };
  if (!Array.isArray(peopleInput) || peopleInput.length === 0) return { error: "Choose who is signing up" };
  if (peopleInput.length > 21) return { error: "Too many people selected" };

  const slot = await prisma.volunteerSlot.findUnique({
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
  if (!slot) return { error: "Slot not found" };

  // Verify org-level waiver exists; names come from the waiver.
  const profile = await getVolunteerProfile(slot.shift.event.orgId, email);
  if (!profile) {
    return { error: "No waiver on file. You need a signed waiver to sign up for shifts." };
  }
  const people: string[] = [];
  for (const raw of peopleInput) {
    const match = matchFamilyMember(profile, raw);
    if (match === null) return { error: `${raw} isn't listed on your waiver` };
    if (!people.includes(match)) people.push(match);
  }

  // Reject past slots (slot times are wall-clock in the org's zone)
  if (slot.startTime < nowFloating(slot.shift.event.org.timezone)) {
    return { error: "This slot has already started" };
  }

  const results: { name: string; status?: "CONFIRMED" | "WAITLISTED"; position?: number; error?: string }[] = [];
  for (const familyMemberName of people) {
    const displayName = familyMemberName || profile.name;
    try {
      const r = await serializable((tx) =>
        placeSignup(tx, { slotId, maxVolunteers: slot.maxVolunteers, email, volunteerName: profile.name, familyMemberName })
      );
      results.push({ name: displayName, ...r });
    } catch (e) {
      const message = e instanceof Error ? e.message : "";
      if (message === "ALREADY" || message.includes("Unique constraint")) {
        results.push({ name: displayName, error: `${displayName} is already signed up for this slot` });
      } else {
        console.error("signupPeopleForSlot failed:", e);
        results.push({ name: displayName, error: `Couldn't sign up ${displayName}. Please try again.` });
      }
    }
  }

  const confirmed = results.filter((r) => r.status === "CONFIRMED").map((r) => r.name);
  const waitlisted = results.filter((r) => r.status === "WAITLISTED").map((r) => r.name);
  if (confirmed.length + waitlisted.length > 0) {
    try {
      await sendShiftSignupSummaryEmail({
        email,
        signerName: profile.name,
        confirmed,
        waitlisted,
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
      console.error("Shift signup email error:", e);
    }
  }

  revalidatePath(`/volunteer`);
  return { success: true, results };
}

export async function cancelSlotSignup(signupId: string) {
  const email = await getVerifiedVolunteerEmail();
  if (!email) return { error: "Please verify your email to manage your shifts." };
  const signup = await prisma.volunteerSlotSignup.findUnique({
    where: { id: signupId },
    include: {
      slot: {
        include: {
          shift: {
            include: {
              event: {
                select: {
                  name: true,
                  org: { select: { name: true, slug: true, timezone: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  // Same error for "missing" and "not yours" so IDs can't be probed.
  if (!signup || signup.volunteerEmail !== email) return { error: "Signup not found" };
  if (signup.status === "CANCELLED") {
    return { error: "Already cancelled" };
  }

  const slotNotStarted = signup.slot.startTime > nowFloating(signup.slot.shift.event.org.timezone);

  let result: { promoted: Awaited<ReturnType<typeof fillOpenSpots>>[number] | null };
  try {
    result = await serializable(async (tx) => {
      // Conditional update: a double-click or concurrent request can't cancel twice
      // (which used to promote two waitlisters into one opening).
      const cancelled = await tx.volunteerSlotSignup.updateMany({
        where: { id: signupId, status: { not: "CANCELLED" } },
        data: { status: "CANCELLED", cancelledAt: new Date(), waitlistPosition: null },
      });
      if (cancelled.count === 0) throw new Error("ALREADY_CANCELLED");

      // Before the slot starts, fill the opening from the waitlist; always renumber.
      const promoted = slotNotStarted
        ? await fillOpenSpots(tx, signup.slotId, signup.slot.maxVolunteers)
        : await fillOpenSpots(tx, signup.slotId, 0);
      return { promoted: promoted[0] ?? null };
    });
  } catch (e) {
    if (e instanceof Error && e.message === "ALREADY_CANCELLED") return { error: "Already cancelled" };
    throw e;
  }

  await emailPromoted(signup.slotId, result.promoted ? [result.promoted] : []);

  revalidatePath(`/volunteer`);
  return { success: true };
}

export async function getVolunteerSlotSignups(orgId: string) {
  const email = await getVerifiedVolunteerEmail();
  if (!email) return [];
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
  // Filter on the slot's own end time (not the event date, which may be null
  // or the start of a multi-day event).
  return prisma.volunteerSlotSignup.findMany({
    where: {
      volunteerEmail: email,
      status: { not: "CANCELLED" },
      slot: {
        endTime: { gt: nowFloating(org?.timezone) },
        shift: { event: { orgId } },
      },
    },
    include: {
      slot: {
        include: {
          shift: {
            include: {
              event: { select: { name: true } },
            },
          },
        },
      },
    },
    orderBy: { slot: { startTime: "asc" } },
  });
}

export async function getOrgUpcomingShifts(orgId: string, eventId?: string) {
  const viewer = (await getVerifiedVolunteerEmail()) || "";
  const org = await prisma.organization.findUnique({ where: { id: orgId }, select: { timezone: true } });
  const now = nowFloating(org?.timezone);
  const shifts = await prisma.volunteerShift.findMany({
    where: {
      event: { orgId, ...(eventId ? { id: eventId } : {}) },
      slots: {
        some: {
          startTime: { gt: now },
        },
      },
    },
    include: {
      event: { select: { id: true, name: true, date: true, endDate: true, location: true } },
      slots: {
        where: { startTime: { gt: now } },
        include: {
          signups: {
            where: { status: { not: "CANCELLED" } },
            select: {
              status: true,
              volunteerEmail: true,
              familyMemberName: true,
            },
          },
        },
        orderBy: { startTime: "asc" },
      },
    },
    orderBy: { startTime: "asc" },
  });

  // Public-safe shape: counts only, plus which people on the viewer's own
  // waiver are signed up. Never return other volunteers' emails or IDs.
  return shifts.map((shift) => ({
    id: shift.id,
    title: shift.title,
    description: shift.description,
    startTime: shift.startTime,
    endTime: shift.endTime,
    event: shift.event,
    slots: shift.slots.map((slot) => ({
      id: slot.id,
      startTime: slot.startTime,
      endTime: slot.endTime,
      maxVolunteers: slot.maxVolunteers,
      confirmedCount: slot.signups.filter((x) => x.status === "CONFIRMED").length,
      waitlistCount: slot.signups.filter((x) => x.status === "WAITLISTED").length,
      mySignups: viewer
        ? slot.signups.filter((x) => x.volunteerEmail === viewer).map((x) => x.familyMemberName || "")
        : [],
    })),
  }));
}
