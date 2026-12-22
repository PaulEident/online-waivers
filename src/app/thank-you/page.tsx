import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { verifyReceiptToken } from "@/lib/volunteer-session";
import { nowFloating, formatEventDate } from "@/lib/dates";
import { eventVolunteerPath } from "@/lib/event-links";

export const dynamic = "force-dynamic";

export default async function ThankYouPage({
  searchParams,
}: {
  searchParams: Promise<{ r?: string }>;
}) {
  const { r } = await searchParams;
  const waiverId = verifyReceiptToken(r);
  const waiver = waiverId
    ? await prisma.waiver.findUnique({
        where: { id: waiverId },
        select: {
          firstName: true,
          userId: true,
          familyMembers: true,
          arrivalTime: true,
          event: {
            select: {
              id: true,
              name: true,
              slug: true,
              date: true,
              endDate: true,
              location: true,
              shortCode: true,
              org: { select: { name: true, slug: true, timezone: true } },
            },
          },
        },
      })
    : null;

  // Without a valid receipt (expired/old link) show a generic confirmation.
  const event = waiver?.event;
  const name = waiver?.firstName || "there";
  const familyCount = Array.isArray(waiver?.familyMembers) ? waiver.familyMembers.length : 0;
  const session = await auth();
  const isSignedIn = !!session?.user;

  const openSlots = event
    ? await prisma.volunteerSlot.count({
        where: { shift: { eventId: event.id }, startTime: { gt: nowFloating(event.org.timezone) } },
      })
    : 0;

  return (
    <main className="min-h-screen bg-gray-100 flex items-center justify-center px-4 py-10">
      <div className="max-w-lg w-full text-center">
        <div className="bg-white rounded-xl shadow-lg p-8 md:p-12">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-6">
            <svg className="w-8 h-8 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
            </svg>
          </div>

          <h1 className="text-2xl md:text-3xl font-bold text-gray-900 mb-4">Thank You, {name}!</h1>

          <p className="text-gray-600 mb-2">
            {event ? (
              <>Your waiver for <strong>{event.name}</strong> has been signed.</>
            ) : (
              <>Your waiver has been signed.</>
            )}
          </p>

          {familyCount > 0 && (
            <p className="text-gray-600 mb-4">
              It covers you and{" "}
              <strong>
                {familyCount} family member{familyCount > 1 ? "s" : ""}
              </strong>
              .
            </p>
          )}

          {event && (
            <div className="bg-brand-light border border-orange-200 rounded-lg p-4 mt-6 text-left">
              <p className="text-sm text-brand-dark font-medium">{event.name}</p>
              {event.date && <p className="text-xs text-gray-600 mt-1">{formatEventDate(event.date, event.endDate)}</p>}
              {event.location && <p className="text-xs text-gray-600">{event.location}</p>}
              {waiver?.arrivalTime && (
                <p className="text-sm text-gray-800 mt-2">
                  You&apos;re RSVP&apos;d to arrive around{" "}
                  <strong>{waiver.arrivalTime.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" })}</strong>.
                </p>
              )}
              <p className="text-xs text-gray-600 mt-2">Please check in with event staff when you arrive.</p>
            </div>
          )}

          {event && openSlots > 0 && (
            <div className="mt-6 border-2 border-brand rounded-lg p-5 text-left">
              <h2 className="font-semibold text-gray-900">Want to help out?</h2>
              <p className="text-sm text-gray-600 mt-1">
                {event.org.name} is looking for volunteers for {event.name}. Pick a shift. We&apos;ll email you a
                code to confirm it&apos;s you.
              </p>
              <Link
                href={eventVolunteerPath(event.org.slug, event.slug)}
                className="inline-block mt-3 px-5 py-2.5 bg-brand hover:bg-brand-hover text-white font-semibold rounded-lg text-sm"
              >
                Pick a Volunteer Shift
              </Link>
            </div>
          )}

          {!isSignedIn ? (
            <div className="mt-8">
              <p className="text-sm text-gray-500 mb-3">
                Create a free account to view your signed waivers and speed up future events.
              </p>
              <Link
                href="/auth/participant/signup"
                className="inline-block px-8 py-3 bg-white border border-gray-300 hover:border-brand text-gray-800 font-semibold rounded-xl text-sm"
              >
                Create Free Account
              </Link>
            </div>
          ) : (
            <Link href="/dashboard" className="inline-block mt-8 text-sm text-brand hover:text-brand-hover underline">
              Go to your dashboard
            </Link>
          )}
        </div>

        {event && <p className="text-xs text-gray-400 mt-6">{event.org.name}</p>}
      </div>
    </main>
  );
}
