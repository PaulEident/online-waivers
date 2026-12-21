import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireOrgAccess } from "@/lib/actions";
import { toCsv } from "@/lib/csv";
import { formatInTz } from "@/lib/dates";

export const dynamic = "force-dynamic";

// Floating wall-clock values (event/slot/arrival times).
const fl = (d: Date | null | undefined) =>
  d ? d.toISOString().slice(0, 16).replace("T", " ") : "";

/** CSV exports for an event: ?type=waivers | signups | hours. Org owners/admins only. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const type = req.nextUrl.searchParams.get("type") || "waivers";
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { id: true, slug: true, orgId: true, org: { select: { timezone: true } } },
  });
  if (!event) return new Response("Not found", { status: 404 });
  await requireOrgAccess(event.orgId);
  const tz = event.org.timezone;
  const at = (d: Date | null | undefined) => (d ? formatInTz(d, tz, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : "");

  let csv: string;
  if (type === "waivers") {
    const waivers = await prisma.waiver.findMany({
      where: { eventId },
      orderBy: { signedAt: "asc" },
      include: { checkIn: { select: { checkedInAt: true } } },
    });
    csv = toCsv(
      ["First name", "Last name", "Email", "Phone", "Date of birth", "Emergency contact", "Emergency phone", "Family members", "Family names", "Arrival (RSVP)", "Volunteer", "Signed at", "Checked in at"],
      waivers.map((w) => {
        const fam = Array.isArray(w.familyMembers) ? (w.familyMembers as { firstName?: string; lastName?: string; age?: number }[]) : [];
        return [
          w.firstName,
          w.lastName,
          w.email,
          w.phone,
          w.dateOfBirth.toISOString().slice(0, 10),
          w.emergencyContactName,
          w.emergencyContactPhone,
          fam.length,
          fam.map((f) => `${f.firstName ?? ""} ${f.lastName ?? ""}${f.age !== undefined ? ` (${f.age})` : ""}`.trim()).join("; "),
          fl(w.arrivalTime),
          w.isVolunteer ? "yes" : "",
          at(w.signedAt),
          at(w.checkIn?.checkedInAt),
        ];
      })
    );
  } else if (type === "signups") {
    const signups = await prisma.volunteerSlotSignup.findMany({
      where: { status: { in: ["CONFIRMED", "WAITLISTED"] }, slot: { shift: { eventId } } },
      include: { slot: { include: { shift: { select: { title: true } } } } },
      orderBy: [{ slot: { startTime: "asc" } }, { status: "asc" }, { waitlistPosition: "asc" }],
    });
    csv = toCsv(
      ["Shift", "Slot start", "Slot end", "Status", "Waitlist #", "Volunteer", "Family member", "Email", "Signed up at"],
      signups.map((s) => [
        s.slot.shift.title,
        fl(s.slot.startTime),
        fl(s.slot.endTime),
        s.status,
        s.waitlistPosition,
        s.volunteerName,
        s.familyMemberName,
        s.volunteerEmail,
        at(s.createdAt),
      ])
    );
  } else if (type === "hours") {
    const logs = await prisma.volunteerTimeLog.findMany({ where: { eventId }, orderBy: { clockIn: "asc" } });
    csv = toCsv(
      ["Volunteer", "Family member", "Email", "Clock in", "Clock out", "Minutes", "Hours", "Status", "Manual entry"],
      logs.map((l) => [
        l.volunteerName,
        l.familyMemberName,
        l.volunteerEmail,
        at(l.clockIn),
        at(l.clockOut),
        l.totalMinutes,
        l.totalMinutes !== null ? (l.totalMinutes / 60).toFixed(2) : "",
        l.status,
        l.isManualEntry ? "yes" : "",
      ])
    );
  } else {
    return new Response("Unknown export type", { status: 400 });
  }

  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${event.slug}-${type}.csv"`,
      "cache-control": "no-store",
    },
  });
}
