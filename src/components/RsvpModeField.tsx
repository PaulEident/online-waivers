"use client";

type Mode = "OFF" | "OPTIONAL" | "REQUIRED";

const OPTIONS: { value: Mode; label: string; help: string }[] = [
  { value: "OFF", label: "Off", help: "Just a waiver. No RSVP prompt." },
  { value: "OPTIONAL", label: "Optional", help: "Ask people to sign in advance and pick an arrival time. Walk-ups welcome." },
  { value: "REQUIRED", label: "Required", help: "People signing before the event must pick an arrival time." },
];

/** RSVP setting for an event. Arrival times need both a start and an end. */
export default function RsvpModeField({
  value,
  onChange,
  hasStartAndEnd,
}: {
  value: Mode;
  onChange: (m: Mode) => void;
  hasStartAndEnd: boolean;
}) {
  return (
    <fieldset>
      <legend className="block text-sm font-medium text-gray-700 mb-1">RSVP</legend>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {OPTIONS.map((o) => (
          <label
            key={o.value}
            className={`p-3 rounded-lg border cursor-pointer text-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand ${
              value === o.value ? "border-brand bg-brand-light" : "border-gray-300 bg-white hover:border-gray-400"
            }`}
          >
            <input
              type="radio"
              name="rsvpMode"
              value={o.value}
              checked={value === o.value}
              onChange={() => onChange(o.value)}
              className="sr-only"
            />
            <span className="font-medium text-gray-900">{o.label}</span>
            <span className="block text-xs text-gray-600 mt-1">{o.help}</span>
          </label>
        ))}
      </div>
      <p className="text-xs text-gray-500 mt-2">
        Signing the waiver before the event counts as an RSVP. Arrival choices run every 30 minutes from the start
        time to the end time and disappear once the event starts.
        {value !== "OFF" && !hasStartAndEnd && (
          <strong className="block text-amber-700 mt-1">Set a start and end time to offer arrival times.</strong>
        )}
      </p>
    </fieldset>
  );
}
