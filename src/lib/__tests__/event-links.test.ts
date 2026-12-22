import { describe, it, expect } from "vitest";
import { eventVolunteerPath, eventWaiverPath, safeReturnPath, withQueryParam } from "../event-links";

describe("event links", () => {
  it("builds the waiver and volunteer paths", () => {
    expect(eventWaiverPath("my-club", "snowshoe-2027")).toBe("/events/my-club/snowshoe-2027");
    expect(eventVolunteerPath("my-club", "snowshoe-2027")).toBe("/events/my-club/snowshoe-2027/volunteer");
  });
  it("round-trips a return path through the waiver link", () => {
    const next = eventVolunteerPath("my-club", "snowshoe-2027");
    const url = new URL(eventWaiverPath("my-club", "snowshoe-2027", next), "https://example.com");
    expect(safeReturnPath(url.searchParams.get("next"))).toBe(next);
  });
  it("appends query params", () => {
    expect(withQueryParam("/volunteer/a", "signed", "1")).toBe("/volunteer/a?signed=1");
    expect(withQueryParam("/volunteer/a?tab=shifts", "signed", "1")).toBe("/volunteer/a?tab=shifts&signed=1");
  });
});

describe("safeReturnPath", () => {
  it("accepts our volunteer and event pages", () => {
    for (const p of ["/volunteer/my-club", "/volunteer/my-club?tab=shifts", "/events/my-club/snowshoe-2027/volunteer"]) {
      expect(safeReturnPath(p)).toBe(p);
    }
  });
  it("rejects other sites, schemes, traversal and non-strings", () => {
    for (const p of [
      "https://evil.example", "//evil.example", "/\\evil.example", "/events/../admin", "/events/x\n//evil.example",
      "javascript:alert(1)", "/admin", "/volunteer/a#x", "", null, undefined, ["/volunteer/a"],
      `/volunteer/${"a".repeat(600)}`,
    ]) {
      expect(safeReturnPath(p)).toBeNull();
    }
  });
});
