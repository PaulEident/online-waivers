// Applies prisma/schema.prisma to the database during `npm run build`.
//
// Safety rules:
//  - Vercel Preview/Development builds share env vars with Production, so a
//    preview build must NEVER touch the database. Only VERCEL_ENV=production
//    (or a non-Vercel build such as local Docker) syncs the schema.
//  - No --accept-data-loss: a schema change that would drop or truncate data
//    fails the build instead of silently deleting production rows.
import { execSync } from "node:child_process";

const vercelEnv = process.env.VERCEL_ENV;
if (vercelEnv && vercelEnv !== "production") {
  console.log(`[db-sync] VERCEL_ENV=${vercelEnv}: skipping prisma db push (preview builds never modify the database).`);
  process.exit(0);
}
if (process.env.SKIP_DB_SYNC === "1") {
  console.log("[db-sync] SKIP_DB_SYNC=1: skipping prisma db push.");
  process.exit(0);
}

console.log("[db-sync] Running prisma db push (data-loss changes will fail the build).");
execSync("npx prisma db push --skip-generate", { stdio: "inherit" });
