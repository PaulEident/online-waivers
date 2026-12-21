import type { RsvpSummary } from "@/lib/rsvp-summary";

/** Organizer view of pre-event RSVPs (waivers signed before the start). */
export default function RsvpSummaryCard({
  summary,
  mode,
  started,
}: {
  summary: RsvpSummary;
  mode: "OFF" | "OPTIONAL" | "REQUIRED";
  started: boolean;
}) {
  const max = Math.max(1, ...summary.slots.map((s) => s.people), summary.noTime.people);
  const rows = [
    ...summary.slots.map((s) => ({ key: s.key, label: s.label, waivers: s.waivers, people: s.people })),
    ...(summary.noTime.waivers > 0 ? [{ key: "none", label: "No time", waivers: summary.noTime.waivers, people: summary.noTime.people }] : []),
  ];
  return (
    <div className="bg-white rounded-lg shadow p-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <h2 className="text-lg font-bold text-gray-900">RSVPs</h2>
        <span className="text-xs text-gray-500">
          {mode === "OFF" ? "RSVP is off" : `RSVP ${mode === "REQUIRED" ? "required" : "optional"}`}
          {started ? " · event has started, arrival times closed" : ""}
        </span>
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
        <div className="bg-gray-50 rounded-lg p-3">
          <dt className="text-xs text-gray-500">Expected people</dt>
          <dd className="text-2xl font-bold text-gray-900">{summary.rsvpPeople}</dd>
        </div>
        <div className="bg-gray-50 rounded-lg p-3">
          <dt className="text-xs text-gray-500">Advance waivers</dt>
          <dd className="text-2xl font-bold text-gray-900">{summary.rsvpWaivers}</dd>
        </div>
        <div className="bg-gray-50 rounded-lg p-3">
          <dt className="text-xs text-gray-500">All people signed</dt>
          <dd className="text-2xl font-bold text-gray-900">{summary.totalPeople}</dd>
        </div>
        <div className="bg-gray-50 rounded-lg p-3">
          <dt className="text-xs text-gray-500">All waivers</dt>
          <dd className="text-2xl font-bold text-gray-900">{summary.totalWaivers}</dd>
        </div>
      </dl>
      {rows.length > 0 ? (
        <>
          <h3 className="text-sm font-semibold text-gray-700 mb-2">Planned arrival (people)</h3>
          <table className="w-full text-sm">
            <thead className="sr-only">
              <tr><th>Arrival</th><th>People</th><th>Waivers</th></tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="py-1 pr-3 w-20 text-gray-700 whitespace-nowrap">{r.label}</td>
                  <td className="py-1 w-full">
                    <div className="h-5 bg-gray-100 rounded">
                      <div
                        className={`h-5 rounded ${r.key === "none" ? "bg-gray-400" : "bg-brand"}`}
                        style={{ width: `${(r.people / max) * 100}%` }}
                      />
                    </div>
                  </td>
                  <td className="py-1 pl-3 text-right text-gray-900 font-medium tabular-nums whitespace-nowrap">
                    {r.people}
                    <span className="text-gray-400 font-normal text-xs"> ({r.waivers})</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="text-xs text-gray-500 mt-2">People include family members on each waiver; the number in parentheses is waivers.</p>
        </>
      ) : (
        <p className="text-sm text-gray-500">
          {mode === "OFF"
            ? "Turn on RSVP in Settings to ask people to sign in advance and pick an arrival time."
            : "No advance RSVPs yet. Share the waiver link to collect them."}
        </p>
      )}
    </div>
  );
}
