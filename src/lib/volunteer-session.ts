import crypto from "crypto";
import { cookies } from "next/headers";
import { prisma } from "./prisma";
import { auth } from "./auth";

/**
 * Volunteer identity without an account.
 *
 * A volunteer proves they own an email address by entering a 6-digit code we
 * email them (or by clicking a signed link in one of our emails). We then set
 * a signed, httpOnly cookie holding that email. Every volunteer action reads
 * the email from here — never from client input — so nobody can sign up,
 * cancel, clock in/out or log hours as someone else by typing their address.
 */

export const VOLUNTEER_COOKIE = "volntir_volunteer";
const SESSION_DAYS = 60;

function secret(): string {
  const s = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is required for volunteer sessions");
  return s;
}

function sign(payload: string): string {
  return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

/** Signed token proving ownership of `email` until `ttlSeconds` from now. */
export function createVolunteerToken(email: string, ttlSeconds = SESSION_DAYS * 86400): string {
  const payload = Buffer.from(
    JSON.stringify({ e: email.trim().toLowerCase(), x: Math.floor(Date.now() / 1000) + ttlSeconds })
  ).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

/** Returns the email in a valid, unexpired token, else null. */
export function verifyVolunteerToken(token: string | undefined | null): string | null {
  if (!token || token.length > 2048) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const { e, x } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof e !== "string" || typeof x !== "number" || x < Date.now() / 1000) return null;
    return e;
  } catch {
    return null;
  }
}

export async function setVolunteerCookie(email: string) {
  const store = await cookies();
  store.set(VOLUNTEER_COOKIE, createVolunteerToken(email), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
}

export async function clearVolunteerCookie() {
  const store = await cookies();
  store.delete(VOLUNTEER_COOKIE);
}

/**
 * The verified volunteer email for this request, or null.
 * Accepts the volunteer cookie, or a signed-in account whose email is known
 * to be real (Google sign-in, or verified via a volunteer code).
 */
export async function getVerifiedVolunteerEmail(): Promise<string | null> {
  const store = await cookies();
  const fromCookie = verifyVolunteerToken(store.get(VOLUNTEER_COOKIE)?.value);
  if (fromCookie) return fromCookie;

  const session = await auth();
  if (!session?.user?.id) return null;
  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { email: true, emailVerified: true, accounts: { select: { provider: true }, take: 1 } },
  });
  if (!user) return null;
  // Credentials signups never confirm their email, so only trust verified ones.
  if (user.emailVerified || user.accounts.length > 0) return user.email.toLowerCase();
  return null;
}

/** sha256(code + email) keyed with the app secret; codes are never stored raw. */
export function hashVolunteerCode(email: string, code: string): string {
  return crypto.createHmac("sha256", secret()).update(`${email.toLowerCase()}:${code}`).digest("hex");
}

export function generateVolunteerCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

/**
 * Short-lived receipt for the thank-you page after a waiver is signed, so the
 * page can load the real waiver instead of trusting query-string text.
 * Domain-separated from volunteer tokens: a receipt never proves email
 * ownership and can't be used as one.
 */
export function createReceiptToken(waiverId: string, ttlSeconds = 3600): string {
  const payload = Buffer.from(JSON.stringify({ w: waiverId, x: Math.floor(Date.now() / 1000) + ttlSeconds })).toString("base64url");
  return `${payload}.${sign(`receipt:${payload}`)}`;
}

export function verifyReceiptToken(token: string | undefined | null): string | null {
  if (!token || token.length > 512) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(`receipt:${payload}`));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const { w, x } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (typeof w !== "string" || typeof x !== "number" || x < Date.now() / 1000) return null;
    return w;
  } catch {
    return null;
  }
}
