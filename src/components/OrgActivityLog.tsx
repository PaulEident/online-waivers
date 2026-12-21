"use client";

import { useEffect, useState } from "react";
import { getOrgAuditLog } from "@/lib/actions";

type Entry = Awaited<ReturnType<typeof getOrgAuditLog>>[number];

/** Recent organizer actions (deletions, membership, messages, settings). */
export default function OrgActivityLog({ orgId }: { orgId: string }) {
  const [entries, setEntries] = useState<Entry[] | null>(null);

  useEffect(() => {
    let alive = true;
    getOrgAuditLog(orgId).then((rows) => {
      if (alive) setEntries(rows);
    });
    return () => {
      alive = false;
    };
  }, [orgId]);

  return (
    <div className="bg-white rounded-lg shadow p-6">
      <h2 className="text-lg font-bold text-gray-900 mb-1">Activity Log</h2>
      <p className="text-sm text-gray-500 mb-4">
        Deletions, membership changes, volunteer messages and settings changes. Deleted waivers are archived here and
        can be recovered by Volntir support.
      </p>
      {entries === null ? (
        <p className="text-sm text-gray-400">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="text-sm text-gray-500">No activity yet.</p>
      ) : (
        <ul className="divide-y divide-gray-100 text-sm">
          {entries.map((e) => (
            <li key={e.id} className="py-2 flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1">
              <span className="text-gray-800">{e.summary}</span>
              <span className="text-xs text-gray-500 whitespace-nowrap">
                {e.actorEmail ?? "system"} · {new Date(e.createdAt).toLocaleString()}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
