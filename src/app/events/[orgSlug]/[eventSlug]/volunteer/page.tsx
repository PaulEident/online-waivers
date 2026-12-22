import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getEventBySlug } from "@/lib/actions";
import VolunteerTimeClock from "@/components/VolunteerTimeClock";
import VolunteerPageNotice from "@/components/VolunteerPageNotice";
import { formatEventDate } from "@/lib/dates";
import { eventVolunteerPath } from "@/lib/event-links";

export const dynamic = "force-dynamic";

type Params = Promise<{ orgSlug: string; eventSlug: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { orgSlug, eventSlug } = await params;
  const event = await getEventBySlug(orgSlug, eventSlug);
  if (!event) return {};
  const title = `Volunteer for ${event.name}`;
  const description = `Pick a volunteer shift for ${event.name} with ${event.org.name}.`;
  return { title, description, openGraph: { title, description } };
}

/** One event's volunteer shift signup: the link organizers share with helpers. */
export default async function EventVolunteerPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ tab?: string; link?: string; signed?: string }>;
}) {
  const { orgSlug, eventSlug } = await params;
  const { tab, link, signed } = await searchParams;

  const event = await getEventBySlug(orgSlug, eventSlug);
  if (!event) notFound();

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="bg-brand-dark text-white py-8">
        <div className="max-w-2xl mx-auto px-4 text-center">
          <p className="text-white/70">{event.org.name}</p>
          <h1 className="text-3xl font-bold mt-1">{event.name}</h1>
          <p className="text-white/90 mt-2 text-lg">Volunteer Shift Signup</p>
          {(event.date || event.location) && (
            <p className="text-white/60 text-sm mt-1">
              {[event.date ? formatEventDate(event.date, event.endDate) : "", event.location].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
      </div>
      <div className="max-w-2xl mx-auto px-4 py-8">
        <VolunteerPageNotice link={link} signed={signed} />
        <VolunteerTimeClock
          orgId={event.org.id}
          orgSlug={event.org.slug}
          orgName={event.org.name}
          waiverEventSlug={event.slug}
          returnPath={eventVolunteerPath(event.org.slug, event.slug)}
          focusEventId={event.id}
          focusEventName={event.name}
          initialTab={tab === "shifts" ? "shifts" : "browse"}
        />
        <p className="text-center text-sm text-gray-500 mt-8">
          Logging volunteer hours?{" "}
          <Link href={`/volunteer/${event.org.slug}?tab=clock`} className="text-brand hover:text-brand-hover underline">
            Open the {event.org.name} time clock
          </Link>
        </p>
      </div>
    </main>
  );
}
