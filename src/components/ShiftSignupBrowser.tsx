"use client";

import { useState, useEffect, useCallback } from "react";
import { getOrgUpcomingShifts, signupPeopleForSlot } from "@/lib/slot-actions";

// Slot times are floating wall-clock values stored in UTC fields.
function formatTime(d: string | Date) {
  return new Date(d).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
}

function formatDate(d: string | Date) {
  return new Date(d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

type ShiftData = Awaited<ReturnType<typeof getOrgUpcomingShifts>>[number];
type Person = { key: string; label: string };

export default function ShiftSignupBrowser({
  orgId,
  volunteerName = "",
  familyMembers = [],
  eventId,
  eventName,
  readOnly = false,
  onRefreshNeeded,
}: {
  orgId: string;
  volunteerEmail?: string;
  volunteerName?: string;
  familyMembers?: { firstName: string; lastName: string }[];
  /** Show only this event's shifts (from the event's volunteer link). */
  eventId?: string;
  eventName?: string;
  /** Preview for visitors who haven't confirmed their email: no signup controls. */
  readOnly?: boolean;
  onRefreshNeeded?: () => void;
}) {
  const [shifts, setShifts] = useState<ShiftData[]>([]);
  const [loading, setLoading] = useState(true);
  const [showAllEvents, setShowAllEvents] = useState(false);
  const [busySlot, setBusySlot] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  // Per-slot selection of people ("" = the signer). Defaults to just the signer.
  const [selected, setSelected] = useState<Record<string, string[]>>({});

  const people: Person[] = [
    { key: "", label: `${volunteerName} (you)` },
    ...familyMembers.map((fm) => ({ key: `${fm.firstName} ${fm.lastName}`, label: `${fm.firstName} ${fm.lastName}` })),
  ];
  const filterEventId = showAllEvents ? undefined : eventId;

  const fetchShifts = useCallback(async () => {
    const result = await getOrgUpcomingShifts(orgId, filterEventId);
    setShifts(result);
    setLoading(false);
  }, [orgId, filterEventId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchShifts();
  }, [fetchShifts]);

  function selectionFor(slot: ShiftData["slots"][number]): string[] {
    const available = people.map((p) => p.key).filter((k) => !slot.mySignups.includes(k));
    const chosen = selected[slot.id];
    if (chosen) return chosen.filter((k) => available.includes(k));
    // Default: the signer if they aren't already signed up (or nobody).
    return available.includes("") ? [""] : [];
  }

  function toggle(slot: ShiftData["slots"][number], key: string) {
    const current = selectionFor(slot);
    const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
    setSelected((prev) => ({ ...prev, [slot.id]: next }));
  }

  async function handleSignup(slot: ShiftData["slots"][number]) {
    const chosen = selectionFor(slot);
    if (chosen.length === 0) {
      setError("Choose who is signing up for this slot.");
      return;
    }
    setError("");
    setSuccess("");
    setBusySlot(slot.id);
    const result = await signupPeopleForSlot(slot.id, chosen);
    setBusySlot(null);
    if ("error" in result && result.error) {
      setError(result.error);
      return;
    }
    const results = result.results || [];
    const confirmed = results.filter((r) => r.status === "CONFIRMED").map((r) => r.name);
    const waitlisted = results.filter((r) => r.status === "WAITLISTED").map((r) => r.name);
    const failed = results.filter((r) => r.error).map((r) => r.error!);
    const parts: string[] = [];
    if (confirmed.length) parts.push(`${confirmed.join(", ")} ${confirmed.length === 1 ? "is" : "are"} confirmed!`);
    if (waitlisted.length) parts.push(`${waitlisted.join(", ")} ${waitlisted.length === 1 ? "has" : "have"} been added to the waitlist.`);
    if (parts.length) setSuccess(`${parts.join(" ")} Check your email for details.`);
    if (failed.length) setError(failed.join(" "));
    setSelected((prev) => {
      const next = { ...prev };
      delete next[slot.id];
      return next;
    });
    await fetchShifts();
    onRefreshNeeded?.();
  }

  if (loading) {
    return <div className="bg-white rounded-lg shadow p-6 text-center text-gray-500 text-sm">Loading available shifts…</div>;
  }

  // Group by event
  const byEvent = shifts.reduce<Record<string, { eventName: string; location: string | null; shifts: ShiftData[] }>>((acc, shift) => {
    const key = shift.event.id;
    if (!acc[key]) acc[key] = { eventName: shift.event.name, location: shift.event.location, shifts: [] };
    acc[key].shifts.push(shift);
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div aria-live="polite" className="space-y-2">
        {error && (
          <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3">
            <p className="text-red-700 text-sm">{error}</p>
          </div>
        )}
        {success && (
          <div className="bg-green-50 border border-green-200 rounded-lg p-3">
            <p className="text-green-700 text-sm">{success}</p>
          </div>
        )}
      </div>

      {readOnly && shifts.length > 0 && (
        <h2 className="text-lg font-semibold text-gray-900">Available shifts</h2>
      )}

      {eventId && !readOnly && (
        <div className="flex items-center justify-between text-sm">
          <span className="text-gray-600">
            {showAllEvents ? "Showing all upcoming events" : `Showing shifts for ${eventName || "this event"}`}
          </span>
          <button onClick={() => { setLoading(true); setShowAllEvents((v) => !v); }} className="text-brand underline">
            {showAllEvents ? `Only ${eventName || "this event"}` : "Show all events"}
          </button>
        </div>
      )}

      {shifts.length === 0 && (
        <div className="bg-white rounded-lg shadow p-6 text-center">
          <p className="text-gray-700 text-sm font-medium">No open shifts right now.</p>
          <p className="text-gray-500 text-xs mt-1">Check back later. New shifts appear here as organizers add them.</p>
        </div>
      )}

      {Object.entries(byEvent).map(([evId, { eventName: evName, location, shifts: eventShifts }]) => (
        <section key={evId} aria-label={evName}>
          <h3 className="text-sm font-semibold text-gray-700 mb-2">
            {evName}
            {location && <span className="font-normal text-gray-500"> · {location}</span>}
          </h3>

          {eventShifts.map((shift) => (
            <div key={shift.id} className="bg-white rounded-lg shadow mb-3">
              <div className="p-4 border-b border-gray-100">
                <p className="font-medium text-gray-900">{shift.title}</p>
                {shift.description && <p className="text-sm text-gray-500 mt-1">{shift.description}</p>}
                <p className="text-xs text-gray-500 mt-1">
                  {formatDate(shift.startTime)}, {formatTime(shift.startTime)} – {formatTime(shift.endTime)}
                </p>
              </div>

              <ul className="divide-y divide-gray-100">
                {shift.slots.map((slot) => {
                  const spotsLeft = slot.maxVolunteers - slot.confirmedCount;
                  const signedUp = people.filter((p) => slot.mySignups.includes(p.key));
                  const available = people.filter((p) => !slot.mySignups.includes(p.key));
                  const chosen = selectionFor(slot);
                  return (
                    <li key={slot.id} className="px-4 py-3">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                        <div>
                          <p className="text-sm font-medium text-gray-900">
                            {formatTime(slot.startTime)} – {formatTime(slot.endTime)}
                          </p>
                          <p className={`text-xs ${spotsLeft > 0 ? "text-gray-500" : "text-amber-700"}`}>
                            {spotsLeft > 0
                              ? `${spotsLeft} of ${slot.maxVolunteers} spots left`
                              : `Full${slot.waitlistCount > 0 ? ` · ${slot.waitlistCount} on waitlist` : ""}`}
                          </p>
                          {signedUp.length > 0 && (
                            <p className="text-xs text-green-700 mt-1">
                              ✓ Signed up: {signedUp.map((p) => (p.key ? p.key : "you")).join(", ")}
                            </p>
                          )}
                        </div>

                        {!readOnly && available.length > 0 && (
                          <div className="flex flex-col sm:items-end gap-2">
                            {people.length > 1 && (
                              <fieldset className="flex flex-wrap gap-x-4 gap-y-2">
                                <legend className="sr-only">Who&apos;s coming to this slot?</legend>
                                {available.map((p) => (
                                  <label key={p.key || "self"} className="flex items-center gap-2 text-sm cursor-pointer min-h-[32px]">
                                    <input
                                      type="checkbox"
                                      checked={chosen.includes(p.key)}
                                      onChange={() => toggle(slot, p.key)}
                                      className="h-5 w-5 rounded border-gray-300 text-brand focus:ring-brand"
                                    />
                                    {p.label}
                                  </label>
                                ))}
                              </fieldset>
                            )}
                            <button
                              onClick={() => handleSignup(slot)}
                              disabled={busySlot !== null || chosen.length === 0}
                              className={`text-sm font-medium px-4 py-2 min-h-[44px] rounded-lg disabled:opacity-50 ${
                                spotsLeft > 0
                                  ? "bg-brand text-white hover:bg-brand-hover"
                                  : "bg-amber-100 text-amber-800 hover:bg-amber-200"
                              }`}
                            >
                              {busySlot === slot.id
                                ? "Signing up…"
                                : spotsLeft > 0
                                  ? chosen.length > 1 ? `Sign Up ${chosen.length} People` : "Sign Up"
                                  : "Join Waitlist"}
                            </button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}
