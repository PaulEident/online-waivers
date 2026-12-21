// One-time backfill: lowercase Waiver.email so exact-match lookups work for
// waivers signed before emails were normalized. Safe to re-run.
//
//   node scripts/backfill-lowercase-emails.mjs           # dry run
//   node scripts/backfill-lowercase-emails.mjs --apply   # write changes
//
// Rows whose lowercase form would collide with another waiver for the same
// event are skipped and listed (the app's lookups are case-insensitive, so
// they keep working either way).
import { PrismaClient } from "@prisma/client";

const apply = process.argv.includes("--apply");
const prisma = new PrismaClient();

const rows = await prisma.$queryRaw`
  SELECT id, email, "eventId" FROM "Waiver" WHERE email <> LOWER(email)`;
let updated = 0;
const skipped = [];
for (const r of rows) {
  const lower = r.email.toLowerCase();
  const clash = await prisma.waiver.findFirst({ where: { eventId: r.eventId, email: lower, NOT: { id: r.id } } });
  if (clash) { skipped.push(r.id); continue; }
  if (apply) await prisma.waiver.update({ where: { id: r.id }, data: { email: lower } });
  updated++;
}
console.log(`${rows.length} mixed-case waiver emails; ${apply ? "updated" : "would update"} ${updated}; skipped ${skipped.length} (duplicate after lowercasing)${skipped.length ? ": " + skipped.join(", ") : ""}`);
await prisma.$disconnect();
