import { NextRequest, NextResponse } from "next/server";
import { VOLUNTEER_COOKIE, createVolunteerToken, verifyVolunteerToken } from "@/lib/volunteer-session";

// Signed links in volunteer emails land here: verify the token, set the
// volunteer cookie, and continue to the (same-site) `next` path.
export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("t");
  const nextParam = req.nextUrl.searchParams.get("next") || "/";
  const next = /^\/(volunteer|events)\/[A-Za-z0-9/_-]*(\?[A-Za-z0-9=&_%.-]*)?$/.test(nextParam) ? nextParam : "/";

  const email = verifyVolunteerToken(token);
  const res = NextResponse.redirect(new URL(email ? next : `${next}${next.includes("?") ? "&" : "?"}link=expired`, req.url));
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
