import { requireAuth, getUserWaivers, getUserOrgs } from "@/lib/actions";
import { getVolunteerDashboard } from "@/lib/volunteer-actions";
import { prisma } from "@/lib/prisma";
import { getVerifiedVolunteerEmail } from "@/lib/volunteer-session";
import { redirect } from "next/navigation";
import Link from "next/link";

export const dynamic = "force-dynamic";

/** Slot times are floating; a day of slack covers every US zone without per-org lookups. */
function upcomingCutoff() {
  return new Date(Date.now() - 86400000);
}

export default async function DashboardPage() {
  const user = await requireAuth();

  // Redirect new OAuth users to welcome page for marketing opt-in
  const dbUser = await prisma.user.findUnique({
    where: { id: user.id },
    select: { marketingOptIn: true },
  });
  if (dbUser?.marketingOptIn === null) {
    redirect("/auth/welcome?callbackUrl=/dashboard");
  }
  const waivers = await getUserWaivers();
  const orgs = await getUserOrgs();
  const volunteerData = await getVolunteerDashboard();
  const openSessions = volunteerData.logs.filter((l) => !l.clockOut && l.status === "PENDING");

  // Upcoming shifts for this person (only when their email is verified, so an
  // unverified account can't see someone else's signups).
  const verifiedEmail = await getVerifiedVolunteerEmail();
  const upcomingSignups = verifiedEmail
    ? await prisma.volunteerSlotSignup.findMany({
        where: {
          volunteerEmail: verifiedEmail,
          status: { in: ["CONFIRMED", "WAITLISTED"] },
          // Floating times: a day of slack covers every US zone without needing each org's zone here.
          slot: { endTime: { gt: upcomingCutoff() } },
        },
        include: {
          slot: {
            select: {
              startTime: true,
              endTime: true,
              shift: { select: { title: true, event: { select: { name: true, org: { select: { name: true, slug: true } } } } } },
            },
          },
        },
        orderBy: { slot: { startTime: "asc" } },
        take: 10,
      })
    : [];
  const showOrgCard = orgs.length > 0 || user.role === "SUPER_ADMIN";
  const fmtSlot = (d: Date) =>
    d.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "UTC" });
  const totalVolunteerHours = waivers
    .filter((w) => w.isVolunteer)
    .reduce((sum, w) => sum + (w.verifiedHours ? Number(w.verifiedHours) : w.volunteerHours ? Number(w.volunteerHours) : 0), 0);

  return (
    <main className="min-h-screen bg-gray-50">
      <div className="bg-brand-dark text-white">
        <div className="max-w-4xl mx-auto px-4 py-8">
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="text-gray-400 text-sm mt-1">
            Welcome, <span className="text-gray-200">{user.name || user.email}</span>
            <span className="mx-2">·</span>
            <Link href="/account" className="text-gray-400 hover:text-white transition-colors underline underline-offset-2">
              Edit profile
            </Link>
          </p>
        </div>
      </div>

      <div className="max-w-4xl mx-auto px-4 py-6 space-y-4">
        {/* Upcoming volunteer shifts */}
        {upcomingSignups.length > 0 && (
          <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm p-5 border-l-4 border-l-accent">
            <h2 className="text-base font-bold text-gray-900 mb-3">Your Upcoming Shifts</h2>
            <ul className="divide-y divide-gray-100">
              {upcomingSignups.map((su) => (
                <li key={su.id} className="py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1">
                  <div>
                    <p className="text-sm font-medium text-gray-900">
                      {su.slot.shift.title}
                      {su.familyMemberName && <span className="text-gray-500 font-normal"> · {su.familyMemberName}</span>}
                      {su.status === "WAITLISTED" && (
                        <span className="ml-2 text-xs text-amber-700 bg-amber-50 px-2 py-0.5 rounded">Waitlist #{su.waitlistPosition}</span>
                      )}
                    </p>
                    <p className="text-xs text-gray-500">
                      {su.slot.shift.event.name} · {fmtSlot(su.slot.startTime)}
                    </p>
                  </div>
                  <Link href={`/volunteer/${su.slot.shift.event.org.slug}?tab=shifts`} className="text-xs text-brand hover:text-brand-hover font-medium">
                    Manage
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Admin Links */}
        {showOrgCard ? (
        <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm p-5 border-l-4 border-l-brand">
          <div className="flex items-center gap-2 mb-4">
            <svg className="w-5 h-5 text-brand" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.066 2.573c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.573 1.066c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.066-2.573c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
            </svg>
            <h2 className="text-base font-bold text-gray-900">Organizations</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {user.role === "SUPER_ADMIN" && (
              <Link
                href="/admin/super"
                className="inline-flex items-center gap-2 px-4 py-2 bg-brand-dark text-white text-sm font-medium rounded-lg hover:bg-gray-800 transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
                </svg>
                Super Admin Panel
              </Link>
            )}
            {orgs.map((org) => (
              <Link
                key={org.id}
                href={`/admin/org/${org.id}`}
                className="inline-flex items-center gap-2 px-4 py-2 bg-brand text-white text-sm font-medium rounded-lg hover:bg-brand-hover transition-colors"
              >
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5" />
                </svg>
                {org.name}
              </Link>
            ))}
            <Link
              href="/dashboard/new-org"
              className="inline-flex items-center gap-2 px-4 py-2 bg-white text-brand text-sm font-medium rounded-lg border border-brand/30 hover:bg-brand/5 transition-colors"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
              </svg>
              Create Organization
            </Link>
          </div>
        </div>
        ) : (
          <p className="text-sm text-gray-500">
            Organizing events?{" "}
            <Link href="/dashboard/new-org" className="text-brand hover:text-brand-hover underline">
              Create an organization
            </Link>{" "}
            to collect waivers and schedule volunteers.
          </p>
        )}

        {/* Volunteer Hours Summary */}
        {(waivers.some((w) => w.isVolunteer) || volunteerData.logs.length > 0) && (
          <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm p-5 border-l-4 border-l-teal-500">
            <div className="flex items-center gap-2 mb-3">
              <svg className="w-5 h-5 text-teal-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <h2 className="text-base font-bold text-gray-900">Volunteer Hours</h2>
            </div>

            {/* Org totals from time tracking */}
            {volunteerData.orgTotals.length > 0 && (
              <div className="space-y-2 mb-4">
                {volunteerData.orgTotals.map((org) => (
                  <div key={org.orgSlug} className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                    <div>
                      <p className="text-sm font-medium text-gray-900">{org.orgName}</p>
                      <p className="text-xs text-gray-500">
                        {Math.floor(org.approvedMinutes / 60)}h approved · {Math.floor(org.totalMinutes / 60)}h total
                      </p>
                    </div>
                    <Link
                      href={`/volunteer/${org.orgSlug}`}
                      className="text-xs text-brand hover:text-brand-hover font-medium"
                    >
                      Log hours
                    </Link>
                  </div>
                ))}
              </div>
            )}

            {/* Open sessions */}
            {openSessions.length > 0 && (
              <div className="mb-4">
                <p className="text-xs font-semibold text-amber-700 mb-2">Currently Clocked In</p>
                {openSessions.map((session) => (
                  <div key={session.id} className="flex items-center justify-between p-2 bg-amber-50 rounded-lg mb-1">
                    <span className="text-sm text-gray-700">
                      {session.familyMemberName || session.volunteerName} — {session.organization.name}
                    </span>
                    <Link
                      href={`/volunteer/${session.organization.slug}`}
                      className="text-xs text-amber-700 hover:text-amber-800 font-medium"
                    >
                      Clock out
                    </Link>
                  </div>
                ))}
              </div>
            )}

            {/* Time log entries */}
            {volunteerData.logs.filter((l) => l.clockOut).length > 0 && (
              <div className="mb-4">
                <p className="text-xs font-semibold text-gray-500 mb-2">Recent Time Logs</p>
                <div className="space-y-1">
                  {volunteerData.logs
                    .filter((l) => l.clockOut)
                    .map((log) => {
                      const mins = log.totalMinutes || 0;
                      const h = Math.floor(mins / 60);
                      const m = mins % 60;
                      const duration = h > 0 ? `${h}h ${m}m` : `${m}m`;
                      const statusStyles: Record<string, string> = {
                        PENDING: "bg-amber-100 text-amber-800",
                        APPROVED: "bg-green-100 text-green-800",
                        DISPUTED: "bg-red-100 text-red-800",
                        EXPIRED: "bg-gray-100 text-gray-600",
                      };
                      return (
                        <div key={log.id} className="flex items-center justify-between p-2.5 bg-gray-50 rounded-lg">
                          <div className="flex items-center gap-3">
                            <div>
                              <p className="text-sm text-gray-900">
                                {log.familyMemberName || log.volunteerName}
                                <span className="text-gray-400 mx-1">·</span>
                                <span className="text-gray-500">{log.organization.name}</span>
                              </p>
                              <p className="text-xs text-gray-400">
                                {new Date(log.clockIn).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
                                {" · "}
                                {new Date(log.clockIn).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                                {" — "}
                                {new Date(log.clockOut!).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-medium text-gray-900">{duration}</span>
                              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium ${statusStyles[log.status] || ""}`}>
                                {log.status}
                              </span>
                            </div>
                            {log.status === "DISPUTED" && log.adminNote && (
                              <p className="text-[11px] text-red-600 max-w-[200px] text-right">{log.adminNote}</p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Legacy waiver-based hours */}
            {waivers.some((w) => w.isVolunteer) && (
              <div className="flex items-baseline gap-1">
                <span className="text-3xl font-bold text-teal-700">{totalVolunteerHours}</span>
                <span className="text-sm text-gray-500">hours from event waivers</span>
              </div>
            )}
          </div>
        )}

        {/* My Waivers */}
        <div className="bg-white rounded-xl border border-gray-200/80 shadow-sm p-5 border-l-4 border-l-accent">
          <div className="flex items-center gap-2 mb-4">
            <svg className="w-5 h-5 text-accent" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
            </svg>
            <h2 className="text-base font-bold text-gray-900">My Waivers</h2>
          </div>
          {waivers.length === 0 ? (
            <div className="text-center py-8">
              <div className="w-14 h-14 bg-gray-100 rounded-full flex items-center justify-center mx-auto mb-3">
                <svg className="w-7 h-7 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <p className="text-gray-500 text-sm font-medium">No waivers signed yet</p>
              <p className="text-gray-400 text-xs mt-1">Your signed waivers will appear here</p>
            </div>
          ) : (
            <div className="space-y-2">
              {waivers.map((waiver) => (
                <Link
                  key={waiver.id}
                  href={`/dashboard/waivers/${waiver.id}`}
                  className="flex items-center justify-between p-4 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors"
                >
                  <div>
                    <div className="font-medium text-gray-900 text-sm">{waiver.event.name}</div>
                    <div className="text-xs text-gray-500 mt-0.5">{waiver.event.org.name}</div>
                    <div className="text-xs text-gray-400 mt-0.5">
                      Signed {new Date(waiver.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-green-50 text-green-700 border border-green-200/60">
                      <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>
                      Signed
                    </span>
                    {waiver.isVolunteer && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-teal-50 text-teal-700 border border-teal-200/60">
                        {waiver.verifiedHours ? (
                          <>
                            <svg className="w-3 h-3" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" /></svg>
                            {Number(waiver.verifiedHours)}h verified
                          </>
                        ) : waiver.volunteerHours ? (
                          <>{Number(waiver.volunteerHours)}h reported</>
                        ) : (
                          <>Volunteer</>
                        )}
                      </span>
                    )}
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
