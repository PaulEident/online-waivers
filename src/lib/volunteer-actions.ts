"use server";

import { prisma } from "./prisma";
import { auth } from "./auth";
import { revalidatePath } from "next/cache";
import { requireAuth, requireOrgAccess } from "./actions";

import { sendVolunteerHoursEmail, sendAdminVolunteerNotificationEmail, sendVolunteerCodeEmail } from "./email";
import { rateLimit, clientIp } from "./rate-limit";
import {
  getVerifiedVolunteerEmail,
  setVolunteerCookie,
  clearVolunteerCookie,
  hashVolunteerCode,
  generateVolunteerCode,
} from "./volunteer-session";
import { getVolunteerProfile, matchFamilyMember, type VolunteerProfile } from "./volunteer-profile";
import { floatingToInstant } from "./dates";

// ──────────────────────────────────────────
// Volunteer identity (email code → signed cookie)
// ──────────────────────────────────────────

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_TTL_MINUTES = 15;
const MAX_CODE_ATTEMPTS = 5;

/** Email a 6-digit code. Always reports success so it can't be used to probe which emails have waivers. */
export async function requestVolunteerCode(rawEmail: string, orgId?: string) {
  const email = (rawEmail || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return { error: "Please enter a valid email address" };

  const ip = await clientIp();
  const allowed =
    (await rateLimit(`vcode:email:${email}`, 5, 15 * 60)) && (await rateLimit(`vcode:ip:${ip}`, 20, 3600));
  if (!allowed) return { error: "Too many codes requested. Please wait a few minutes and try again." };

  const code = generateVolunteerCode();
  await prisma.volunteerLoginCode.create({
    data: {
      email,
      codeHash: hashVolunteerCode(email, code),
      expiresAt: new Date(Date.now() + CODE_TTL_MINUTES * 60000),
    },
  });

  if (!process.env.RESEND_API_KEY && process.env.VERCEL_ENV !== "production") {
    // Local development without email: print the code instead of sending it.
    console.log(`[dev] volunteer code for ${email}: ${code}`);
    return { success: true };
  }

  const org = orgId ? await prisma.organization.findUnique({ where: { id: orgId }, select: { name: true } }) : null;
  try {
    await sendVolunteerCodeEmail(email, code, org?.name);
  } catch (e) {
    console.error("Volunteer code email error:", e);
    return { error: "We couldn't send the email. Please try again." };
  }
  return { success: true };
}

export async function verifyVolunteerCode(rawEmail: string, rawCode: string) {
  const email = (rawEmail || "").trim().toLowerCase();
  const code = (rawCode || "").replace(/\D/g, "");
  if (!email || code.length !== 6) return { error: "Enter the 6-digit code from your email" };

  const record = await prisma.volunteerLoginCode.findFirst({
    where: { email, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
  });
  if (!record || record.attempts >= MAX_CODE_ATTEMPTS) {
    return { error: "That code has expired. Request a new one." };
  }
  if (record.codeHash !== hashVolunteerCode(email, code)) {
    await prisma.volunteerLoginCode.update({ where: { id: record.id }, data: { attempts: { increment: 1 } } });
    return { error: "That code isn't right. Check the email and try again." };
  }
  await prisma.volunteerLoginCode.update({ where: { id: record.id }, data: { usedAt: new Date() } });
  await setVolunteerCookie(email);

  // A signed-in account with this address is now proven to own it.
  const session = await auth();
  if (session?.user?.id) {
    await prisma.user.updateMany({
      where: { id: session.user.id, email: { equals: email, mode: "insensitive" }, emailVerified: null },
      data: { emailVerified: new Date() },
    });
  }
  return { success: true };
}

export async function signOutVolunteer() {
  await clearVolunteerCookie();
  return { success: true };
}

/** The verified volunteer email for this browser (or null). */
export async function getVolunteerEmail() {
  return getVerifiedVolunteerEmail();
}

// ──────────────────────────────────────────
// Volunteer lookup
// ──────────────────────────────────────────

interface VolunteerInfo {
  name: string;
  email: string;
  familyMembers: { firstName: string; lastName: string }[];
}

type SessionRow = { id: string; volunteerName: string; familyMemberName: string | null; clockIn: Date };

/** Load the verified volunteer's profile + open/expired time-clock sessions for an org. */
export async function getVolunteerSession(
  orgId: string
): Promise<{ error?: string; needsVerification?: boolean; noWaiver?: boolean; email?: string; volunteer?: VolunteerInfo; timeTrackingEnabled?: boolean; openSessions?: SessionRow[]; expiredSessions?: SessionRow[] }> {
  const email = await getVerifiedVolunteerEmail();
  if (!email) return { needsVerification: true };

  const config = await prisma.volunteerTimeConfig.findUnique({ where: { organizationId: orgId } });
  const timeTrackingEnabled = !config || config.enabled;

  const profile = await getVolunteerProfile(orgId, email);
  if (!profile) {
    return { noWaiver: true, email, error: "No waiver on file for this email. Sign a waiver first, then come back to pick shifts." };
  }

  // Check for auto-expire: flag open sessions past the threshold
  const autoExpireHours = config?.autoExpireHours ?? 12;
  const expireThreshold = new Date(Date.now() - autoExpireHours * 60 * 60 * 1000);

  await prisma.volunteerTimeLog.updateMany({
    where: {
      organizationId: orgId,
      volunteerEmail: email,
      clockOut: null,
      status: "PENDING",
      clockIn: { lt: expireThreshold },
    },
    data: { status: "EXPIRED" },
  });

  const select = { id: true, volunteerName: true, familyMemberName: true, clockIn: true };
  const [openSessions, expiredSessions] = await Promise.all([
    prisma.volunteerTimeLog.findMany({
      where: { organizationId: orgId, volunteerEmail: email, clockOut: null, status: "PENDING" },
      select,
      orderBy: { clockIn: "desc" },
    }),
    prisma.volunteerTimeLog.findMany({
      where: { organizationId: orgId, volunteerEmail: email, status: "EXPIRED" },
      select,
      orderBy: { clockIn: "desc" },
    }),
  ]);

  return {
    email,
    volunteer: { name: profile.name, email, familyMembers: profile.familyMembers },
    timeTrackingEnabled,
    openSessions,
    expiredSessions,
  };
}

/** Verified email + waiver profile, or an error response. */
async function requireVolunteer(orgId: string) {
  const email = await getVerifiedVolunteerEmail();
  if (!email) return { error: "Please verify your email to continue." } as const;
  const profile = await getVolunteerProfile(orgId, email);
  if (!profile) return { error: "No waiver on file for this email." } as const;
  return { email, profile } as const;
}

async function requireTimeTracking(orgId: string) {
  const config = await prisma.volunteerTimeConfig.findUnique({ where: { organizationId: orgId } });
  return !config || config.enabled;
}

/** Map requested family-member names to canonical ones, rejecting names not on a waiver. */
function resolvePeople(profile: VolunteerProfile, familyMemberNames: (string | null | undefined)[]) {
  const people: (string | null)[] = [];
  for (const raw of familyMemberNames) {
    const match = matchFamilyMember(profile, raw);
    if (match === null) return { error: `${raw} isn't listed on your waiver` } as const;
    const value = match || null;
    if (!people.includes(value)) people.push(value);
  }
  if (people.length === 0) return { error: "Select at least one person" } as const;
  if (people.length > 21) return { error: "Too many people selected" } as const;
  return { people } as const;
}

// ──────────────────────────────────────────
// Clock in/out
// ──────────────────────────────────────────

interface ClockInEntry {
  /** Ignored — the signer's name always comes from their waiver. */
  volunteerName?: string;
  familyMemberName?: string;
}

export async function clockIn(orgId: string, entries: ClockInEntry[]) {
  const v = await requireVolunteer(orgId);
  if ("error" in v) return { error: v.error };
  if (!(await requireTimeTracking(orgId))) return { error: "Time tracking is turned off for this organization" };
  if (!Array.isArray(entries)) return { error: "Select at least one person" };

  const resolved = resolvePeople(v.profile, entries.map((e) => e?.familyMemberName));
  if ("error" in resolved) return { error: resolved.error };

  const session = await auth();
  const userId = session?.user?.id || null;

  // Check for already-open sessions for these people
  for (const familyMemberName of resolved.people) {
    const existing = await prisma.volunteerTimeLog.findFirst({
      where: {
        organizationId: orgId,
        volunteerEmail: v.email,
        familyMemberName,
        clockOut: null,
        status: "PENDING",
      },
    });
    if (existing) {
      return { error: `${familyMemberName || v.profile.name} is already clocked in` };
    }
  }

  const now = new Date();
  await prisma.volunteerTimeLog.createMany({
    data: resolved.people.map((familyMemberName) => ({
      organizationId: orgId,
      userId,
      volunteerEmail: v.email,
      volunteerName: v.profile.name,
      familyMemberName,
      clockIn: now,
      isManualEntry: false,
      status: "PENDING" as const,
    })),
  });

  revalidatePath(`/volunteer`);
  return { success: true };
}

export async function clockOut(timeLogId: string) {
  const email = await getVerifiedVolunteerEmail();
  if (!email) return { error: "Please verify your email to continue." };

  const log = await prisma.volunteerTimeLog.findUnique({
    where: { id: timeLogId },
    include: { organization: { select: { name: true, id: true, timezone: true } } },
  });
  // Same error for "missing" and "not yours" so IDs can't be probed.
  if (!log || log.volunteerEmail !== email) return { error: "Time log not found" };
  if (log.clockOut) return { error: "Already clocked out" };

  const now = new Date();
  const totalMinutes = Math.round((now.getTime() - log.clockIn.getTime()) / 60000);

  // Conditional update: a double-click can't clock out (and email) twice.
  const updated = await prisma.volunteerTimeLog.updateMany({
    where: { id: timeLogId, clockOut: null },
    data: { clockOut: now, totalMinutes },
  });
  if (updated.count === 0) return { error: "Already clocked out" };

  // Send batched email notifications
  try {
    await sendClockOutEmails(log.organizationId, log.organization.name, log.organization.timezone, log.volunteerEmail, [
      { volunteerName: log.volunteerName, familyMemberName: log.familyMemberName, clockIn: log.clockIn, clockOut: now, totalMinutes },
    ]);
  } catch (e) {
    console.error("Clock out email error:", e);
  }

  revalidatePath(`/volunteer`);
  return { success: true, totalMinutes };
}

// ──────────────────────────────────────────
// Email helper (batches entries per parent)
// ──────────────────────────────────────────

async function sendClockOutEmails(
  orgId: string,
  orgName: string,
  timezone: string,
  volunteerEmail: string,
  entries: Array<{ volunteerName: string; familyMemberName: string | null; clockIn: Date; clockOut: Date; totalMinutes: number }>
) {
  // Volunteer confirmation email (one email with all entries)
  try {
    await sendVolunteerHoursEmail(volunteerEmail, orgName, entries, timezone);
  } catch (e) {
    console.error("Volunteer hours email error:", e);
  }

  // Admin notification email (one email with all entries)
  try {
    const admins = await prisma.orgMember.findMany({
      where: { orgId, role: { in: ["OWNER", "ADMIN"] } },
      include: { user: { select: { email: true } } },
    });
    const adminEmails = admins.map((a) => a.user.email);
    if (adminEmails.length > 0) {
      await sendAdminVolunteerNotificationEmail(adminEmails, orgName, orgId, entries, timezone);
    }
  } catch (e) {
    console.error("Admin volunteer notification error:", e);
  }
}

const MAX_SESSION_MINUTES = 24 * 60;

export async function resolveExpiredSession(
  timeLogId: string,
  actualEndTime: string
) {
  const email = await getVerifiedVolunteerEmail();
  if (!email) return { error: "Please verify your email to continue." };

  const log = await prisma.volunteerTimeLog.findUnique({
    where: { id: timeLogId },
    include: { organization: { select: { timezone: true } } },
  });
  if (!log || log.volunteerEmail !== email) return { error: "Time log not found" };
  if (log.status !== "EXPIRED") return { error: "Session is not expired" };

  // The form sends a wall-clock time ("YYYY-MM-DDTHH:MM") in the org's zone;
  // clock-in is a real instant, so convert before comparing.
  const clockOut = floatingToInstant(actualEndTime, log.organization.timezone);
  if (isNaN(clockOut.getTime())) return { error: "Please enter a valid end time" };
  if (clockOut <= log.clockIn) {
    return { error: "End time must be after start time" };
  }
  if (clockOut > new Date(Date.now() + 5 * 60000)) return { error: "End time can't be in the future" };

  const totalMinutes = Math.round((clockOut.getTime() - log.clockIn.getTime()) / 60000);
  if (totalMinutes > MAX_SESSION_MINUTES) return { error: "A single session can't be longer than 24 hours" };

  await prisma.volunteerTimeLog.update({
    where: { id: timeLogId },
    data: { clockOut, totalMinutes, status: "PENDING" },
  });

  revalidatePath(`/volunteer`);
  return { success: true };
}

// ──────────────────────────────────────────
// Manual entry
// ──────────────────────────────────────────

interface ManualEntryInput {
  /** Ignored — the signer's name always comes from their waiver. */
  volunteerName?: string;
  familyMemberName?: string;
  date: string;
  startTime: string;
  endTime: string;
}

export async function submitManualEntry(orgId: string, entries: ManualEntryInput[]) {
  const v = await requireVolunteer(orgId);
  if ("error" in v) return { error: v.error };
  if (!(await requireTimeTracking(orgId))) return { error: "Time tracking is turned off for this organization" };
  if (!Array.isArray(entries) || entries.length === 0) return { error: "Select at least one person" };
  if (entries.length > 21) return { error: "Too many entries" };

  if (!(await rateLimit(`manual-hours:${v.email}`, 30, 3600))) {
    return { error: "Too many entries submitted. Please try again later." };
  }

  const session = await auth();
  const userId = session?.user?.id || null;

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { name: true, timezone: true },
  });
  if (!org) return { error: "Organization not found" };

  // Validate everything before writing anything.
  const rows: Array<{ volunteerName: string; familyMemberName: string | null; clockIn: Date; clockOut: Date; totalMinutes: number }> = [];
  for (const entry of entries) {
    const match = matchFamilyMember(v.profile, entry?.familyMemberName);
    if (match === null) return { error: `${entry?.familyMemberName} isn't listed on your waiver` };
    const who = match || v.profile.name;

    // Entered as wall-clock times in the org's zone; store real instants.
    const clockIn = floatingToInstant(`${entry.date}T${entry.startTime}`, org.timezone);
    const clockOut = floatingToInstant(`${entry.date}T${entry.endTime}`, org.timezone);
    if (isNaN(clockIn.getTime()) || isNaN(clockOut.getTime())) return { error: "Please enter a valid date and times" };
    if (clockOut <= clockIn) {
      return { error: `End time must be after start time for ${who}` };
    }
    if (clockIn > new Date(Date.now() + 60 * 60000)) return { error: "Hours can't be logged for the future" };
    const totalMinutes = Math.round((clockOut.getTime() - clockIn.getTime()) / 60000);
    if (totalMinutes > MAX_SESSION_MINUTES) return { error: "A single entry can't be longer than 24 hours" };
    rows.push({ volunteerName: v.profile.name, familyMemberName: match || null, clockIn, clockOut, totalMinutes });
  }

  await prisma.volunteerTimeLog.createMany({
    data: rows.map((r) => ({
      organizationId: orgId,
      userId,
      volunteerEmail: v.email,
      volunteerName: r.volunteerName,
      familyMemberName: r.familyMemberName,
      clockIn: r.clockIn,
      clockOut: r.clockOut,
      totalMinutes: r.totalMinutes,
      isManualEntry: true,
      status: "PENDING" as const,
    })),
  });

  try {
    await sendClockOutEmails(orgId, org.name, org.timezone, v.email, rows);
  } catch (e) {
    console.error("Manual entry email error:", e);
  }

  revalidatePath(`/volunteer`);
  return { success: true };
}

// ──────────────────────────────────────────
// Admin review
// ──────────────────────────────────────────

export async function getVolunteerTimeLogs(
  orgId: string,
  filters?: { status?: string; search?: string; dateFrom?: string; dateTo?: string }
) {
  await requireOrgAccess(orgId);

  // Run on-demand expire check
  const config = await prisma.volunteerTimeConfig.findUnique({
    where: { organizationId: orgId },
  });
  const autoExpireHours = config?.autoExpireHours ?? 12;
  const expireThreshold = new Date(Date.now() - autoExpireHours * 60 * 60 * 1000);

  await prisma.volunteerTimeLog.updateMany({
    where: {
      organizationId: orgId,
      clockOut: null,
      status: "PENDING",
      clockIn: { lt: expireThreshold },
    },
    data: { status: "EXPIRED" },
  });

  const where: Record<string, unknown> = { organizationId: orgId };

  if (filters?.status && filters.status !== "ALL") {
    where.status = filters.status;
  }
  if (filters?.search) {
    where.OR = [
      { volunteerName: { contains: filters.search, mode: "insensitive" } },
      { volunteerEmail: { contains: filters.search, mode: "insensitive" } },
      { familyMemberName: { contains: filters.search, mode: "insensitive" } },
    ];
  }
  if (filters?.dateFrom) {
    where.clockIn = { ...(where.clockIn as object || {}), gte: new Date(filters.dateFrom) };
  }
  if (filters?.dateTo) {
    where.clockIn = { ...(where.clockIn as object || {}), lte: new Date(filters.dateTo + "T23:59:59") };
  }

  return prisma.volunteerTimeLog.findMany({
    where,
    include: {
      reviewer: { select: { name: true } },
    },
    orderBy: { clockIn: "desc" },
  });
}

export async function approveTimeLogs(orgId: string, timeLogIds: string[]) {
  const user = await requireOrgAccess(orgId);

  await prisma.volunteerTimeLog.updateMany({
    where: {
      id: { in: timeLogIds },
      organizationId: orgId,
      status: { in: ["PENDING", "EXPIRED"] },
    },
    data: {
      status: "APPROVED",
      reviewedBy: user.id,
      reviewedAt: new Date(),
    },
  });

  revalidatePath(`/admin/org/${orgId}/volunteer-hours`);
  return { success: true };
}

export async function disputeTimeLog(
  orgId: string,
  timeLogId: string,
  note: string
) {
  const user = await requireOrgAccess(orgId);

  await prisma.volunteerTimeLog.update({
    where: { id: timeLogId, organizationId: orgId },
    data: {
      status: "DISPUTED",
      reviewedBy: user.id,
      reviewedAt: new Date(),
      adminNote: note,
    },
  });

  revalidatePath(`/admin/org/${orgId}/volunteer-hours`);
  return { success: true };
}

export async function reopenTimeLog(orgId: string, timeLogId: string) {
  await requireOrgAccess(orgId);

  await prisma.volunteerTimeLog.update({
    where: { id: timeLogId, organizationId: orgId },
    data: {
      status: "PENDING",
      reviewedBy: null,
      reviewedAt: null,
      adminNote: null,
    },
  });

  revalidatePath(`/admin/org/${orgId}/volunteer-hours`);
  return { success: true };
}

// ──────────────────────────────────────────
// Volunteer time config
// ──────────────────────────────────────────

export async function getVolunteerTimeConfig(orgId: string) {
  await requireOrgAccess(orgId);
  return prisma.volunteerTimeConfig.findUnique({
    where: { organizationId: orgId },
  });
}

export async function updateVolunteerTimeConfig(
  orgId: string,
  data: { autoExpireHours?: number; requireApproval?: boolean; enabled?: boolean }
) {
  await requireOrgAccess(orgId);

  // Explicit allowlist — never spread client data into Prisma.
  const update: { autoExpireHours?: number; requireApproval?: boolean; enabled?: boolean } = {};
  if (data?.autoExpireHours !== undefined) {
    const h = Number(data.autoExpireHours);
    if (!Number.isInteger(h) || h < 1 || h > 72) return { error: "Auto-expire must be 1–72 hours" };
    update.autoExpireHours = h;
  }
  if (typeof data?.requireApproval === "boolean") update.requireApproval = data.requireApproval;
  if (typeof data?.enabled === "boolean") update.enabled = data.enabled;

  await prisma.volunteerTimeConfig.upsert({
    where: { organizationId: orgId },
    update,
    create: {
      organizationId: orgId,
      ...update,
    },
  });

  revalidatePath(`/admin/org/${orgId}/settings`);
  return { success: true };
}

// ──────────────────────────────────────────
// Volunteer dashboard (authenticated users)
// ──────────────────────────────────────────

export async function getVolunteerDashboard() {
  const user = await requireAuth();

  const logs = await prisma.volunteerTimeLog.findMany({
    where: { userId: user.id },
    include: {
      organization: { select: { name: true, slug: true } },
    },
    orderBy: { clockIn: "desc" },
    take: 50,
  });

  // Group totals by org
  const orgTotals: Record<string, { orgName: string; orgSlug: string; totalMinutes: number; approvedMinutes: number }> = {};
  for (const log of logs) {
    const key = log.organizationId;
    if (!orgTotals[key]) {
      orgTotals[key] = {
        orgName: log.organization.name,
        orgSlug: log.organization.slug,
        totalMinutes: 0,
        approvedMinutes: 0,
      };
    }
    if (log.totalMinutes) {
      orgTotals[key].totalMinutes += log.totalMinutes;
      if (log.status === "APPROVED") {
        orgTotals[key].approvedMinutes += log.totalMinutes;
      }
    }
  }

  return { logs, orgTotals: Object.values(orgTotals) };
}
