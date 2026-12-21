import { prisma } from "@/lib/prisma";
import { notFound, redirect } from "next/navigation";
import VolunteerTimeClock from "@/components/VolunteerTimeClock";
import VolunteerPageNotice from "@/components/VolunteerPageNotice";
import { nowFloating } from "@/lib/dates";
import { eventVolunteerPath, withQueryParam } from "@/lib/event-links";

export const dynamic = "force-dynamic";

export default async function VolunteerPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ event?: string; tab?: string; link?: string; signed?: string }>;
}) {
  const { orgSlug } = await params;
  const { event: eventSlug, tab, link, signed } = await searchParams;

  const org = await prisma.organization.findUnique({
    where: { slug: orgSlug },
    select: { id: true, name: true, slug: true, timezone: true },
  });
  if (!org) notFound();

  // Older links focused one event with ?event=; that's now the event's own page.
  // (The time clock is org-wide, so ?tab=clock stays here.)
  if (eventSlug && tab !== "clock") {
    const event = await prisma.event.findUnique({
      where: { orgId_slug: { orgId: org.id, slug: eventSlug } },
      select: { slug: true },
    });
    if (event) {
      let target = eventVolunteerPath(org.slug, event.slug);
      if (tab) target = withQueryParam(target, "tab", tab);
      if (link) target = withQueryParam(target, "link", link);
      redirect(target);
    }
  }

  // Where to send someone who needs a waiver: the soonest upcoming event (not merely the most recently created one).
  const now = nowFloating(org.timezone);
  const waiverEvent =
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
          <p className="text-white/70 mt-2">Volunteer Shifts &amp; Hours</p>
        </div>
      </div>
      <div className="max-w-2xl mx-auto px-4 py-8">
        <VolunteerPageNotice link={link} signed={signed} />
        <VolunteerTimeClock
          orgId={org.id}
          orgSlug={org.slug}
          orgName={org.name}
          waiverEventSlug={waiverEvent?.slug}
          returnPath={`/volunteer/${org.slug}`}
          initialTab={initialTab}
        />
      </div>
    </div>
  );
}
