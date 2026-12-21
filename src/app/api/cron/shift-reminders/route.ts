import { runShiftReminders } from "@/lib/shift-reminders";

export const dynamic = "force-dynamic";

/**
 * Day-before shift reminders. Call hourly with `Authorization: Bearer $CRON_SECRET`.
 * Refuses every request when CRON_SECRET isn't configured.
 */
async function handle(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16 || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const result = await runShiftReminders();
  return Response.json(result);
}

export const GET = handle;
export const POST = handle;
