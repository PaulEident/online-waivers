/** Branded 404 for unknown /e/<code> short links (route handlers can't render not-found.tsx). */
export function shortLinkNotFound(code: string): Response {
  const safe = code.replace(/[^A-Za-z0-9]/g, "").slice(0, 20);
  const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link not found · Volntir</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;background:#f9fafb;color:#111827;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:16px}
.c{background:#fff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.1);padding:40px;max-width:420px;text-align:center}
h1{font-size:22px;margin:0 0 8px}p{color:#4b5563;font-size:15px;line-height:1.5}a{color:#ea580c}</style></head>
<body><div class="c"><h1>We couldn't find that event</h1><p>The code <strong>${safe || "(empty)"}</strong> doesn't match any event. Check the link or QR code you were given, or ask the organizer for a new one.</p><p><a href="/">Go to Volntir</a></p></div></body></html>`;
  return new Response(html, { status: 404, headers: { "content-type": "text/html; charset=utf-8" } });
}
