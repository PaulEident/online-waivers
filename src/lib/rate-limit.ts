import { prisma } from "./prisma";
import { headers } from "next/headers";

/**
 * Fixed-window rate limiter backed by Postgres (no Redis needed).
 * Returns true when the action is allowed, false when the limit is exceeded.
 * Fails open on database errors so a counter problem never blocks a waiver.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const now = new Date();
  const windowStart = new Date(Math.floor(now.getTime() / (windowSeconds * 1000)) * windowSeconds * 1000);
  const fullKey = `${key}:${windowStart.getTime()}`;
  try {
    const row = await prisma.rateLimit.upsert({
      where: { key: fullKey },
      create: { key: fullKey, count: 1, windowStart },
      update: { count: { increment: 1 } },
    });
    // Opportunistic cleanup of old windows (~1% of calls)
    if (Math.random() < 0.01) {
      prisma.rateLimit
        .deleteMany({ where: { windowStart: { lt: new Date(now.getTime() - 24 * 3600 * 1000) } } })
        .catch(() => {});
    }
    return row.count <= limit;
  } catch (err) {
    console.error("[rateLimit] counter error, allowing request:", err);
    return true;
  }
}

/** Best-effort client IP for rate-limit keys. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}
