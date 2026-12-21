import { requireOrgAccess, getEvent, getOrganization } from "@/lib/actions";
import { getEventShifts } from "@/lib/slot-actions";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import Link from "next/link";
import EventEditForm from "@/components/EventEditForm";
import EventManagerList from "@/components/EventManagerList";
import EventQRCode from "@/components/EventQRCode";
import EventWaiverTemplateEditor from "@/components/EventWaiverTemplateEditor";
import EventDeleteButton from "@/components/EventDeleteButton";
import CopyableUrl from "@/components/CopyableUrl";
import ShiftManager from "@/components/ShiftManager";
import EventAdminTabs from "@/components/EventAdminTabs";
import DuplicateEventForm from "@/components/DuplicateEventForm";
import RsvpSummaryCard from "@/components/RsvpSummaryCard";
import { getRsvpSummary } from "@/lib/rsvp-summary";
import { nowFloating } from "@/lib/dates";
import { eventVolunteerPath, eventWaiverPath } from "@/lib/event-links";

export const dynamic = "force-dynamic";

export default async function EventDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string; eventId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { orgId, eventId } = await params;
  const { tab } = await searchParams;
  await requireOrgAccess(orgId);
  const [event, org, shifts] = await Promise.all([
    getEvent(eventId),
    getOrganization(orgId),
    getEventShifts(eventId),
  ]);
  if (!event || !org) notFound();

  const headersList = await headers();
  const host = headersList.get("host") || "localhost:3000";
  const protocol = host.startsWith("localhost") ? "http" : "https";
  const baseUrl = `${protocol}://${host}`;

  const waiverPath = eventWaiverPath(org.slug, event.slug);
  const shortPath = `/e/${event.shortCode}`;
  const waiverUrl = `${baseUrl}${waiverPath}`;
  const shortUrl = `${baseUrl}${shortPath}`;
  const volunteerPath = eventVolunteerPath(org.slug, event.slug);
  const volunteerUrl = `${baseUrl}${volunteerPath}`;
  const volunteerShortUrl = `${baseUrl}/e/${event.shortCode}/volunteer`;
  const shiftCount = shifts.length;
  const rsvpSummary = await getRsvpSummary({ id: event.id, date: event.date, endDate: event.endDate, timezone: org.timezone });
  const eventStarted = !!event.date && nowFloating(org.timezone) >= event.date;

  return (
    <main className="min-h-screen bg-gray-100">
      <div className="bg-brand-dark text-white">
        <div className="max-w-4xl mx-auto px-4 py-6">
          <h1 className="text-2xl font-bold">{event.name}</h1>
          <p className="text-gray-300 text-sm mt-1">{org.name}</p>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-6">
        <EventAdminTabs initialTab={tab}>
          {{
            overview: (
              <div className="space-y-6">
                {(event.rsvpMode !== "OFF" || rsvpSummary.rsvpWaivers > 0) && (
                  <RsvpSummaryCard summary={rsvpSummary} mode={event.rsvpMode} started={eventStarted} />
                )}
                {/* Shareable Links */}
                <div className="bg-white rounded-lg shadow p-6">
                  <h2 className="text-lg font-bold text-gray-900 mb-3">Shareable Links</h2>
                  <h3 className="text-sm font-semibold text-gray-900">Waiver link (everyone attending)</h3>
                  <div className="space-y-3 mt-2">
                    <CopyableUrl label="Waiver full URL" url={waiverUrl} />
                    <CopyableUrl label="Waiver short URL" url={shortUrl} />
                  </div>
                  <h3 className="text-sm font-semibold text-gray-900 mt-5">Volunteer signup link (people helping out)</h3>
                  {shiftCount > 0 ? (
                    <>
                      <div className="space-y-3 mt-2">
                        <CopyableUrl label="Volunteer signup full URL" url={volunteerUrl} />
                        <CopyableUrl label="Volunteer signup short URL" url={volunteerShortUrl} />
                      </div>
                      <p className="text-xs text-gray-500 mt-2">
                        Volunteers sign the waiver (if they haven&apos;t), confirm their email, and pick shifts for this
                        event.
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-gray-500 mt-1">
                      Need volunteers? Add shifts on the Volunteer Shifts tab and the signup link will appear here.
                    </p>
                  )}
                  <div className="mt-5 flex flex-wrap gap-3">
                    <Link
                      href={waiverPath}
                      className="text-sm text-brand hover:text-brand-hover underline"
                      target="_blank"
                    >
                      Open waiver form
                    </Link>
                    <Link
                      href={`/admin/event/${eventId}/checkin`}
                      className="text-sm text-accent hover:text-accent-hover underline"
                    >
                      Check-in interface
                    </Link>
                    <Link
                      href={`/admin/event/${eventId}/waivers`}
                      className="text-sm text-gray-600 hover:text-gray-800 underline"
                    >
                      View waivers ({event._count.waivers})
                    </Link>
                  </div>
                </div>

                {/* QR Code */}
                <EventQRCode shortCode={event.shortCode} eventName={event.name} />

                {/* Stats */}
                <div className="grid grid-cols-2 gap-4">
                  <div className="bg-white rounded-lg shadow p-4 text-center">
                    <div className="text-3xl font-bold text-gray-900">{event._count.waivers}</div>
                    <div className="text-sm text-gray-500">Waivers</div>
                  </div>
                  <div className="bg-white rounded-lg shadow p-4 text-center">
                    <div className="text-3xl font-bold text-accent">{event._count.checkIns}</div>
                    <div className="text-sm text-gray-500">Check-ins</div>
                  </div>
                </div>
              </div>
            ),

            edit: (
              <div className="bg-white rounded-lg shadow p-6">
                <h2 className="text-lg font-bold text-gray-900 mb-4">Edit Event</h2>
                <EventEditForm
                  eventId={eventId}
                  defaultValues={{
                    name: event.name,
                    date: event.date ? new Date(event.date).toISOString().slice(0, 16) : "",
                    endDate: event.endDate ? new Date(event.endDate).toISOString().slice(0, 16) : "",
                    location: event.location || "",
                    description: event.description || "",
                    rsvpMode: event.rsvpMode,
                  }}
                />
              </div>
            ),

            shifts: (
              <div className="space-y-6">
              {shiftCount > 0 ? (
                <div className="bg-white rounded-lg shadow p-6 border-l-4 border-l-brand">
                  <h2 className="text-lg font-bold text-gray-900 mb-1">Volunteer signup link</h2>
                  <p className="text-sm text-gray-600 mb-3">
                    Send this link (or print the QR code) so volunteers can pick a shift. If they haven&apos;t signed the
                    waiver yet, they&apos;ll be asked to first.
                  </p>
                  <div className="space-y-3">
                    <CopyableUrl label="Full URL" url={volunteerUrl} />
                    <CopyableUrl label="Short URL" url={volunteerShortUrl} />
                  </div>
                  <div className="mt-3 flex gap-4">
                    <Link href={volunteerPath} target="_blank" className="text-sm text-brand hover:text-brand-hover underline">
                      Preview volunteer page
                    </Link>
                  </div>
                </div>
              ) : (
                <div className="bg-brand-light border border-orange-200 rounded-lg p-4 text-sm text-gray-700">
                  Add a shift below. Once it exists, a volunteer signup link and QR code appear here to share.
                </div>
              )}
              <ShiftManager
                eventId={eventId}
                initialShifts={JSON.parse(JSON.stringify(shifts))}
                eventDate={event.date ? new Date(event.date).toISOString() : null}
                eventEndDate={event.endDate ? new Date(event.endDate).toISOString() : null}
              />
              {shiftCount > 0 && (
                <EventQRCode shortCode={event.shortCode} eventName={event.name} variant="volunteer" />
              )}
              </div>
            ),

            waiver: (
              <div className="bg-white rounded-lg shadow p-6">
                <h2 className="text-lg font-bold text-gray-900 mb-4">Waiver Template</h2>
                <EventWaiverTemplateEditor
                  eventId={eventId}
                  template={event.waiverTemplate || org.waiverTemplate}
                  orgTemplate={org.waiverTemplate}
                  waiverCount={event._count.waivers}
                />
              </div>
            ),

            managers: (
              <div className="bg-white rounded-lg shadow p-6">
                <h2 className="text-lg font-bold text-gray-900 mb-4">Event Managers</h2>
                <EventManagerList
                  eventId={eventId}
                  managers={event.managers.map((m) => ({
                    id: m.id,
                    name: m.user.name || m.user.email || "",
                    email: m.user.email || "",
                  }))}
                />
              </div>
            ),

            settings: (
              <div className="space-y-6">
                <div className="bg-white rounded-lg shadow p-6">
                  <h2 className="text-lg font-bold text-gray-900 mb-1">Duplicate Event</h2>
                  <p className="text-sm text-gray-600 mb-4">
                    Copy this event&apos;s details, waiver, RSVP setting and shifts to a new date. Waivers and signups
                    aren&apos;t copied. Shift times move with the new start date.
                  </p>
                  <DuplicateEventForm
                    eventId={event.id}
                    orgId={orgId}
                    defaultName={event.name}
                    defaultSlug={`${event.slug}-copy`}
                    defaultDate={event.date ? new Date(event.date).toISOString().slice(0, 16) : ""}
                  />
                </div>
                <div className="bg-white rounded-lg shadow p-6">
                  <h2 className="text-lg font-bold text-gray-900 mb-3">Exports</h2>
                  <div className="flex flex-wrap gap-2 text-sm">
                    <a href={`/api/admin/events/${event.id}/export?type=waivers`} className="px-3 py-1.5 border border-gray-300 rounded-lg hover:bg-gray-50">Waivers (CSV)</a>
                    <a href={`/api/admin/events/${event.id}/export?type=signups`} className="px-3 py-1.5 border border-gray-300 rounded-lg hover:bg-gray-50">Shift signups (CSV)</a>
                    <a href={`/api/admin/events/${event.id}/export?type=hours`} className="px-3 py-1.5 border border-gray-300 rounded-lg hover:bg-gray-50">Volunteer hours (CSV)</a>
                    <a href={`/admin/event/${event.id}/roster`} target="_blank" className="px-3 py-1.5 border border-gray-300 rounded-lg hover:bg-gray-50">Printable roster</a>
                  </div>
                </div>
                <div className="bg-white rounded-lg shadow p-6 border border-red-200">
                  <h2 className="text-lg font-bold text-red-600 mb-2">Danger Zone</h2>
                  <p className="text-sm text-gray-500 mb-4">
                    Permanently delete this event and all associated data.
                  </p>
                  <EventDeleteButton
                    eventId={eventId}
                    eventName={event.name}
                    hasWaivers={event._count.waivers > 0}
                  />
                </div>

                <Link href={`/admin/org/${orgId}/events`} className="text-sm text-gray-500 hover:text-gray-700 underline">
                  Back to Events
                </Link>
              </div>
            ),
          }}
        </EventAdminTabs>
      </div>
    </main>
  );
}
