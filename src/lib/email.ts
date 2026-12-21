import { Resend } from "resend";
import { escapeHtml as esc } from "./sanitize";
import { createVolunteerToken } from "./volunteer-session";
import { eventVolunteerPath } from "./event-links";
import { buildIcsEvent } from "./ics";

const resend = new Resend(process.env.RESEND_API_KEY || "re_placeholder");

/**
 * Add a contact to the Resend Audience when a user opts into Volntir marketing emails.
 * Gracefully no-ops if RESEND_AUDIENCE_ID is not set.
 * Failures are logged but never thrown.
 */
export async function subscribeToResendAudience(
  email: string,
  firstName: string,
  lastName: string
): Promise<void> {
  const audienceId = process.env.RESEND_AUDIENCE_ID;
  if (!audienceId) {
    console.log("[Resend Audience] Skipped (no RESEND_AUDIENCE_ID):", email);
    return;
  }
  try {
    await resend.contacts.create({
      audienceId,
      email,
      firstName,
      lastName,
      unsubscribed: false,
    });
    console.log("[Resend Audience] Subscribed:", email);
  } catch (err: any) {
    // Resend returns a 409-equivalent if contact already exists — not an error worth surfacing
    console.error("[Resend Audience] Failed to subscribe:", email, err?.message ?? err);
  }
}

function getBaseUrl(): string {
  // Explicit override (set in Vercel env vars or .env)
  if (process.env.NEXT_PUBLIC_BASE_URL) return process.env.NEXT_PUBLIC_BASE_URL;
  // Vercel auto-provides the production domain
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL)
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  // Vercel auto-provides the deployment URL (preview/branch deploys)
  if (process.env.VERCEL_URL) return `https://${process.env.VERCEL_URL}`;
  // Local dev fallback
  return "http://localhost:3000";
}

/**
 * Link to a volunteer page (the org's, or one event's when `eventSlug` is given)
 * that also signs the recipient in (the link itself proves they own the inbox).
 * Valid for 30 days.
 */
export function volunteerPortalUrl(orgSlug: string, email: string, query: string = "", eventSlug?: string): string {
  const page = eventSlug ? eventVolunteerPath(orgSlug, eventSlug) : `/volunteer/${orgSlug}`;
  const token = createVolunteerToken(email, 30 * 86400);
  return `${getBaseUrl()}/v/auth?t=${encodeURIComponent(token)}&next=${encodeURIComponent(`${page}${query}`)}`;
}

export async function sendVolunteerCodeEmail(email: string, code: string, orgName?: string) {
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";
  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: email,
    subject: `${code} is your Volntir volunteer code`,
    text: `Your volunteer code is ${code}. It expires in 15 minutes. If you didn't request it, you can ignore this email.`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <h1 style="font-size: 22px; font-weight: bold; color: #111827; margin: 0 0 16px 0; text-align: center;">Your volunteer code</h1>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6; text-align: center;">
          Enter this code${orgName ? ` on the ${esc(orgName)} volunteer page` : ""} to view and sign up for shifts.
        </p>
        <p style="font-size: 36px; letter-spacing: 8px; font-weight: 700; color: #111827; text-align: center; margin: 24px 0;">${code}</p>
        <p style="color: #9CA3AF; font-size: 13px; line-height: 1.5; text-align: center;">
          This code expires in 15 minutes. If you didn't request it, you can safely ignore this email.
        </p>
      </div>
    `,
  });
}

export async function sendPasswordResetEmail(email: string, token: string) {
  const baseUrl = getBaseUrl();
  const resetUrl = `${baseUrl}/auth/reset-password?token=${token}&email=${encodeURIComponent(email)}`;
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";

  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: email,
    subject: "Reset your Volntir password",
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <div style="text-align: center; margin-bottom: 32px;">
          <h1 style="font-size: 24px; font-weight: bold; color: #111827; margin: 0;">Reset your password</h1>
        </div>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          We received a request to reset your password. Click the button below to choose a new one.
        </p>
        <div style="text-align: center; margin: 32px 0;">
          <a href="${resetUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 32px; border-radius: 8px; text-decoration: none;">
            Reset password
          </a>
        </div>
        <p style="color: #9CA3AF; font-size: 13px; line-height: 1.5;">
          This link expires in 1 hour. If you didn't request a password reset, you can safely ignore this email.
        </p>
        <hr style="border: none; border-top: 1px solid #E5E7EB; margin: 32px 0;" />
        <p style="color: #9CA3AF; font-size: 12px;">
          If the button doesn't work, copy and paste this URL into your browser:<br />
          <a href="${resetUrl}" style="color: #ea580c; word-break: break-all;">${resetUrl}</a>
        </p>
      </div>
    `,
  });
}

interface VolunteerHoursEntry {
  volunteerName: string;
  familyMemberName: string | null;
  clockIn: Date;
  clockOut: Date;
  totalMinutes: number;
}

export async function sendVolunteerHoursEmail(
  email: string,
  orgName: string,
  entries: VolunteerHoursEntry[],
  timeZone: string = "America/Chicago"
) {
  if (entries.length === 0) return;
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";
  const primaryName = entries[0].volunteerName;

  const entryRows = entries.map((entry) => {
    const hours = Math.floor(entry.totalMinutes / 60);
    const mins = entry.totalMinutes % 60;
    const duration = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
    const who = entry.familyMemberName || entry.volunteerName;
    const dateStr = entry.clockIn.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
    const timeIn = entry.clockIn.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
    const timeOut = entry.clockOut.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone });
    return `
      <tr>
        <td style="padding: 8px 12px; border-bottom: 1px solid #E5E7EB; color: #111827; font-size: 14px;">${esc(who)}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #E5E7EB; color: #6B7280; font-size: 14px;">${dateStr}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #E5E7EB; color: #6B7280; font-size: 14px;">${timeIn} — ${timeOut}</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #E5E7EB; color: #111827; font-weight: 600; font-size: 14px;">${duration}</td>
      </tr>`;
  }).join("");

  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: email,
    subject: `Volunteer hours logged — ${orgName}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 40px 20px;">
        <div style="text-align: center; margin-bottom: 32px;">
          <h1 style="font-size: 24px; font-weight: bold; color: #111827; margin: 0;">Volunteer Hours Logged</h1>
        </div>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          Hi ${esc(primaryName)}, volunteer hours have been logged at <strong>${esc(orgName)}</strong>.
        </p>
        <table style="width: 100%; border-collapse: collapse; margin: 24px 0; background: #F9FAFB; border-radius: 8px; overflow: hidden;">
          <thead>
            <tr style="background: #F3F4F6;">
              <th style="padding: 8px 12px; text-align: left; color: #6B7280; font-size: 12px; font-weight: 600;">Who</th>
              <th style="padding: 8px 12px; text-align: left; color: #6B7280; font-size: 12px; font-weight: 600;">Date</th>
              <th style="padding: 8px 12px; text-align: left; color: #6B7280; font-size: 12px; font-weight: 600;">Time</th>
              <th style="padding: 8px 12px; text-align: left; color: #6B7280; font-size: 12px; font-weight: 600;">Total</th>
            </tr>
          </thead>
          <tbody>${entryRows}</tbody>
        </table>
        <p style="color: #9CA3AF; font-size: 13px; line-height: 1.5;">
          These hours are pending approval by the organization admin.
        </p>
      </div>
    `,
  });
}

export async function sendAdminVolunteerNotificationEmail(
  adminEmails: string[],
  orgName: string,
  orgId: string,
  entries: VolunteerHoursEntry[],
  timeZone: string = "America/Chicago"
) {
  if (entries.length === 0 || adminEmails.length === 0) return;
  const baseUrl = getBaseUrl();
  const reviewUrl = `${baseUrl}/admin/org/${orgId}/volunteer-hours?status=PENDING`;
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";

  const totalMins = entries.reduce((sum, e) => sum + e.totalMinutes, 0);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  const totalDuration = hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
  const names = [...new Set(entries.map((e) => e.familyMemberName || e.volunteerName))].join(", ");
  const dateStr = entries[0].clockIn.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric", timeZone });

  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: adminEmails,
    subject: `Volunteer hours to review — ${orgName}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <div style="text-align: center; margin-bottom: 32px;">
          <h1 style="font-size: 24px; font-weight: bold; color: #111827; margin: 0;">Volunteer Hours to Review</h1>
        </div>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          <strong>${esc(names)}</strong> logged <strong>${totalDuration}</strong> on ${dateStr} for <strong>${esc(orgName)}</strong>.
        </p>
        <div style="text-align: center; margin: 32px 0;">
          <a href="${reviewUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 32px; border-radius: 8px; text-decoration: none;">
            Review Hours
          </a>
        </div>
        <p style="color: #9CA3AF; font-size: 13px; line-height: 1.5;">
          You're receiving this because you're an admin of ${esc(orgName)} on Volntir.
        </p>
        <hr style="border: none; border-top: 1px solid #E5E7EB; margin: 32px 0;" />
        <p style="color: #9CA3AF; font-size: 12px;">
          If the button doesn't work, copy and paste this URL into your browser:<br />
          <a href="${reviewUrl}" style="color: #ea580c; word-break: break-all;">${reviewUrl}</a>
        </p>
      </div>
    `,
  });
}

// ──────────────────────────────────────────
// Volunteer Shift Emails
// ──────────────────────────────────────────

function formatSlotTime(start: Date, end: Date): string {
  // Slot times are floating wall-clock values stored in UTC fields.
  const dateStr = start.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
  const startTime = start.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  const endTime = end.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  return `${dateStr}, ${startTime} — ${endTime}`;
}

function listNames(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/**
 * One email per signup action, naming who is confirmed and who is
 * waitlisted, with the location, a calendar invite for confirmed spots, and a
 * signed link to manage/cancel shifts.
 */
export async function sendShiftSignupSummaryEmail(opts: {
  email: string;
  signerName: string;
  confirmed: string[];
  waitlisted: string[];
  shiftTitle: string;
  shiftDescription?: string | null;
  eventName: string;
  eventSlug: string;
  location?: string | null;
  orgName: string;
  orgSlug: string;
  timezone: string;
  slotId: string;
  slotStart: Date;
  slotEnd: Date;
}) {
  const { confirmed, waitlisted } = opts;
  if (confirmed.length + waitlisted.length === 0) return;
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";
  const manageUrl = volunteerPortalUrl(opts.orgSlug, opts.email, "?tab=shifts", opts.eventSlug);
  const when = formatSlotTime(opts.slotStart, opts.slotEnd);
  const allWaitlisted = confirmed.length === 0;
  const subject = allWaitlisted
    ? `Waitlisted: ${opts.shiftTitle} — ${opts.eventName}`
    : `Shift confirmed: ${opts.shiftTitle} — ${opts.eventName}`;

  const confirmedLine = confirmed.length
    ? `<p style="color: #166534; font-size: 15px; margin: 0 0 8px 0;"><strong>Confirmed:</strong> ${esc(listNames(confirmed))}</p>`
    : "";
  const waitlistLine = waitlisted.length
    ? `<p style="color: #9A3412; font-size: 15px; margin: 0 0 8px 0;"><strong>Waitlisted:</strong> ${esc(listNames(waitlisted))} — we'll email you if a spot opens.</p>`
    : "";

  const attachments = confirmed.length
    ? [
        {
          filename: "volunteer-shift.ics",
          content: Buffer.from(
            buildIcsEvent({
              uid: `slot-${opts.slotId}-${opts.email}`,
              title: `${opts.shiftTitle} — ${opts.eventName}`,
              description: [
                `Volunteer shift for ${opts.orgName}.`,
                `Who: ${listNames(confirmed)}`,
                opts.shiftDescription || "",
                `Manage your shifts: ${getBaseUrl()}${eventVolunteerPath(opts.orgSlug, opts.eventSlug)}?tab=shifts`,
              ].filter(Boolean).join("\n"),
              location: opts.location,
              start: opts.slotStart,
              end: opts.slotEnd,
              timezone: opts.timezone,
            })
          ).toString("base64"),
        },
      ]
    : undefined;

  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: opts.email,
    subject,
    attachments,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <div style="text-align: center; margin-bottom: 24px;">
          <h1 style="font-size: 24px; font-weight: bold; color: #111827; margin: 0;">${allWaitlisted ? "You're on the Waitlist" : "You're Confirmed!"}</h1>
        </div>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          Hi ${esc(opts.signerName)}, thanks for volunteering at <strong>${esc(opts.eventName)}</strong> with <strong>${esc(opts.orgName)}</strong>.
        </p>
        <div style="background-color: #F3F4F6; border-radius: 8px; padding: 16px; margin: 24px 0;">
          <p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">Shift</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 12px 0;">${esc(opts.shiftTitle)}</p>
          <p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">When</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 12px 0;">${when}</p>
          ${opts.location ? `<p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">Where</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 12px 0;">${esc(opts.location)}</p>` : ""}
          ${confirmedLine}
          ${waitlistLine}
        </div>
        ${confirmed.length ? `<p style="color: #6B7280; font-size: 13px; line-height: 1.5;">A calendar invite is attached.</p>` : ""}
        <div style="text-align: center; margin: 32px 0;">
          <a href="${manageUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 32px; border-radius: 8px; text-decoration: none;">
            View or Cancel My Shifts
          </a>
        </div>
        <p style="color: #9CA3AF; font-size: 13px; line-height: 1.5;">
          Can't make it? Please cancel so someone on the waitlist can take your spot.
        </p>
      </div>
    `,
  });
}

export async function sendWaitlistPromotionEmail(
  email: string,
  volunteerName: string,
  shiftTitle: string,
  eventName: string,
  orgName: string,
  slotStart: Date,
  slotEnd: Date,
  orgSlug: string,
  eventSlug: string
) {
  const volunteerUrl = volunteerPortalUrl(orgSlug, email, "?tab=shifts", eventSlug);
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";

  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: email,
    subject: `You're in! ${shiftTitle} — ${eventName}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <div style="text-align: center; margin-bottom: 32px;">
          <h1 style="font-size: 24px; font-weight: bold; color: #111827; margin: 0;">A Spot Opened Up!</h1>
        </div>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          Great news, ${esc(volunteerName)}! A spot opened up and you've been confirmed for a shift at <strong>${esc(eventName)}</strong> hosted by <strong>${esc(orgName)}</strong>.
        </p>
        <div style="background-color: #F0FDF4; border: 1px solid #BBF7D0; border-radius: 8px; padding: 16px; margin: 24px 0;">
          <p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">Shift</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 12px 0;">${esc(shiftTitle)}</p>
          <p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">When</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0;">${formatSlotTime(slotStart, slotEnd)}</p>
        </div>
        <div style="text-align: center; margin: 32px 0;">
          <a href="${volunteerUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 32px; border-radius: 8px; text-decoration: none;">
            View My Shifts
          </a>
        </div>
      </div>
    `,
  });
}

export async function sendShiftCancellationEmail(
  email: string,
  volunteerName: string,
  shiftTitle: string,
  eventName: string,
  orgName: string,
  slotStart: Date,
  slotEnd: Date,
  orgSlug: string,
  eventSlug: string
) {
  const volunteerUrl = volunteerPortalUrl(orgSlug, email, "", eventSlug);
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";

  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: email,
    subject: `Shift cancelled: ${shiftTitle} — ${eventName}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <div style="text-align: center; margin-bottom: 32px;">
          <h1 style="font-size: 24px; font-weight: bold; color: #111827; margin: 0;">Shift Cancelled</h1>
        </div>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          Hi ${esc(volunteerName)}, a shift you were signed up for at <strong>${esc(eventName)}</strong> hosted by <strong>${esc(orgName)}</strong> has been cancelled by the organizer.
        </p>
        <div style="background-color: #FEF2F2; border: 1px solid #FECACA; border-radius: 8px; padding: 16px; margin: 24px 0;">
          <p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">Shift</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 12px 0;">${esc(shiftTitle)}</p>
          <p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">Was scheduled for</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0;">${formatSlotTime(slotStart, slotEnd)}</p>
        </div>
        <div style="text-align: center; margin: 32px 0;">
          <a href="${volunteerUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 32px; border-radius: 8px; text-decoration: none;">
            Browse Available Shifts
          </a>
        </div>
      </div>
    `,
  });
}

export async function sendWaiverConfirmationEmail(
  email: string,
  firstName: string,
  eventName: string,
  orgName: string,
  signedAt: Date,
  familyMemberCount: number,
  isGuest: boolean = false,
  waiverContentSnapshot?: string,
  familyMembersDetail?: { firstName: string; lastName: string; relationship: string }[],
  arrivalLabel?: string
) {
  const baseUrl = getBaseUrl();
  const dashboardUrl = `${baseUrl}/dashboard`;
  const signupUrl = `${baseUrl}/auth/participant/signup`;
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";

  const familyLine = familyMemberCount > 0
    ? `<p style="color: #4B5563; font-size: 15px; line-height: 1.6;">You also registered <strong>${familyMemberCount} family member${familyMemberCount > 1 ? "s" : ""}</strong>.</p>`
    : "";

  const arrivalLine = arrivalLabel
    ? `<p style="color: #4B5563; font-size: 15px; line-height: 1.6;">You're RSVP'd to arrive around <strong>${esc(arrivalLabel)}</strong>. See you there!</p>`
    : "";

  const familyDetailSection = familyMembersDetail && familyMembersDetail.length > 0
    ? `<div style="background-color: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; padding: 16px; margin: 16px 0;">
        <p style="color: #6B7280; font-size: 13px; margin: 0 0 8px 0; font-weight: 600;">Family Members Covered</p>
        ${familyMembersDetail.map((fm) => `<p style="color: #111827; font-size: 14px; margin: 4px 0;">Signed as ${esc(fm.relationship)} of ${esc(fm.firstName)} ${esc(fm.lastName)}</p>`).join("")}
      </div>`
    : "";

  const waiverCopySection = waiverContentSnapshot
    ? `<div style="margin: 24px 0;">
        <p style="color: #6B7280; font-size: 13px; font-weight: 600; margin: 0 0 8px 0;">Your Signed Waiver</p>
        <div style="background-color: #F9FAFB; border: 1px solid #E5E7EB; border-radius: 8px; padding: 16px; max-height: 400px; overflow: auto; font-size: 13px; color: #374151; line-height: 1.6;">
          ${waiverContentSnapshot}
        </div>
        <p style="color: #9CA3AF; font-size: 12px; margin: 8px 0 0 0;">This is a copy of the waiver you signed. Keep this email for your records.</p>
      </div>`
    : "";

  await resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: email,
    subject: `Waiver signed: ${eventName}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <div style="text-align: center; margin-bottom: 32px;">
          <h1 style="font-size: 24px; font-weight: bold; color: #111827; margin: 0;">Waiver Confirmed</h1>
        </div>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          Hi ${esc(firstName)}, your waiver for <strong>${esc(eventName)}</strong> hosted by <strong>${esc(orgName)}</strong> has been signed successfully.
        </p>
        ${familyLine}
        ${arrivalLine}
        ${familyDetailSection}
        <div style="background-color: #F3F4F6; border-radius: 8px; padding: 16px; margin: 24px 0;">
          <p style="color: #6B7280; font-size: 13px; margin: 0 0 4px 0;">Signed on</p>
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0;">${signedAt.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</p>
        </div>
        ${waiverCopySection}
        ${isGuest ? `
        <div style="background-color: #FFF7ED; border: 1px solid #FFEDD5; border-radius: 8px; padding: 16px; margin: 24px 0; text-align: center;">
          <p style="color: #9A3412; font-size: 14px; font-weight: 600; margin: 0 0 8px 0;">Want to view your waiver anytime?</p>
          <a href="${signupUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 14px; padding: 10px 24px; border-radius: 8px; text-decoration: none;">
            Create a Free Account
          </a>
        </div>
        ` : `
        <div style="text-align: center; margin: 32px 0;">
          <a href="${dashboardUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 32px; border-radius: 8px; text-decoration: none;">
            View in Dashboard
          </a>
        </div>
        `}
        <p style="color: #9CA3AF; font-size: 13px; line-height: 1.5;">
          This is a confirmation that your liability waiver was submitted. Keep this email for your records.
        </p>
        ${!isGuest ? `
        <hr style="border: none; border-top: 1px solid #E5E7EB; margin: 32px 0;" />
        <p style="color: #9CA3AF; font-size: 12px;">
          If the button doesn't work, copy and paste this URL into your browser:<br />
          <a href="${dashboardUrl}" style="color: #ea580c; word-break: break-all;">${dashboardUrl}</a>
        </p>
        ` : ""}
      </div>
    `,
  });
}

function plainToHtml(text: string): string {
  return esc(text)
    .split(/\n{2,}/)
    .map((para) => `<p style="color: #374151; font-size: 15px; line-height: 1.6; margin: 0 0 12px 0;">${para.replace(/\n/g, "<br>")}</p>`)
    .join("");
}

/** Organizer → volunteer message. Body is plain text from the organizer, escaped. */
export async function sendOrganizerMessageEmail(opts: {
  to: string;
  orgName: string;
  orgSlug: string;
  eventName: string;
  subject: string;
  body: string;
  replyTo?: string;
}) {
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";
  const manageUrl = volunteerPortalUrl(opts.orgSlug, opts.to, "?tab=shifts");
  return resend.emails.send({
    from: `${opts.orgName.replace(/[<>"\r\n]/g, "")} via Volntir <${fromEmail}>`,
    to: opts.to,
    replyTo: opts.replyTo,
    subject: opts.subject,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 32px 20px;">
        <p style="color: #6B7280; font-size: 13px; margin: 0 0 16px 0;">Message from <strong>${esc(opts.orgName)}</strong> about <strong>${esc(opts.eventName)}</strong></p>
        ${plainToHtml(opts.body)}
        <p style="margin: 24px 0 0 0;"><a href="${manageUrl}" style="color: #ea580c; font-size: 14px;">View my shifts</a></p>
        <p style="color: #9CA3AF; font-size: 12px; margin-top: 24px;">You're receiving this because you signed up to volunteer. Reply to reach the organizer.</p>
      </div>
    `,
  });
}

/** Day-before reminder for one person's slot (names everyone on their signup). */
export async function sendShiftReminderEmail(opts: {
  to: string;
  names: string[];
  shiftTitle: string;
  eventName: string;
  location?: string | null;
  orgName: string;
  orgSlug: string;
  slotStart: Date;
  slotEnd: Date;
}) {
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";
  const manageUrl = volunteerPortalUrl(opts.orgSlug, opts.to, "?tab=shifts");
  const when = formatSlotTime(opts.slotStart, opts.slotEnd);
  return resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: opts.to,
    subject: `Reminder: ${opts.shiftTitle} — ${opts.eventName}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <h1 style="font-size: 22px; font-weight: bold; color: #111827; margin: 0 0 16px 0;">See you soon!</h1>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          A reminder that ${esc(listNames(opts.names))} ${opts.names.length > 1 ? "are" : "is"} volunteering for <strong>${esc(opts.orgName)}</strong>.
        </p>
        <div style="background-color: #F3F4F6; border-radius: 8px; padding: 16px; margin: 20px 0;">
          <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 6px 0;">${esc(opts.shiftTitle)} · ${esc(opts.eventName)}</p>
          <p style="color: #374151; font-size: 14px; margin: 0;">${when}</p>
          ${opts.location ? `<p style="color: #374151; font-size: 14px; margin: 6px 0 0 0;">${esc(opts.location)}</p>` : ""}
        </div>
        <p style="color: #6B7280; font-size: 14px;">Can't make it anymore? Please cancel so someone on the waitlist can take your spot.</p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${manageUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 28px; border-radius: 8px; text-decoration: none;">View or Cancel</a>
        </div>
      </div>
    `,
  });
}

/** Shift moved to a new time by the organizer. */
export async function sendShiftRescheduledEmail(opts: {
  to: string;
  names: string[];
  shiftTitle: string;
  eventName: string;
  orgName: string;
  orgSlug: string;
  oldStart: Date;
  oldEnd: Date;
  newStart: Date;
  newEnd: Date;
}) {
  const fromEmail = process.env.RESEND_FROM_EMAIL || "noreply@volntir.com";
  const manageUrl = volunteerPortalUrl(opts.orgSlug, opts.to, "?tab=shifts");
  return resend.emails.send({
    from: `Volntir <${fromEmail}>`,
    to: opts.to,
    subject: `Time change: ${opts.shiftTitle} — ${opts.eventName}`,
    html: `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 480px; margin: 0 auto; padding: 40px 20px;">
        <h1 style="font-size: 22px; font-weight: bold; color: #111827; margin: 0 0 16px 0;">Your shift time changed</h1>
        <p style="color: #4B5563; font-size: 15px; line-height: 1.6;">
          ${esc(opts.orgName)} moved <strong>${esc(opts.shiftTitle)}</strong> (${esc(opts.eventName)}) for ${esc(listNames(opts.names))}.
        </p>
        <p style="color: #9CA3AF; font-size: 14px; text-decoration: line-through; margin: 12px 0 4px 0;">${formatSlotTime(opts.oldStart, opts.oldEnd)}</p>
        <p style="color: #111827; font-size: 15px; font-weight: 600; margin: 0 0 16px 0;">${formatSlotTime(opts.newStart, opts.newEnd)}</p>
        <p style="color: #6B7280; font-size: 14px;">If the new time doesn't work, please cancel so someone else can take your spot.</p>
        <div style="text-align: center; margin: 24px 0;">
          <a href="${manageUrl}" style="display: inline-block; background-color: #ea580c; color: white; font-weight: 600; font-size: 15px; padding: 12px 28px; border-radius: 8px; text-decoration: none;">View or Cancel</a>
        </div>
      </div>
    `,
  });
}
