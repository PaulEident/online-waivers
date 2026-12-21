"use server";

import { prisma } from "./prisma";
import { auth } from "./auth";
import { redirect } from "next/navigation";
import { safeReturnPath, withQueryParam } from "./event-links";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import bcrypt from "bcryptjs";
import { verifyTurnstile } from "./turnstile";
import { sanitizeHtml } from "./sanitize";
import { renderWaiverTemplate } from "./waiver-render";
import { createReceiptToken } from "./volunteer-session";
import { recordAudit } from "./audit";
import { rsvpState, resolveArrivalChoice, formatSlotLabel, type RsvpModeValue } from "./rsvp";
import { parseFloating, floatingToInstant, isValidTimeZone } from "./dates";
import { rateLimit, clientIp } from "./rate-limit";
import crypto from "crypto";
import { sendPasswordResetEmail, sendWaiverConfirmationEmail, subscribeToResendAudience } from "./email";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ──────────────────────────────────────────
// Auth helpers
// ──────────────────────────────────────────

export async function requireAuth() {
  const session = await auth();
  if (!session?.user) redirect("/auth/signin");
  return session.user;
}

export async function requireRole(roles: string[]) {
  const user = await requireAuth();
  if (!roles.includes(user.role)) redirect("/dashboard");
  return user;
}

export async function requireOrgAccess(orgId: string, roles: string[] = ["OWNER", "ADMIN"]) {
  const user = await requireAuth();
  if (user.role === "SUPER_ADMIN") return user;

  const member = await prisma.orgMember.findUnique({
    where: { userId_orgId: { userId: user.id, orgId } },
  });
  if (!member || !roles.includes(member.role)) redirect("/dashboard");
  return user;
}

export async function requireEventAccess(eventId: string) {
  const user = await requireAuth();
  if (user.role === "SUPER_ADMIN") return user;

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { orgId: true },
  });
  if (!event) redirect("/dashboard");

  // Check org membership
  const orgMember = await prisma.orgMember.findUnique({
    where: { userId_orgId: { userId: user.id, orgId: event.orgId } },
  });
  if (orgMember && ["OWNER", "ADMIN", "EVENT_MANAGER"].includes(orgMember.role)) return user;

  // Check event manager assignment
  const eventManager = await prisma.eventManager.findUnique({
    where: { eventId_userId: { eventId, userId: user.id } },
  });
  if (eventManager) return user;

  redirect("/dashboard");
}

// ──────────────────────────────────────────
// User signup
// ──────────────────────────────────────────

export async function signUp(data: {
  name: string;
  email: string;
  password: string;
  turnstileToken: string;
  honeypot?: string;
  marketingOptIn?: boolean;
}) {
  // Bot protection: reject if honeypot was filled
  if (data.honeypot) return { error: "Signup failed" };

  // Bot protection: verify Turnstile token
  if (!data.turnstileToken || !(await verifyTurnstile(data.turnstileToken))) {
    return { error: "Verification failed. Please try again." };
  }

  const email = (data.email || "").trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 254) return { error: "Please enter a valid email address" };
  if (typeof data.password !== "string" || data.password.length < 8 || data.password.length > 200) {
    return { error: "Password must be at least 8 characters" };
  }
  if (typeof data.name !== "string" || !data.name.trim() || data.name.length > 200) {
    return { error: "Please enter your name" };
  }
  data = { ...data, email, name: data.name.trim() };

  const existing = await prisma.user.findFirst({ where: { email: { equals: email, mode: "insensitive" } } });
  if (existing) return { error: "An account with this email already exists" };

  const hashedPassword = await bcrypt.hash(data.password, 10);
  await prisma.user.create({
    data: {
      name: data.name,
      email: data.email,
      password: hashedPassword,
      marketingOptIn: data.marketingOptIn ?? false,
    },
  });

  // Subscribe to Resend Audience if opted in
  if (data.marketingOptIn) {
    const nameParts = data.name.trim().split(/\s+/);
    const firstName = nameParts[0] ?? "";
    const lastName = nameParts.slice(1).join(" ") ?? "";
    subscribeToResendAudience(data.email, firstName, lastName).catch((err) =>
      console.error("[signUp] Resend audience subscribe failed:", err)
    );
  }

  return { success: true };
}

export async function setMarketingOptIn(optIn: boolean) {
  const user = await requireAuth();
  await prisma.user.update({
    where: { id: user.id },
    data: { marketingOptIn: optIn },
  });
  return { success: true };
}

// ──────────────────────────────────────────
// Organizations (Super Admin)
// ──────────────────────────────────────────

const DEFAULT_WAIVER_TEMPLATE = ``;

export async function createOrganization(data: { name: string; slug: string; ownerId?: string }) {
  await requireRole(["SUPER_ADMIN"]);

  const slug = data.slug.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-");

  const existing = await prisma.organization.findUnique({ where: { slug } });
  if (existing) return { error: "An organization with this slug already exists" };

  const org = await prisma.organization.create({
    data: {
      name: data.name,
      slug,
      waiverTemplate: DEFAULT_WAIVER_TEMPLATE,
    },
  });

  // If owner specified, create OrgMember
  if (data.ownerId) {
    await prisma.orgMember.create({
      data: { userId: data.ownerId, orgId: org.id, role: "OWNER" },
    });
  }

  revalidatePath("/admin/super");
  return { success: true, orgId: org.id };
}

export async function createUserOrganization(data: { name: string; slug: string }) {
  const user = await requireAuth();

  const slug = data.slug.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-");

  const existing = await prisma.organization.findUnique({ where: { slug } });
  if (existing) return { error: "An organization with this URL already exists" };

  const org = await prisma.organization.create({
    data: {
      name: data.name,
      slug,
      waiverTemplate: DEFAULT_WAIVER_TEMPLATE,
    },
  });

  await prisma.orgMember.create({
    data: { userId: user.id, orgId: org.id, role: "OWNER" },
  });

  revalidatePath("/dashboard");
  return { success: true, orgId: org.id };
}

export async function getOrganizations() {
  await requireRole(["SUPER_ADMIN"]);

  return prisma.organization.findMany({
    include: {
      _count: { select: { members: true, events: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getOrganization(orgId: string) {
  await requireOrgAccess(orgId, ["OWNER", "ADMIN", "EVENT_MANAGER"]);

  return prisma.organization.findUnique({
    where: { id: orgId },
    include: {
      members: { include: { user: { select: { id: true, name: true, email: true } } } },
      events: {
        include: { _count: { select: { waivers: true, checkIns: true } } },
        orderBy: { date: "desc" },
      },
    },
  });
}

export async function toggleMailchimp(orgId: string, enabled: boolean) {
  await requireRole(["SUPER_ADMIN"]);

  await prisma.organization.update({
    where: { id: orgId },
    data: { mailchimpEnabled: enabled },
  });
  revalidatePath("/admin/super");
  return { success: true };
}

export async function updateOrganization(orgId: string, data: { name?: string; waiverTemplate?: string; timezone?: string }) {
  const actor = await requireOrgAccess(orgId);

  // Explicit allowlist: server actions accept arbitrary JSON from the browser,
  // so never spread client data into a Prisma update (it would allow writing
  // relations like `events: { connect: ... }` or super-admin-only flags).
  const update: { name?: string; waiverTemplate?: string; timezone?: string } = {};
  if (typeof data?.timezone === "string") {
    if (!isValidTimeZone(data.timezone)) return { error: "Unknown time zone" };
    update.timezone = data.timezone;
  }
  if (typeof data?.name === "string") {
    const name = data.name.trim();
    if (!name || name.length > 200) return { error: "Organization name must be 1–200 characters" };
    update.name = name;
  }
  if (typeof data?.waiverTemplate === "string") {
    if (data.waiverTemplate.length > 200_000) return { error: "Waiver template is too long" };
    update.waiverTemplate = sanitizeHtml(data.waiverTemplate);
  }

  const before = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { name: true, timezone: true, waiverTemplate: true },
  });
  await prisma.organization.update({
    where: { id: orgId },
    data: update,
  });
  const changed = (Object.keys(update) as (keyof typeof update)[]).filter((k) => before && before[k] !== update[k]);
  if (changed.length) {
    await recordAudit({
      orgId, actor, action: "org.update", targetType: "organization", targetId: orgId,
      summary: `Changed ${changed.join(", ")}`,
      // Keep the previous waiver template so a bad edit can be undone.
      details: Object.fromEntries(changed.map((k) => [k, { from: before?.[k], to: update[k] }])),
    });
  }
  revalidatePath(`/admin/org/${orgId}`);
  return { success: true };
}

/** Recent audit entries for an org (owners/admins). Details are omitted. */
export async function getOrgAuditLog(orgId: string, take: number = 50) {
  await requireOrgAccess(orgId);
  return prisma.auditLog.findMany({
    where: { orgId },
    orderBy: { createdAt: "desc" },
    take: Math.min(Math.max(1, take), 200),
    select: { id: true, action: true, summary: true, actorEmail: true, createdAt: true },
  });
}

// ──────────────────────────────────────────
// Org Members
// ──────────────────────────────────────────

const ORG_ROLES = ["OWNER", "ADMIN", "EVENT_MANAGER"] as const;
type OrgRoleInput = (typeof ORG_ROLES)[number];

/** True when the current user may grant/remove the OWNER role in this org. */
async function canManageOwners(orgId: string, user: { id: string; role: string }) {
  if (user.role === "SUPER_ADMIN") return true;
  const me = await prisma.orgMember.findUnique({ where: { userId_orgId: { userId: user.id, orgId } } });
  return me?.role === "OWNER";
}

export async function addOrgMember(orgId: string, email: string, role: OrgRoleInput) {
  const actor = await requireOrgAccess(orgId);

  if (!ORG_ROLES.includes(role)) return { error: "Invalid role" };
  if (role === "OWNER" && !(await canManageOwners(orgId, actor))) {
    return { error: "Only an owner can add another owner" };
  }

  const user = await prisma.user.findFirst({
    where: { email: { equals: (email || "").trim(), mode: "insensitive" } },
  });
  if (!user) return { error: "No user found with that email" };

  const existing = await prisma.orgMember.findUnique({
    where: { userId_orgId: { userId: user.id, orgId } },
  });
  if (existing) return { error: "User is already a member of this organization" };

  await prisma.orgMember.create({
    data: { userId: user.id, orgId, role },
  });
  await recordAudit({ orgId, actor, action: "member.add", targetType: "user", targetId: user.id, summary: `Added ${user.email} as ${role}` });
  revalidatePath(`/admin/org/${orgId}/members`);
  return { success: true };
}

export async function removeOrgMember(orgId: string, memberId: string) {
  const actor = await requireOrgAccess(orgId);

  // Scope to this org: an admin of org A must not delete members of org B.
  const member = await prisma.orgMember.findFirst({ where: { id: memberId, orgId } });
  if (!member) return { error: "Member not found" };

  if (member.role === "OWNER") {
    if (!(await canManageOwners(orgId, actor))) return { error: "Only an owner can remove an owner" };
    const ownerCount = await prisma.orgMember.count({ where: { orgId, role: "OWNER" } });
    if (ownerCount <= 1) return { error: "An organization must keep at least one owner" };
  }

  await prisma.orgMember.delete({ where: { id: member.id } });
  const removed = await prisma.user.findUnique({ where: { id: member.userId }, select: { email: true } });
  await recordAudit({ orgId, actor, action: "member.remove", targetType: "user", targetId: member.userId, summary: `Removed ${removed?.email ?? member.userId} (${member.role})` });
  revalidatePath(`/admin/org/${orgId}/members`);
  return { success: true };
}

// ──────────────────────────────────────────
// Events
// ──────────────────────────────────────────

function generateShortCode(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

const RSVP_MODES: RsvpModeValue[] = ["OFF", "OPTIONAL", "REQUIRED"];

function checkEventTimes(date?: string | null, endDate?: string | null): string | null {
  if (date && isNaN(parseFloating(date).getTime())) return "Invalid start date";
  if (endDate && isNaN(parseFloating(endDate).getTime())) return "Invalid end date";
  if (date && endDate && parseFloating(endDate) <= parseFloating(date)) return "End time must be after the start time";
  return null;
}

export async function createEvent(orgId: string, data: {
  name: string;
  slug: string;
  date?: string;
  endDate?: string;
  location?: string;
  description?: string;
  rsvpMode?: RsvpModeValue;
}) {
  await requireOrgAccess(orgId);
  if (data.rsvpMode && !RSVP_MODES.includes(data.rsvpMode)) return { error: "Invalid RSVP setting" };
  const timeError = checkEventTimes(data.date, data.endDate);
  if (timeError) return { error: timeError };

  const slug = data.slug.toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/-+/g, "-");

  const existing = await prisma.event.findUnique({
    where: { orgId_slug: { orgId, slug } },
  });
  if (existing) return { error: "An event with this slug already exists in this organization" };

  // Generate unique short code
  let shortCode = generateShortCode();
  while (await prisma.event.findUnique({ where: { shortCode } })) {
    shortCode = generateShortCode();
  }

  // Copy org's waiver template as the event's starting template
  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { waiverTemplate: true },
  });

  const event = await prisma.event.create({
    data: {
      orgId,
      name: data.name,
      slug,
      shortCode,
      date: data.date ? parseFloating(data.date) : null,
      endDate: data.endDate ? parseFloating(data.endDate) : null,
      location: data.location || null,
      description: data.description || null,
      rsvpMode: data.rsvpMode ?? "OFF",
      waiverTemplate: org?.waiverTemplate || "",
    },
  });

  revalidatePath(`/admin/org/${orgId}/events`);
  return { success: true, eventId: event.id };
}

export async function updateEvent(eventId: string, data: {
  name?: string;
  date?: string | null;
  endDate?: string | null;
  location?: string | null;
  description?: string | null;
  rsvpMode?: RsvpModeValue;
}) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) return { error: "Event not found" };

  await requireOrgAccess(event.orgId);
  if (data.rsvpMode !== undefined && !RSVP_MODES.includes(data.rsvpMode)) return { error: "Invalid RSVP setting" };
  const timeError = checkEventTimes(
    data.date !== undefined ? data.date : event.date?.toISOString().slice(0, 16),
    data.endDate !== undefined ? data.endDate : event.endDate?.toISOString().slice(0, 16)
  );
  if (timeError) return { error: timeError };

  await prisma.event.update({
    where: { id: eventId },
    data: {
      ...(data.name !== undefined && { name: data.name }),
      ...(data.date !== undefined && { date: data.date ? parseFloating(data.date) : null }),
      ...(data.endDate !== undefined && { endDate: data.endDate ? parseFloating(data.endDate) : null }),
      ...(data.location !== undefined && { location: data.location }),
      ...(data.description !== undefined && { description: data.description }),
      ...(data.rsvpMode !== undefined && { rsvpMode: data.rsvpMode }),
    },
  });
  revalidatePath(`/admin/org/${event.orgId}/events/${eventId}`);
  return { success: true };
}

export async function deleteEvent(eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { _count: { select: { waivers: true } } },
  });
  if (!event) return { error: "Event not found" };

  const actor = await requireOrgAccess(event.orgId);

  if (event._count.waivers > 0) {
    return { error: "Cannot delete an event that has signed waivers. Remove all waivers first." };
  }

  await prisma.$transaction([
    prisma.eventManager.deleteMany({ where: { eventId } }),
    prisma.checkIn.deleteMany({ where: { eventId } }),
    prisma.event.delete({ where: { id: eventId } }),
  ]);
  await recordAudit({
    orgId: event.orgId, actor, action: "event.delete", targetType: "event", targetId: eventId,
    summary: `Deleted event "${event.name}"`,
    details: { name: event.name, slug: event.slug, date: event.date, endDate: event.endDate, location: event.location },
  });

  revalidatePath(`/admin/org/${event.orgId}/events`);
  redirect(`/admin/org/${event.orgId}/events`);
}

export async function getEvent(eventId: string) {
  await requireEventAccess(eventId);

  return prisma.event.findUnique({
    where: { id: eventId },
    include: {
      org: true,
      managers: { include: { user: { select: { id: true, name: true, email: true } } } },
      _count: { select: { waivers: true, checkIns: true } },
    },
  });
}

export async function getEventBySlug(orgSlug: string, eventSlug: string) {
  const org = await prisma.organization.findUnique({ where: { slug: orgSlug } });
  if (!org) return null;

  return prisma.event.findUnique({
    where: { orgId_slug: { orgId: org.id, slug: eventSlug } },
    include: { org: true },
  });
}

export async function getEventByShortCode(shortCode: string) {
  return prisma.event.findUnique({
    where: { shortCode },
    include: { org: true },
  });
}

// ──────────────────────────────────────────
// Event Managers
// ──────────────────────────────────────────

export async function addEventManager(eventId: string, email: string) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) return { error: "Event not found" };

  await requireOrgAccess(event.orgId);

  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return { error: "No user found with that email" };

  const existing = await prisma.eventManager.findUnique({
    where: { eventId_userId: { eventId, userId: user.id } },
  });
  if (existing) return { error: "User is already a manager of this event" };

  await prisma.eventManager.create({
    data: { eventId, userId: user.id },
  });
  revalidatePath(`/admin/org/${event.orgId}/events/${eventId}`);
  return { success: true };
}

export async function removeEventManager(eventId: string, managerId: string) {
  const manager = await prisma.eventManager.findUnique({
    where: { id: managerId },
    include: { event: true },
  });
  if (!manager) return { error: "Manager not found" };

  await requireOrgAccess(manager.event.orgId);

  await prisma.eventManager.delete({ where: { id: managerId } });
  revalidatePath(`/admin/org/${manager.event.orgId}/events/${eventId}`);
  return { success: true };
}

// ──────────────────────────────────────────
// Event Waiver Templates
// ──────────────────────────────────────────

export async function updateEventWaiverTemplate(eventId: string, template: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    include: { _count: { select: { waivers: true } } },
  });
  if (!event) return { error: "Event not found" };

  await requireOrgAccess(event.orgId);

  if (event._count.waivers > 0) {
    return { error: "This waiver has been signed and cannot be edited" };
  }

  await prisma.event.update({
    where: { id: eventId },
    data: { waiverTemplate: sanitizeHtml(template) },
  });
  revalidatePath(`/admin/org/${event.orgId}/events/${eventId}`);
  return { success: true };
}

// ──────────────────────────────────────────
// Waivers
// ──────────────────────────────────────────

interface WaiverInput {
  eventId: string;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  dateOfBirth: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  signatureType: "draw" | "type";
  signatureData: string;
  electronicConsent: boolean;
  /** Ignored: the signed text is rendered on the server (see renderWaiverTemplate). */
  waiverContentSnapshot?: string;
  turnstileToken?: string;
  /** Same-site path to return to after signing; anything else is ignored. */
  next?: string;
  /** RSVP arrival slot "YYYY-MM-DDTHH:MM" (floating), when the event offers them. */
  arrivalTime?: string | null;
  mailchimpOptIn: boolean;
  isVolunteer: boolean;
  volunteerHours?: number;
  familyMembers: { firstName: string; lastName: string; age: number; relationship: string; relationshipOther?: string }[];
  volntirMarketingOptIn?: boolean;
}

const MAX_SIGNATURE_BYTES = 500_000;

function validateWaiverInput(data: WaiverInput): string | null {
  const req = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max;
  if (!req(data.firstName, 100) || !req(data.lastName, 100)) return "Please enter your first and last name.";
  if (!req(data.email, 254) || !EMAIL_RE.test(data.email.trim())) return "Please enter a valid email address.";
  if (data.phone && (typeof data.phone !== "string" || data.phone.length > 40)) return "Phone number is too long.";
  if (!req(data.emergencyContactName, 200) || !req(data.emergencyContactPhone, 40)) return "Emergency contact is required.";
  const dob = new Date(data.dateOfBirth);
  if (isNaN(dob.getTime())) return "Please enter a valid date of birth.";
  const eighteen = new Date(dob);
  eighteen.setFullYear(eighteen.getFullYear() + 18);
  if (eighteen > new Date()) return "You must be 18 or older to sign this waiver.";
  if (data.signatureType !== "draw" && data.signatureType !== "type") return "Invalid signature.";
  if (!req(data.signatureData, MAX_SIGNATURE_BYTES)) return "Signature is required.";
  if (data.electronicConsent !== true) return "You must consent to sign electronically.";
  if (!Array.isArray(data.familyMembers) || data.familyMembers.length > 20) return "Too many family members.";
  for (const fm of data.familyMembers) {
    if (!req(fm.firstName, 100) || !req(fm.lastName, 100)) return "Each family member needs a first and last name.";
    if (!Number.isInteger(fm.age) || fm.age < 0 || fm.age > 17) return "Family member ages must be 0–17.";
    if (!req(fm.relationship, 50)) return "Each family member needs a relationship.";
  }
  if (data.volunteerHours !== undefined && (typeof data.volunteerHours !== "number" || data.volunteerHours < 0 || data.volunteerHours > 24)) {
    return "Expected volunteer hours must be between 0 and 24.";
  }
  return null;
}

export async function submitWaiver(data: WaiverInput) {
  const session = await auth();
  const userId = session?.user?.id || null;

  const invalid = validateWaiverInput(data);
  if (invalid) return { error: invalid };
  data = { ...data, email: data.email.trim().toLowerCase() };

  // Abuse protection: per-IP rate limit, and Turnstile for guests (signed-in
  // users are already authenticated).
  const ip = await clientIp();
  if (!(await rateLimit(`waiver:${ip}`, 30, 3600))) {
    return { error: "Too many waivers submitted from this connection. Please try again later." };
  }
  if (!userId && !(data.turnstileToken && (await verifyTurnstile(data.turnstileToken)))) {
    return { error: "Verification failed. Please complete the security check and try again." };
  }

  // Check for existing waiver by authenticated user
  if (userId) {
    const existingByUser = await prisma.waiver.findUnique({
      where: { userId_eventId: { userId, eventId: data.eventId } },
    });
    if (existingByUser) return { error: "You have already signed a waiver for this event" };
  }

  // Check for existing waiver by email (prevents duplicates for guests and authenticated users)
  const existingByEmail = await prisma.waiver.findFirst({
    where: { eventId: data.eventId, email: { equals: data.email, mode: "insensitive" } },
  });
  if (existingByEmail) return { error: "A waiver has already been signed with this email for this event" };

  const event = await prisma.event.findUnique({
    where: { id: data.eventId },
    include: { org: true },
  });
  if (!event) return { error: "Event not found" };

  // RSVP arrival time: validated against the event's live state, so a form
  // opened before the start but submitted after it simply drops the choice.
  const arrival = resolveArrivalChoice(rsvpState(event, event.org.timezone), data.arrivalTime);
  if ("error" in arrival) return { error: arrival.error };

  // Capture IP address and user agent for audit trail
  const headersList = await headers();
  const ipAddress = ip;
  const userAgent = headersList.get("user-agent") || "unknown";

  const isGuest = !userId;

  // The legal record is the text the server rendered — never client-supplied HTML.
  const waiverContentSnapshot = renderWaiverTemplate(event);

  const createdWaiver = await prisma.waiver.create({
    data: {
      userId,
      eventId: data.eventId,
      firstName: data.firstName,
      lastName: data.lastName,
      email: data.email,
      phone: data.phone || null,
      dateOfBirth: new Date(data.dateOfBirth),
      emergencyContactName: data.emergencyContactName,
      emergencyContactPhone: data.emergencyContactPhone,
      signatureType: data.signatureType,
      signatureData: data.signatureData,
      ipAddress,
      userAgent,
      electronicConsent: data.electronicConsent,
      waiverContentSnapshot,
      arrivalTime: arrival.arrivalTime,
      mailchimpOptIn: data.mailchimpOptIn,
      isVolunteer: data.isVolunteer,
      volunteerHours: data.isVolunteer && data.volunteerHours ? data.volunteerHours : null,
      familyMembers: data.familyMembers.length > 0 ? data.familyMembers : undefined,
    },
  });

  // Create VolunteerTimeLog if volunteer with hours (Flow 4)
  if (data.isVolunteer && data.volunteerHours && data.volunteerHours > 0) {
    const clockIn = event.date ? floatingToInstant(event.date, event.org.timezone) : new Date();
    const totalMinutes = Math.round(data.volunteerHours * 60);
    const clockOut = new Date(clockIn.getTime() + totalMinutes * 60000);

    try {
      await prisma.volunteerTimeLog.create({
        data: {
          organizationId: event.orgId,
          eventId: data.eventId,
          waiverId: createdWaiver.id,
          userId,
          volunteerEmail: data.email.toLowerCase(),
          volunteerName: `${data.firstName} ${data.lastName}`,
          clockIn,
          clockOut,
          totalMinutes,
          isManualEntry: true,
          status: "PENDING",
        },
      });
    } catch (error) {
      console.error("Failed to create volunteer time log from waiver:", error);
    }
  }

  // Send confirmation email (non-blocking, don't fail submission)
  try {
    await sendWaiverConfirmationEmail(
      data.email,
      data.firstName,
      event.name,
      event.org.name,
      new Date(),
      data.familyMembers.length,
      isGuest,
      waiverContentSnapshot,
      data.familyMembers.length > 0 ? data.familyMembers.map((fm) => ({
        firstName: fm.firstName,
        lastName: fm.lastName,
        relationship: fm.relationship,
      })) : undefined,
      arrival.arrivalTime ? formatSlotLabel(arrival.arrivalTime) : undefined
    );
  } catch (error) {
    console.error("Waiver confirmation email error:", error);
  }

  // Subscribe to Mailchimp if opted in (org-level audience — kept as-is)
  if (data.mailchimpOptIn) {
    try {
      await subscribeToMailchimp(data.email, data.firstName, data.lastName);
    } catch (error) {
      console.error("Mailchimp subscribe error:", error);
    }
  }

  // Subscribe to Resend Audience + update DB if user opted into Volntir marketing
  if (data.volntirMarketingOptIn) {
    subscribeToResendAudience(data.email, data.firstName, data.lastName).catch((err) =>
      console.error("[waiver] Resend audience subscribe failed:", err)
    );

    if (userId) {
      try {
        await prisma.user.update({
          where: { id: userId },
          data: { marketingOptIn: true },
        });
      } catch (error) {
        console.error("Marketing opt-in update error:", error);
      }
    }
  }

  const returnPath = safeReturnPath(data.next);
  if (returnPath) redirect(withQueryParam(returnPath, "signed", "1"));
  redirect(`/thank-you?r=${encodeURIComponent(createReceiptToken(createdWaiver.id))}`);
}

async function subscribeToMailchimp(email: string, firstName: string, lastName: string) {
  const apiKey = process.env.MAILCHIMP_API_KEY;
  const audienceId = process.env.MAILCHIMP_AUDIENCE_ID;

  if (!apiKey || !audienceId) return;

  const dataCenter = apiKey.split("-").pop();

  const response = await fetch(
    `https://${dataCenter}.api.mailchimp.com/3.0/lists/${audienceId}/members`,
    {
      method: "POST",
      headers: {
        Authorization: `apikey ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email_address: email,
        status: "subscribed",
        merge_fields: { FNAME: firstName, LNAME: lastName },
      }),
    }
  );

  if (!response.ok) {
    const errorData = await response.json();
    if (errorData.title === "Member Exists") return;
    throw new Error(`Mailchimp API error: ${errorData.title}`);
  }
}

export async function getEventWaivers(eventId: string, search?: string) {
  await requireEventAccess(eventId);

  if (search) {
    // Search signer fields AND family member names (JSON array)
    const searchLower = `%${search.toLowerCase()}%`;
    const waiverIds = await prisma.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM "Waiver"
      WHERE "eventId" = ${eventId}
      AND (
        LOWER("firstName") LIKE ${searchLower}
        OR LOWER("lastName") LIKE ${searchLower}
        OR LOWER("email") LIKE ${searchLower}
        OR EXISTS (
          SELECT 1 FROM jsonb_array_elements("familyMembers"::jsonb) AS fm
          WHERE LOWER(fm->>'firstName') LIKE ${searchLower}
          OR LOWER(fm->>'lastName') LIKE ${searchLower}
        )
      )
    `;
    const ids = waiverIds.map((w) => w.id);
    if (ids.length === 0) return [];

    return prisma.waiver.findMany({
      where: { id: { in: ids } },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
      orderBy: { createdAt: "desc" },
    });
  }

  return prisma.waiver.findMany({
    where: { eventId },
    include: {
      user: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getWaiver(id: string) {
  const waiver = await prisma.waiver.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, name: true, email: true } },
      event: { include: { org: true } },
    },
  });

  if (waiver) {
    await requireEventAccess(waiver.eventId);
  }

  return waiver;
}

export async function verifyVolunteerHours(waiverId: string, hours: number) {
  const user = await requireAuth();

  const waiver = await prisma.waiver.findUnique({
    where: { id: waiverId },
    select: { eventId: true, isVolunteer: true },
  });
  if (!waiver) return { error: "Waiver not found" };
  if (!waiver.isVolunteer) return { error: "This waiver is not marked as volunteer" };
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0 || hours > 1000) {
    return { error: "Hours must be between 0 and 1000" };
  }

  await requireEventAccess(waiver.eventId);

  await prisma.waiver.update({
    where: { id: waiverId },
    data: {
      verifiedHours: hours,
      hoursVerifiedAt: new Date(),
      hoursVerifiedBy: user.id,
    },
  });

  revalidatePath(`/admin/event/${waiver.eventId}/waivers`);
  return { success: true };
}

export async function getUserWaivers() {
  const user = await requireAuth();
  return prisma.waiver.findMany({
    where: { userId: user.id },
    include: {
      event: { include: { org: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function getUserWaiver(id: string) {
  const user = await requireAuth();
  return prisma.waiver.findFirst({
    where: { id, userId: user.id },
    include: {
      event: { include: { org: true } },
    },
  });
}

// ──────────────────────────────────────────
// Waiver Deletion (Organizer Data Management)
// ──────────────────────────────────────────

export async function deleteWaiver(waiverId: string) {
  const waiver = await prisma.waiver.findUnique({
    where: { id: waiverId },
    select: { eventId: true, event: { select: { orgId: true } } },
  });
  if (!waiver) return { error: "Waiver not found" };

  // Signed waivers are legal records: only org owners/admins may delete them
  // (event managers can view but not delete).
  const actor = await requireOrgAccess(waiver.event.orgId);

  // Archive the full record (incl. signature and hours) in the audit log first.
  const [full, logs] = await Promise.all([
    prisma.waiver.findUnique({ where: { id: waiverId } }),
    prisma.volunteerTimeLog.findMany({ where: { waiverId } }),
  ]);
  await recordAudit({
    orgId: waiver.event.orgId, actor, action: "waiver.delete", targetType: "waiver", targetId: waiverId,
    summary: `Deleted waiver for ${full?.firstName} ${full?.lastName} <${full?.email}>`,
    details: { waiver: full, volunteerTimeLogs: logs },
  });

  await prisma.$transaction([
    prisma.volunteerTimeLog.deleteMany({ where: { waiverId } }),
    prisma.waiver.delete({ where: { id: waiverId } }),
  ]);

  revalidatePath(`/admin/event/${waiver.eventId}/waivers`);
  return { success: true };
}

export async function deleteEventWaivers(eventId: string) {
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { orgId: true },
  });
  if (!event) return { error: "Event not found" };

  const actor = await requireOrgAccess(event.orgId);

  // Archive before bulk delete. Signatures are dropped here to keep the entry a
  // manageable size; everything else (names, contacts, snapshot) is kept.
  const [all, logs] = await Promise.all([
    prisma.waiver.findMany({ where: { eventId } }),
    prisma.volunteerTimeLog.findMany({ where: { eventId } }),
  ]);
  await recordAudit({
    orgId: event.orgId, actor, action: "waiver.delete_all", targetType: "event", targetId: eventId,
    summary: `Deleted all ${all.length} waivers for an event`,
    details: { waivers: all.map(({ signatureData: _sig, ...rest }) => ({ ...rest, signatureOmitted: !!_sig })), volunteerTimeLogs: logs },
  });

  await prisma.$transaction([
    prisma.volunteerTimeLog.deleteMany({ where: { eventId } }),
    prisma.waiver.deleteMany({ where: { eventId } }),
  ]);

  revalidatePath(`/admin/event/${eventId}/waivers`);
  return { success: true };
}

// ──────────────────────────────────────────
// Check-ins
// ──────────────────────────────────────────

export async function checkInUser(eventId: string, userId: string) {
  const checker = await requireEventAccess(eventId);

  const existing = await prisma.checkIn.findUnique({
    where: { userId_eventId: { userId, eventId } },
  });
  if (existing) return { error: "User is already checked in" };

  await prisma.checkIn.create({
    data: { userId, eventId, checkedInBy: checker.id },
  });
  revalidatePath(`/admin/event/${eventId}/checkin`);
  return { success: true };
}

export async function undoCheckIn(eventId: string, userId: string) {
  await requireEventAccess(eventId);

  await prisma.checkIn.delete({
    where: { userId_eventId: { userId, eventId } },
  });
  revalidatePath(`/admin/event/${eventId}/checkin`);
  return { success: true };
}

export async function getEventCheckIns(eventId: string) {
  await requireEventAccess(eventId);

  return prisma.checkIn.findMany({
    where: { eventId },
    include: {
      user: { select: { id: true, name: true, email: true } },
      checker: { select: { name: true } },
    },
    orderBy: { checkedInAt: "desc" },
  });
}

// ──────────────────────────────────────────
// Password Reset
// ──────────────────────────────────────────

export async function requestPasswordReset(data: { email: string; turnstileToken: string }) {
  if (!data.turnstileToken || !(await verifyTurnstile(data.turnstileToken))) {
    return { error: "Verification failed. Please try again." };
  }

  // Always return success to prevent email enumeration
  const successMsg = "If an account exists with that email, we've sent a password reset link.";

  if (!(await rateLimit(`pwreset:${await clientIp()}`, 10, 3600))) return { success: true, message: successMsg };

  const user = await prisma.user.findFirst({
    where: { email: { equals: (data.email || "").trim(), mode: "insensitive" } },
  });
  if (!user || !user.password) return { success: true, message: successMsg };
  // Use the stored address for the token + link so later lookups match exactly.
  data = { ...data, email: user.email };

  // Delete any existing reset tokens for this email
  await prisma.verificationToken.deleteMany({ where: { identifier: data.email } });

  // Generate and hash token
  const rawToken = crypto.randomBytes(32).toString("hex");
  const hashedToken = await bcrypt.hash(rawToken, 10);

  await prisma.verificationToken.create({
    data: {
      identifier: data.email,
      token: hashedToken,
      expires: new Date(Date.now() + 3600000), // 1 hour
    },
  });

  try {
    await sendPasswordResetEmail(data.email, rawToken);
  } catch (error) {
    console.error("Failed to send reset email:", error);
  }

  return { success: true, message: successMsg };
}

export async function resetPassword(data: { email: string; token: string; password: string }) {
  if (data.password.length < 8) return { error: "Password must be at least 8 characters" };

  const tokens = await prisma.verificationToken.findMany({
    where: { identifier: data.email },
  });

  let matchedToken = null;
  for (const t of tokens) {
    if (await bcrypt.compare(data.token, t.token)) {
      matchedToken = t;
      break;
    }
  }

  if (!matchedToken) return { error: "Invalid or expired reset link" };

  if (matchedToken.expires < new Date()) {
    await prisma.verificationToken.delete({
      where: { identifier_token: { identifier: matchedToken.identifier, token: matchedToken.token } },
    });
    return { error: "This reset link has expired" };
  }

  const hashedPassword = await bcrypt.hash(data.password, 10);

  await prisma.$transaction([
    prisma.user.update({
      where: { email: data.email },
      data: { password: hashedPassword },
    }),
    prisma.verificationToken.delete({
      where: { identifier_token: { identifier: matchedToken.identifier, token: matchedToken.token } },
    }),
  ]);

  return { success: true };
}

// ──────────────────────────────────────────
// User Profile
// ──────────────────────────────────────────

export async function getProfile() {
  const sessionUser = await requireAuth();

  const user = await prisma.user.findUnique({
    where: { id: sessionUser.id },
    select: {
      id: true,
      name: true,
      email: true,
      image: true,
      bio: true,
      password: true,
      accounts: { select: { provider: true } },
    },
  });

  if (!user) redirect("/auth/signin");

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    image: user.image,
    bio: user.bio,
    hasPassword: !!user.password,
    hasGoogle: user.accounts.some((a) => a.provider === "google"),
  };
}

export async function updateProfile(data: { name?: string; bio?: string }) {
  const user = await requireAuth();

  if (data.name !== undefined && data.name.trim() === "") {
    return { error: "Name cannot be empty" };
  }

  if (data.bio !== undefined && data.bio.length > 500) {
    return { error: "Bio must be 500 characters or less" };
  }

  await prisma.user.update({
    where: { id: user.id },
    data: {
      ...(data.name !== undefined && { name: data.name.trim() }),
      ...(data.bio !== undefined && { bio: data.bio.trim() || null }),
    },
  });

  revalidatePath("/account");
  return { success: true };
}

export async function changePassword(data: { currentPassword: string; newPassword: string }) {
  const sessionUser = await requireAuth();

  const user = await prisma.user.findUnique({
    where: { id: sessionUser.id },
    select: { password: true },
  });

  if (!user?.password) {
    return { error: "Password change is not available for Google-only accounts" };
  }

  const isValid = await bcrypt.compare(data.currentPassword, user.password);
  if (!isValid) return { error: "Current password is incorrect" };

  if (data.newPassword.length < 8) {
    return { error: "New password must be at least 8 characters" };
  }

  const hashedPassword = await bcrypt.hash(data.newPassword, 10);
  await prisma.user.update({
    where: { id: sessionUser.id },
    data: { password: hashedPassword },
  });

  return { success: true };
}

// ──────────────────────────────────────────
// Users (Super Admin)
// ──────────────────────────────────────────

export async function getUsers(search?: string) {
  await requireRole(["SUPER_ADMIN"]);

  const where = search
    ? {
        OR: [
          { name: { contains: search, mode: "insensitive" as const } },
          { email: { contains: search, mode: "insensitive" as const } },
        ],
      }
    : {};

  return prisma.user.findMany({
    where,
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      createdAt: true,
      _count: { select: { orgMembers: true, waivers: true } },
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function updateUserRole(userId: string, role: "SUPER_ADMIN" | "USER") {
  await requireRole(["SUPER_ADMIN"]);

  await prisma.user.update({
    where: { id: userId },
    data: { role },
  });
  revalidatePath("/admin/super/users");
  return { success: true };
}

// ──────────────────────────────────────────
// User's orgs (for nav/dashboard)
// ──────────────────────────────────────────

export async function getUserOrgs() {
  const user = await requireAuth();

  if (user.role === "SUPER_ADMIN") {
    return prisma.organization.findMany({
      orderBy: { name: "asc" },
    });
  }

  const memberships = await prisma.orgMember.findMany({
    where: { userId: user.id },
    include: { org: true },
  });
  return memberships.map((m) => m.org);
}

// ──────────────────────────────────────────
// Submissions (Support & Feature Requests)
// ──────────────────────────────────────────

export async function getSubmissionCounts() {
  await requireRole(["SUPER_ADMIN"]);
  const [supportCount, featureCount] = await Promise.all([
    prisma.supportTicket.count({ where: { status: "NEW" } }),
    prisma.featureRequest.count({ where: { status: "NEW" } }),
  ]);
  return { supportCount, featureCount, total: supportCount + featureCount };
}

export async function getSupportTickets(status?: string) {
  await requireRole(["SUPER_ADMIN"]);
  return prisma.supportTicket.findMany({
    where: status && status !== "ALL" ? { status: status as "NEW" | "IN_PROGRESS" | "RESOLVED" } : undefined,
    orderBy: { createdAt: "desc" },
  });
}

export async function getFeatureRequests(status?: string) {
  await requireRole(["SUPER_ADMIN"]);
  return prisma.featureRequest.findMany({
    where: status && status !== "ALL" ? { status: status as "NEW" | "IN_PROGRESS" | "RESOLVED" } : undefined,
    orderBy: { createdAt: "desc" },
  });
}

export async function getSupportTicket(id: string) {
  await requireRole(["SUPER_ADMIN"]);
  return prisma.supportTicket.findUnique({ where: { id } });
}

export async function getFeatureRequest(id: string) {
  await requireRole(["SUPER_ADMIN"]);
  return prisma.featureRequest.findUnique({ where: { id } });
}

export async function updateSubmissionStatus(type: "support" | "feature", id: string, status: "NEW" | "IN_PROGRESS" | "RESOLVED") {
  await requireRole(["SUPER_ADMIN"]);
  if (type === "support") {
    await prisma.supportTicket.update({ where: { id }, data: { status } });
  } else {
    await prisma.featureRequest.update({ where: { id }, data: { status } });
  }
  return { success: true };
}
