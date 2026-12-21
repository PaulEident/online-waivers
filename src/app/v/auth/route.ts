import { NextRequest, NextResponse } from "next/server";
import { VOLUNTEER_COOKIE, createVolunteerToken, verifyVolunteerToken } from "@/lib/volunteer-session";
import { safeReturnPath, withQueryParam } from "@/lib/event-links";

// Signed links in volunteer emails land here: verify the token, set the
// volunteer cookie, and continue to the (same-site) `next` path.
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("t");
  const next = safeReturnPath(req.nextUrl.searchParams.get("next")) ?? "/";

  const email = verifyVolunteerToken(token);
  const res = NextResponse.redirect(new URL(email ? next : withQueryParam(next, "link", "expired"), req.url));
  if (email) {
    res.cookies.set(VOLUNTEER_COOKIE, createVolunteerToken(email), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 86400,
    });
  }
  return res;
}
