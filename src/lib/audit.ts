import { prisma } from "./prisma";
import { Prisma } from "@prisma/client";

/** Record an organizer action. Never throws: auditing must not block the action. */
export async function recordAudit(entry: {
  orgId: string;
  actor?: { id?: string | null; email?: string | null } | null;
  action: string;
  targetType: string;
  targetId?: string | null;
  summary: string;
  details?: unknown;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        orgId: entry.orgId,
        actorId: entry.actor?.id ?? null,
        actorEmail: entry.actor?.email ?? null,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId ?? null,
        summary: entry.summary.slice(0, 500),
        details: entry.details === undefined ? undefined : (JSON.parse(JSON.stringify(entry.details)) as Prisma.InputJsonValue),
      },
    });
  } catch (e) {
    console.error("[audit] failed to record", entry.action, e);
  }
}
