import { prisma } from "@/lib/prisma";
import { notFound } from "next/navigation";
import VolunteerTimeClock from "@/components/VolunteerTimeClock";
import { nowFloating, formatEventDate } from "@/lib/dates";

export const dynamic = "force-dynamic";

export default async function VolunteerPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ event?: string; tab?: string; link?: string }>;
}) {
  const { orgSlug } = await params;
  const { event: eventSlug, tab, link } = await searchParams;

  const org = await prisma.organization.findUnique({
    where: { slug: orgSlug },
    select: { id: true, name: true, slug: true, timezone: true },
  });
  if (!org) notFound();

  // Optional: focus on one event (from the event's volunteer link).
  const focusEvent = eventSlug
    ? await prisma.event.findUnique({
        where: { orgId_slug: { orgId: org.id, slug: eventSlug } },
        select: { id: true, slug: true, name: true, date: true, endDate: true, location: true },
      })
    : null;

  // Where to send someone who needs a waiver: the focused event, else the
  // soonest upcoming event (not merely the most recently created one).
  const now = nowFloating(org.timezone);
  const waiverEvent =
    focusEvent ??
    (await prisma.event.findFirst({
      where: { orgId: org.id, OR: [{ endDate: { gte: now } }, { endDate: null, date: { gte: now } }] },
      orderBy: { date: "asc" },
      select: { slug: true },
    })) ??
    (await prisma.event.findFirst({ where: { orgId: org.id }, orderBy: { createdAt: "desc" }, select: { slug: true } }));

  const initialTab = tab === "shifts" || tab === "clock" ? tab : "browse";

  return (
    <div className="min-h-screen bg-gray-50">
      <div className="bg-brand-dark text-white py-8">
        <div className="max-w-2xl mx-auto px-4 text-center">
          <h1 className="text-3xl font-bold">{org.name}</h1>
          {focusEvent ? (
            <>
              <p className="text-white/90 mt-2 text-lg">Volunteer for {focusEvent.name}</p>
              {focusEvent.date && (
                <p className="text-white/60 text-sm mt-1">
                  {formatEventDate(focusEvent.date, focusEvent.endDate)}
                  {focusEvent.location ? ` · ${focusEvent.location}` : ""}
                </p>
              )}
            </>
          ) : (
            <p className="text-white/70 mt-2">Volunteer Shifts &amp; Hours</p>
          )}
        </div>
      </div>
      <div className="max-w-2xl mx-auto px-4 py-8">
        {link === "expired" && (
          <div role="status" className="mb-4 bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-800">
            That email link has expired. Enter your email below and we&apos;ll send you a new code.
          </div>
        )}
        <VolunteerTimeClock
          orgId={org.id}
          orgSlug={org.slug}
          orgName={org.name}
          latestEventSlug={waiverEvent?.slug}
          focusEventId={focusEvent?.id}
          focusEventName={focusEvent?.name}
          initialTab={initialTab}
        />
      </div>
    </div>
  );
}
