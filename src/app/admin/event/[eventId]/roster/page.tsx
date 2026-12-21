import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireEventAccess } from "@/lib/actions";
import { formatEventDate } from "@/lib/dates";
import PrintButton from "@/components/PrintButton";

export const dynamic = "force-dynamic";

const t = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const day = (d: Date) => d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "UTC" });

/** Printable volunteer roster: shifts → slots → names, phones, check-off box. */
export default async function RosterPage({ params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  await requireEventAccess(eventId);
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: {
      id: true,
      orgId: true,
      name: true,
      date: true,
      endDate: true,
      location: true,
      org: { select: { name: true } },
      volunteerShifts: {
        orderBy: { startTime: "asc" },
        include: {
          slots: {
            orderBy: { startTime: "asc" },
            include: {
              signups: {
                where: { status: { in: ["CONFIRMED", "WAITLISTED"] } },
                orderBy: [{ status: "asc" }, { waitlistPosition: "asc" }, { createdAt: "asc" }],
              },
            },
          },
        },
      },
    },
  });
  if (!event) notFound();

  // Phone numbers come from each volunteer's most recent waiver in this org.
  const emails = [...new Set(event.volunteerShifts.flatMap((s) => s.slots.flatMap((sl) => sl.signups.map((x) => x.volunteerEmail))))];
  const waivers = emails.length
    ? await prisma.waiver.findMany({
        where: { event: { orgId: event.orgId }, OR: emails.map((e) => ({ email: { equals: e, mode: "insensitive" as const } })) },
        orderBy: { signedAt: "desc" },
        select: { email: true, phone: true },
      })
    : [];
  const phoneByEmail = new Map<string, string>();
  for (const w of waivers) {
    const k = w.email.toLowerCase();
    if (!phoneByEmail.has(k) && w.phone) phoneByEmail.set(k, w.phone);
  }

  return (
    <main className="max-w-3xl mx-auto px-6 py-8 bg-white text-gray-900 print:p-0 print:max-w-none">
      <style>{`@media print { nav, header, footer, .no-print { display: none !important; } body { background: white; } section { break-inside: avoid; } }`}</style>
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <p className="text-sm text-gray-500">{event.org.name}</p>
          <h1 className="text-2xl font-bold">{event.name} · Volunteer Roster</h1>
          {event.date && <p className="text-sm text-gray-600">{formatEventDate(event.date, event.endDate)}{event.location ? ` · ${event.location}` : ""}</p>}
        </div>
        <PrintButton />
      </div>

      {event.volunteerShifts.length === 0 && <p className="text-gray-500">No shifts yet.</p>}

      {event.volunteerShifts.map((shift) => (
        <section key={shift.id} className="mb-6">
          <h2 className="text-lg font-bold border-b-2 border-gray-800 pb-1">
            {shift.title} <span className="font-normal text-gray-600 text-sm">· {day(shift.startTime)}</span>
          </h2>
          {shift.slots.map((slot) => {
            const confirmed = slot.signups.filter((s) => s.status === "CONFIRMED");
            const waitlist = slot.signups.filter((s) => s.status === "WAITLISTED");
            const empty = Math.max(0, slot.maxVolunteers - confirmed.length);
            return (
              <table key={slot.id} className="w-full text-sm mt-3 border-collapse">
                <caption className="text-left font-semibold py-1">
                  {t(slot.startTime)} – {t(slot.endTime)}{" "}
                  <span className="font-normal text-gray-500">({confirmed.length}/{slot.maxVolunteers})</span>
                </caption>
                <thead>
                  <tr className="text-left text-xs text-gray-500 border-b">
                    <th className="w-8 py-1">✓</th>
                    <th className="py-1">Name</th>
                    <th className="py-1">Phone</th>
                    <th className="py-1">Email</th>
                  </tr>
                </thead>
                <tbody>
                  {confirmed.map((s) => (
                    <tr key={s.id} className="border-b border-gray-200">
                      <td className="py-1.5"><span className="inline-block w-4 h-4 border border-gray-500" /></td>
                      <td className="py-1.5">{s.familyMemberName ? `${s.familyMemberName} (with ${s.volunteerName})` : s.volunteerName}</td>
                      <td className="py-1.5">{phoneByEmail.get(s.volunteerEmail.toLowerCase()) || ""}</td>
                      <td className="py-1.5 text-gray-600">{s.volunteerEmail}</td>
                    </tr>
                  ))}
                  {Array.from({ length: empty }).map((_, i) => (
                    <tr key={`open-${i}`} className="border-b border-gray-200 text-gray-400">
                      <td className="py-1.5"><span className="inline-block w-4 h-4 border border-gray-300" /></td>
                      <td className="py-1.5 italic" colSpan={3}>Open spot</td>
                    </tr>
                  ))}
                  {waitlist.map((s) => (
                    <tr key={s.id} className="border-b border-gray-100 text-gray-500">
                      <td className="py-1.5 text-xs">W{s.waitlistPosition}</td>
                      <td className="py-1.5">{s.familyMemberName || s.volunteerName}</td>
                      <td className="py-1.5">{phoneByEmail.get(s.volunteerEmail.toLowerCase()) || ""}</td>
                      <td className="py-1.5">{s.volunteerEmail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          })}
        </section>
      ))}
    </main>
  );
}
