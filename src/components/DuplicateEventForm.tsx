"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { duplicateEvent } from "@/lib/organizer-actions";

export default function DuplicateEventForm({
  eventId,
  orgId,
  defaultName,
  defaultSlug,
  defaultDate,
}: {
  eventId: string;
  orgId: string;
  defaultName: string;
  defaultSlug: string;
  defaultDate: string;
}) {
  const [name, setName] = useState(defaultName);
  const [slug, setSlug] = useState(defaultSlug);
  const [date, setDate] = useState(defaultDate);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    const r = await duplicateEvent(eventId, { name, slug, date: date || undefined });
    setSaving(false);
    if ("error" in r && r.error) {
      setError(r.error);
      return;
    }
    if ("eventId" in r && r.eventId) router.push(`/admin/org/${orgId}/events/${r.eventId}?tab=edit`);
  }

  return (
    <form onSubmit={submit} className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
      <div>
        <label htmlFor="dup-name" className="block text-xs font-medium text-gray-600 mb-1">New name</label>
        <input id="dup-name" value={name} onChange={(e) => setName(e.target.value)} required className="w-full rounded border border-gray-300 px-3 py-2 text-sm" />
      </div>
      <div>
        <label htmlFor="dup-slug" className="block text-xs font-medium text-gray-600 mb-1">URL slug</label>
        <input id="dup-slug" value={slug} onChange={(e) => setSlug(e.target.value)} required className="w-full rounded border border-gray-300 px-3 py-2 text-sm" />
      </div>
      <div>
        <label htmlFor="dup-date" className="block text-xs font-medium text-gray-600 mb-1">New start</label>
        <input id="dup-date" type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} className="w-full rounded border border-gray-300 px-3 py-2 text-sm" />
      </div>
      {error && <p role="alert" className="sm:col-span-3 text-sm text-red-700">{error}</p>}
      <div className="sm:col-span-3">
        <button type="submit" disabled={saving} className="px-4 py-2 bg-brand text-white rounded-lg text-sm font-medium disabled:opacity-50">
          {saving ? "Duplicating…" : "Duplicate Event"}
        </button>
      </div>
    </form>
  );
}
