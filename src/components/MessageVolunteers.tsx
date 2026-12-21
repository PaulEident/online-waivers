"use client";

import { useState } from "react";
import { messageEventVolunteers } from "@/lib/organizer-actions";

/** "Message volunteers" button + inline composer for an event. */
export default function MessageVolunteers({ eventId, shifts }: { eventId: string; shifts: { id: string; title: string }[] }) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [shiftId, setShiftId] = useState("");
  const [includeWaitlist, setIncludeWaitlist] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setSending(true);
    setResult(null);
    const r = await messageEventVolunteers(eventId, { subject, body, shiftId: shiftId || undefined, includeWaitlist });
    setSending(false);
    if ("error" in r && r.error) {
      setResult({ ok: false, text: r.error });
      return;
    }
    const sent = "sent" in r ? r.sent : 0;
    const failed = "failed" in r ? r.failed : 0;
    setResult({ ok: true, text: `Sent to ${sent} volunteer${sent === 1 ? "" : "s"}${failed ? ` (${failed} failed)` : ""}.` });
    setSubject("");
    setBody("");
  }

  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="px-3 py-1.5 bg-brand text-white rounded-lg hover:bg-brand-hover">
        Message volunteers
      </button>
    );
  }

  return (
    <form onSubmit={send} className="w-full border border-gray-200 rounded-lg p-4 space-y-3 bg-gray-50">
      <div className="flex flex-wrap gap-3 items-center">
        <label className="text-sm text-gray-700">
          To{" "}
          <select value={shiftId} onChange={(e) => setShiftId(e.target.value)} className="ml-1 rounded border border-gray-300 px-2 py-1 text-sm">
            <option value="">All shifts</option>
            {shifts.map((s) => (
              <option key={s.id} value={s.id}>{s.title}</option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" checked={includeWaitlist} onChange={(e) => setIncludeWaitlist(e.target.checked)} />
          Include waitlist
        </label>
      </div>
      <input
        aria-label="Subject"
        placeholder="Subject"
        value={subject}
        onChange={(e) => setSubject(e.target.value)}
        maxLength={150}
        required
        className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
      />
      <textarea
        aria-label="Message"
        placeholder="Message (plain text). Each volunteer gets their own email, and replies come to you."
        value={body}
        onChange={(e) => setBody(e.target.value)}
        maxLength={5000}
        rows={5}
        required
        className="w-full rounded border border-gray-300 px-3 py-2 text-sm"
      />
      {result && (
        <p role="status" className={`text-sm ${result.ok ? "text-green-700" : "text-red-700"}`}>{result.text}</p>
      )}
      <div className="flex gap-2">
        <button type="submit" disabled={sending} className="bg-brand text-white px-4 py-2 rounded-lg text-sm disabled:opacity-50">
          {sending ? "Sending…" : "Send"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="px-3 py-2 text-sm text-gray-600">Close</button>
      </div>
    </form>
  );
}
