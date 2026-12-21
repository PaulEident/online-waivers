export async function verifyTurnstile(token: string): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY;
  if (!secret) {
    // Fail closed in production; allow local/preview development without keys.
    if (process.env.VERCEL_ENV === "production") {
      console.error("TURNSTILE_SECRET_KEY not set in production — rejecting");
      return false;
    }
    console.warn("TURNSTILE_SECRET_KEY not set, skipping verification");
    return true;
  }
  if (!token || token.length > 4096) return false;

  const res = await fetch(
    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret, response: token }),
    }
  );

  if (!res.ok) return false;
  const data = await res.json().catch(() => ({}));
  return data.success === true;
}
