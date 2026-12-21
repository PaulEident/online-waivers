import { describe, it, expect, beforeAll, vi } from "vitest";

// Token helpers don't touch auth or the database; keep next-auth/Prisma out of the unit test.
vi.mock("../auth", () => ({ auth: async () => null }));
vi.mock("../prisma", () => ({ prisma: {} }));
import { toCsv } from "../csv";
import { escapeHtml } from "../sanitize";
import { buildIcsEvent } from "../ics";

beforeAll(() => {
  process.env.AUTH_SECRET = "test-secret-for-unit-tests-only";
});

describe("toCsv", () => {
  it("quotes commas, quotes and newlines", () => {
    expect(toCsv(["a", "b"], [["x,y", 'say "hi"'], ["line\nbreak", 3]])).toBe('a,b\r\n"x,y","say ""hi"""\r\n"line\nbreak",3\r\n');
  });
  it("neutralizes spreadsheet formulas", () => {
    expect(toCsv(["n"], [["=HYPERLINK(\"x\")"], ["+1"], ["-2"], ["@cmd"]])).toBe("n\r\n\"'=HYPERLINK(\"\"x\"\")\"\r\n'+1\r\n'-2\r\n'@cmd\r\n");
  });
});

describe("escapeHtml", () => {
  it("escapes markup", () => {
    expect(escapeHtml(`<img src=x onerror="a">&'`)).not.toMatch(/[<>"]/);
  });
});

describe("volunteer and receipt tokens", () => {
  it("volunteer token round-trips and rejects tampering/expiry", async () => {
    const { createVolunteerToken, verifyVolunteerToken } = await import("../volunteer-session");
    const t = createVolunteerToken("Jane@Example.com", 60);
    expect(verifyVolunteerToken(t)).toBe("jane@example.com");
    const [payload, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ e: "mallory@example.com", x: 9999999999 })).toString("base64url");
    expect(verifyVolunteerToken(`${forged}.${sig}`)).toBeNull();
    expect(verifyVolunteerToken(`${payload}.x${sig.slice(1)}`)).toBeNull();
    expect(verifyVolunteerToken(createVolunteerToken("a@b.co", -1))).toBeNull();
  });
  it("receipt tokens can't be used as volunteer tokens (and vice versa)", async () => {
    const { createReceiptToken, verifyReceiptToken, createVolunteerToken, verifyVolunteerToken } = await import("../volunteer-session");
    const receipt = createReceiptToken("waiver123");
    expect(verifyReceiptToken(receipt)).toBe("waiver123");
    expect(verifyVolunteerToken(receipt)).toBeNull();
    expect(verifyReceiptToken(createVolunteerToken("a@b.co"))).toBeNull();
  });
});

describe("buildIcsEvent", () => {
  it("writes local times with the org's TZID and escapes text", () => {
    const ics = buildIcsEvent({
      uid: "u1",
      title: "Parking, north lot; bring vest",
      start: new Date("2027-01-16T18:00:00Z"),
      end: new Date("2027-01-16T19:00:00Z"),
      timezone: "America/Chicago",
    });
    expect(ics).toContain("DTSTART;TZID=America/Chicago:20270116T180000");
    expect(ics).toContain("SUMMARY:Parking\\, north lot\\; bring vest");
    expect(ics.split("\r\n").every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
  });
});
