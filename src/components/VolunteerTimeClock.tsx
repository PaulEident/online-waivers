"use client";

import { useState, useEffect, useCallback } from "react";
import {
  getVolunteerSession,
  requestVolunteerCode,
  verifyVolunteerCode,
  signOutVolunteer,
  clockIn,
  clockOut,
  resolveExpiredSession,
  submitManualEntry,
} from "@/lib/volunteer-actions";
import MyShiftsList from "./MyShiftsList";
import ShiftSignupBrowser from "./ShiftSignupBrowser";
import { eventWaiverPath } from "@/lib/event-links";

interface VolunteerInfo {
  name: string;
  email: string;
  familyMembers: { firstName: string; lastName: string }[];
}

interface OpenSession {
  id: string;
  volunteerName: string;
  familyMemberName: string | null;
  clockIn: Date;
}

export default function VolunteerTimeClock({
  orgId,
  orgSlug,
  orgName,
  waiverEventSlug,
  returnPath,
  focusEventId,
  focusEventName,
  initialTab = "browse",
}: {
  orgId: string;
  orgSlug: string;
  orgName: string;
  /** Event whose waiver a volunteer without one should sign. */
  waiverEventSlug?: string;
  /** This page's path, so signing the waiver leads back here. */
  returnPath: string;
  /** Set on an event's own signup page: shows only its shifts, and no time clock. */
  focusEventId?: string;
  focusEventName?: string;
  initialTab?: "clock" | "shifts" | "browse";
}) {
  const [email, setEmail] = useState("");
  const [volunteer, setVolunteer] = useState<VolunteerInfo | null>(null);
  const [openSessions, setOpenSessions] = useState<OpenSession[]>([]);
  const [expiredSessions, setExpiredSessions] = useState<OpenSession[]>([]);
  const [selectedPeople, setSelectedPeople] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [showManualEntry, setShowManualEntry] = useState(false);
  const [manualDate, setManualDate] = useState("");
  const [manualStartTime, setManualStartTime] = useState("");
  const [manualEndTime, setManualEndTime] = useState("");
  const [expireEndTimes, setExpireEndTimes] = useState<Record<string, string>>({});
  const [activeTab, setActiveTab] = useState<"clock" | "shifts" | "browse">(initialTab);
  const [phase, setPhase] = useState<"loading" | "email" | "code" | "noWaiver" | "ready">("loading");
  const [code, setCode] = useState("");
  const [timeTrackingEnabled, setTimeTrackingEnabled] = useState(true);
  const [shiftsRefreshKey, setShiftsRefreshKey] = useState(0);

  const waiverHref = waiverEventSlug ? eventWaiverPath(orgSlug, waiverEventSlug, returnPath) : null;
  const showTimeClock = timeTrackingEnabled && !focusEventId;

  const loadSession = useCallback(async () => {
    const result = await getVolunteerSession(orgId);
    if (result.needsVerification) {
      setVolunteer(null);
      setPhase("email");
      return;
    }
    if (result.email) setEmail(result.email);
    if (result.noWaiver || !result.volunteer) {
      setVolunteer(null);
      setPhase("noWaiver");
      return;
    }
    setVolunteer(result.volunteer);
    setTimeTrackingEnabled(result.timeTrackingEnabled !== false);
    setOpenSessions((result.openSessions || []).map((s) => ({ ...s, clockIn: new Date(s.clockIn) })));
    setExpiredSessions((result.expiredSessions || []).map((s) => ({ ...s, clockIn: new Date(s.clockIn) })));
    setPhase("ready");
  }, [orgId]);

  useEffect(() => {
    // Initial load of the verified volunteer session (cookie-based).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadSession();
  }, [loadSession]);

  async function handleRequestCode(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");
    setLoading(true);
    const result = await requestVolunteerCode(email, orgId);
    setLoading(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    setCode("");
    setPhase("code");
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    const result = await verifyVolunteerCode(email, code);
    if (result.error) {
      setLoading(false);
      setError(result.error);
      return;
    }
    await loadSession();
    setLoading(false);
  }

  async function handleSignOut() {
    await signOutVolunteer();
    setVolunteer(null);
    setEmail("");
    setCode("");
    setError("");
    setSuccess("");
    setOpenSessions([]);
    setExpiredSessions([]);
    setSelectedPeople(new Set());
    setPhase("email");
  }

  async function handleClockIn() {
    if (selectedPeople.size === 0) {
      setError("Select at least one person to clock in");
      return;
    }
    setError("");
    setLoading(true);

    const entries = Array.from(selectedPeople).map((key) => {
      if (key === "__self__") {
        return { volunteerName: volunteer!.name };
      }
      const [firstName, lastName] = key.split("|");
      return {
        volunteerName: volunteer!.name,
        familyMemberName: `${firstName} ${lastName}`,
      };
    });

    const result = await clockIn(orgId, entries);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    setSuccess("Clocked in successfully!");
    setSelectedPeople(new Set());
    // Re-lookup to refresh state
    await loadSession();
  }

  async function handleClockOut(sessionId: string) {
    setError("");
    setLoading(true);
    const result = await clockOut(sessionId);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    const mins = result.totalMinutes || 0;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    setSuccess(`Clocked out! Total: ${h > 0 ? `${h}h ` : ""}${m}m`);

    // Re-lookup
    await loadSession();
  }

  async function handleResolveExpired(sessionId: string) {
    const endTime = expireEndTimes[sessionId];
    if (!endTime) {
      setError("Please enter the actual end time");
      return;
    }
    setError("");
    setLoading(true);
    const result = await resolveExpiredSession(sessionId, endTime);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    setSuccess("Session updated and submitted for review");
    // Re-lookup
    await loadSession();
  }

  async function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (selectedPeople.size === 0) {
      setError("Select at least one person");
      return;
    }
    setError("");
    setLoading(true);

    const entries = Array.from(selectedPeople).map((key) => {
      if (key === "__self__") {
        return {
          volunteerName: volunteer!.name,
          date: manualDate,
          startTime: manualStartTime,
          endTime: manualEndTime,
        };
      }
      const [firstName, lastName] = key.split("|");
      return {
        volunteerName: volunteer!.name,
        familyMemberName: `${firstName} ${lastName}`,
        date: manualDate,
        startTime: manualStartTime,
        endTime: manualEndTime,
      };
    });

    const result = await submitManualEntry(orgId, entries);
    setLoading(false);

    if (result.error) {
      setError(result.error);
      return;
    }

    setSuccess("Hours submitted for review!");
    setShowManualEntry(false);
    setManualDate("");
    setManualStartTime("");
    setManualEndTime("");
    setSelectedPeople(new Set());
  }

  function togglePerson(key: string) {
    setSelectedPeople((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <div className="space-y-6">
      {phase === "loading" && (
        <div className="bg-white rounded-lg shadow p-6 text-center text-gray-500 text-sm">Loading…</div>
      )}

      {/* Step 1: email */}
      {phase === "email" && (
        <form onSubmit={handleRequestCode} className="bg-white rounded-lg shadow p-6">
          <label htmlFor="volunteer-email" className="block text-sm font-medium text-gray-700 mb-1">
            Enter the email you used on your waiver
          </label>
          <p className="text-xs text-gray-500 mb-3">We&apos;ll email you a 6-digit code to confirm it&apos;s you.</p>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              id="volunteer-email"
              type="email"
              required
              autoComplete="email"
              autoCapitalize="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="your@email.com"
              className="flex-1 rounded-lg border border-gray-300 px-4 py-3 text-base sm:text-sm focus:outline-none focus:ring-2 focus:ring-brand"
            />
            <button
              type="submit"
              disabled={loading}
              className="bg-brand text-white px-6 py-3 rounded-lg font-medium hover:bg-brand-hover disabled:opacity-50"
            >
              {loading ? "Sending…" : "Email me a code"}
            </button>
          </div>
          {error && <p role="alert" className="text-red-600 text-sm mt-3">{error}</p>}
          {waiverHref && (
            <p className="text-sm text-gray-600 mt-4 pt-4 border-t border-gray-100">
              Haven&apos;t signed a waiver yet?{" "}
              <a href={waiverHref} className="text-brand hover:text-brand-hover font-medium underline">
                Sign the waiver first
              </a>
              {" "}and we&apos;ll bring you back here to pick a shift.
            </p>
          )}
        </form>
      )}

      {/* Step 2: code */}
      {phase === "code" && (
        <form onSubmit={handleVerifyCode} className="bg-white rounded-lg shadow p-6">
          <label htmlFor="volunteer-code" className="block text-sm font-medium text-gray-700 mb-1">
            Enter the code we sent to {email}
          </label>
          <p className="text-xs text-gray-500 mb-3">It can take a minute to arrive. Check spam if you don&apos;t see it.</p>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              id="volunteer-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              placeholder="123456"
              className="flex-1 rounded-lg border border-gray-300 px-4 py-3 text-lg tracking-widest focus:outline-none focus:ring-2 focus:ring-brand"
            />
            <button
              type="submit"
              disabled={loading || code.length !== 6}
              className="bg-brand text-white px-6 py-3 rounded-lg font-medium hover:bg-brand-hover disabled:opacity-50"
            >
              {loading ? "Checking…" : "Continue"}
            </button>
          </div>
          {error && <p role="alert" className="text-red-600 text-sm mt-3">{error}</p>}
          <button type="button" onClick={() => { setPhase("email"); setError(""); }} className="text-sm text-gray-500 underline mt-3">
            Use a different email or resend
          </button>
        </form>
      )}

      {/* Verified, but no waiver for this org yet */}
      {phase === "noWaiver" && (
        <div className="bg-white rounded-lg shadow p-6">
          <p className="text-gray-900 font-medium">No waiver on file for {email}</p>
          <p className="text-sm text-gray-600 mt-1">Volunteers need a signed waiver before picking shifts.</p>
          <div className="flex flex-wrap gap-4 mt-4">
            {waiverHref && (
              <a href={waiverHref} className="bg-brand text-white px-5 py-2 rounded-lg text-sm font-medium hover:bg-brand-hover">
                Sign the waiver
              </a>
            )}
            <button onClick={handleSignOut} className="text-sm text-gray-500 underline">Use a different email</button>
          </div>
        </div>
      )}

      {/* On an event's page, show what's available before asking anyone to sign in */}
      {focusEventId && phase !== "loading" && phase !== "ready" && (
        <ShiftSignupBrowser orgId={orgId} eventId={focusEventId} eventName={focusEventName} readOnly />
      )}

      {/* Volunteer Found */}
      {phase === "ready" && volunteer && (
        <>
          {/* Header with change email */}
          <div className="bg-white rounded-lg shadow p-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">
                  {volunteer.name}
                </h2>
                <p className="text-sm text-gray-500">{volunteer.email}</p>
              </div>
              <button
                onClick={handleSignOut}
                className="text-sm text-gray-500 hover:text-gray-700"
              >
                Not you? Sign out
              </button>
            </div>
          </div>

          {/* Tab Navigation */}
          <div role="tablist" aria-label="Volunteer sections" className="flex gap-1 bg-gray-100 rounded-lg p-1">
            {(
              [
                { key: "browse", label: "Browse Shifts" },
                { key: "shifts", label: "My Shifts" },
                ...(showTimeClock ? [{ key: "clock", label: "Time Clock" } as const] : []),
              ] as const
            ).map((tab) => (
              <button
                key={tab.key}
                role="tab"
                aria-selected={activeTab === tab.key}
                onClick={() => setActiveTab(tab.key)}
                className={`flex-1 py-2.5 px-2 sm:px-3 min-h-[44px] rounded-md text-sm font-medium transition-colors ${
                  activeTab === tab.key
                    ? "bg-white text-gray-900 shadow-sm"
                    : "text-gray-600 hover:text-gray-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* My Shifts Tab */}
          {activeTab === "shifts" && (
            <MyShiftsList
              key={shiftsRefreshKey}
              orgId={orgId}
              volunteerEmail={volunteer.email}
              onRefreshNeeded={() => setShiftsRefreshKey((k) => k + 1)}
            />
          )}

          {/* Browse Shifts Tab */}
          {activeTab === "browse" && (
            <ShiftSignupBrowser
              orgId={orgId}
              volunteerEmail={volunteer.email}
              volunteerName={volunteer.name}
              familyMembers={volunteer.familyMembers}
              eventId={focusEventId}
              eventName={focusEventName}
              onRefreshNeeded={() => setShiftsRefreshKey((k) => k + 1)}
            />
          )}

          {/* Time Clock Tab */}
          {activeTab === "clock" && <>

          {/* Legal Disclaimer */}
          <p className="text-xs text-gray-400 italic">
            Volntir records are for organizational tracking only. Courts and supervising agencies determine what constitutes valid documentation for compliance purposes.
          </p>

          {/* Messages */}
          <div aria-live="polite" className="space-y-2">
          {error && (
            <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-4">
              <p className="text-red-700 text-sm">{error}</p>
            </div>
          )}
          {success && (
            <div className="bg-green-50 border border-green-200 rounded-lg p-4">
              <p className="text-green-700 text-sm">{success}</p>
            </div>
          )}
          </div>

          {/* Expired Sessions */}
          {expiredSessions.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-6">
              <h3 className="text-sm font-semibold text-amber-800 mb-3">
                Expired Sessions — Please enter actual end time
              </h3>
              {expiredSessions.map((session) => (
                <div key={session.id} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 mb-4">
                  <span id={`expired-${session.id}`} className="text-sm text-gray-700">
                    {session.familyMemberName || session.volunteerName} —{" "}
                    {new Date(session.clockIn).toLocaleDateString()}{" "}
                    {new Date(session.clockIn).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </span>
                  <input
                    type="datetime-local"
                    aria-label={`Actual end time for ${session.familyMemberName || session.volunteerName}`}
                    aria-describedby={`expired-${session.id}`}
                    value={expireEndTimes[session.id] || ""}
                    onChange={(e) =>
                      setExpireEndTimes((prev) => ({
                        ...prev,
                        [session.id]: e.target.value,
                      }))
                    }
                    className="rounded border border-gray-300 px-3 py-2 text-base sm:text-sm w-full sm:w-auto"
                  />
                  <button
                    onClick={() => handleResolveExpired(session.id)}
                    disabled={loading}
                    className="bg-amber-600 text-white px-4 py-2 min-h-[44px] rounded text-sm hover:bg-amber-700 disabled:opacity-50"
                  >
                    Submit
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Open Sessions */}
          {openSessions.length > 0 && (
            <div className="bg-white rounded-lg shadow p-6">
              <h3 className="text-sm font-semibold text-gray-700 mb-3">
                Currently Clocked In
              </h3>
              {openSessions.map((session) => (
                <div
                  key={session.id}
                  className="flex items-center justify-between py-3 border-b last:border-0"
                >
                  <div>
                    <p className="text-sm font-medium text-gray-900">
                      {session.familyMemberName || session.volunteerName}
                    </p>
                    <p className="text-xs text-gray-500">
                      Since{" "}
                      {new Date(session.clockIn).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                  <button
                    onClick={() => handleClockOut(session.id)}
                    disabled={loading}
                    className="bg-red-600 text-white px-4 py-2 rounded-lg text-sm font-medium hover:bg-red-700 disabled:opacity-50"
                  >
                    Clock Out
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Person Selection + Clock In / Manual Entry */}
          <div className="bg-white rounded-lg shadow p-6">
            <h3 className="text-sm font-semibold text-gray-700 mb-3">
              {showManualEntry ? "Add Past Hours" : "Clock In"}
            </h3>

            {/* Person checkboxes */}
            <div className="space-y-2 mb-4">
              <label className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 hover:bg-gray-50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedPeople.has("__self__")}
                  onChange={() => togglePerson("__self__")}
                  className="h-4 w-4 rounded border-gray-300 text-brand focus:ring-brand"
                />
                <span className="text-sm font-medium text-gray-900">
                  {volunteer.name} (me)
                </span>
              </label>
              {volunteer.familyMembers.map((fm) => {
                const key = `${fm.firstName}|${fm.lastName}`;
                return (
                  <label
                    key={key}
                    className="flex items-center gap-3 p-3 rounded-lg border border-gray-200 hover:bg-gray-50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={selectedPeople.has(key)}
                      onChange={() => togglePerson(key)}
                      className="h-4 w-4 rounded border-gray-300 text-brand focus:ring-brand"
                    />
                    <span className="text-sm text-gray-900">
                      {fm.firstName} {fm.lastName}
                    </span>
                  </label>
                );
              })}
            </div>

            {/* Manual Entry Fields */}
            {showManualEntry ? (
              <form onSubmit={handleManualSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="manual-date" className="block text-xs font-medium text-gray-600 mb-1">
                      Date
                    </label>
                    <input
                      id="manual-date"
                      type="date"
                      required
                      value={manualDate}
                      onChange={(e) => setManualDate(e.target.value)}
                      className="w-full rounded border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-brand focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="manual-start" className="block text-xs font-medium text-gray-600 mb-1">
                      Start Time
                    </label>
                    <input
                      id="manual-start"
                      type="time"
                      required
                      value={manualStartTime}
                      onChange={(e) => setManualStartTime(e.target.value)}
                      className="w-full rounded border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-brand focus:outline-none"
                    />
                  </div>
                  <div>
                    <label htmlFor="manual-end" className="block text-xs font-medium text-gray-600 mb-1">
                      End Time
                    </label>
                    <input
                      id="manual-end"
                      type="time"
                      required
                      value={manualEndTime}
                      onChange={(e) => setManualEndTime(e.target.value)}
                      className="w-full rounded border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-brand focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex gap-3">
                  <button
                    type="submit"
                    disabled={loading}
                    className="bg-brand text-white px-6 py-2 rounded-lg font-medium hover:bg-brand-hover disabled:opacity-50"
                  >
                    {loading ? "Submitting..." : "Submit Hours"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowManualEntry(false)}
                    className="text-gray-600 px-4 py-2 rounded-lg hover:bg-gray-100"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex gap-3">
                <button
                  onClick={handleClockIn}
                  disabled={loading || selectedPeople.size === 0}
                  className="bg-green-600 text-white px-6 py-2 rounded-lg font-medium hover:bg-green-700 disabled:opacity-50"
                >
                  {loading ? "Clocking in..." : "Clock In"}
                </button>
                <button
                  onClick={() => setShowManualEntry(true)}
                  className="text-gray-600 px-4 py-2 rounded-lg border border-gray-300 hover:bg-gray-50"
                >
                  Add Past Hours
                </button>
              </div>
            )}
          </div>

          </>}
        </>
      )}
    </div>
  );
}
