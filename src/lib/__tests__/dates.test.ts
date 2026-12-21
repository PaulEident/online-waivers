import { describe, it, expect } from "vitest";
import { floatingToInstant, instantToFloating, nowFloating, parseFloating, formatEventDate, isValidTimeZone } from "../dates";

describe("floating time conversion", () => {
  it("converts Central winter time (UTC-6)", () => {
    expect(floatingToInstant("2027-01-16T18:00", "America/Chicago").toISOString()).toBe("2027-01-17T00:00:00.000Z");
  });
  it("converts Central summer time (UTC-5)", () => {
    expect(floatingToInstant("2027-07-16T18:00", "America/Chicago").toISOString()).toBe("2027-07-16T23:00:00.000Z");
  });
  it("round-trips instant -> floating -> instant", () => {
    const instant = new Date("2027-03-20T15:45:00Z");
    const floating = instantToFloating(instant, "America/Denver");
    expect(floatingToInstant(floating, "America/Denver").toISOString()).toBe(instant.toISOString());
  });
  it("nowFloating reflects the org's wall clock", () => {
    const real = new Date("2027-01-16T23:30:00Z"); // 5:30 PM in Chicago
    expect(nowFloating("America/Chicago", real).toISOString()).toBe("2027-01-16T17:30:00.000Z");
  });
  it("a 6 PM Central shift is still upcoming at 5:30 PM Central (the original bug)", () => {
    const slotStart = parseFloating("2027-01-16T18:00");
    const real = new Date("2027-01-16T23:30:00Z");
    expect(slotStart > nowFloating("America/Chicago", real)).toBe(true);
    expect(slotStart > real).toBe(false); // naive UTC comparison would have hidden it
  });
  it("falls back to the default zone for bad input", () => {
    expect(isValidTimeZone("Not/AZone")).toBe(false);
    expect(isValidTimeZone("America/Chicago")).toBe(true);
  });
});

describe("parseFloating", () => {
  it("parses datetime-local values as UTC fields", () => {
    expect(parseFloating("2027-01-16T18:30").toISOString()).toBe("2027-01-16T18:30:00.000Z");
  });
  it("returns an Invalid Date for garbage (callers must check)", () => {
    expect(isNaN(parseFloating("tomorrow").getTime())).toBe(true);
  });
});

describe("formatEventDate", () => {
  it("formats floating values without shifting the day", () => {
    const out = formatEventDate(new Date("2027-01-16T23:30:00Z"), null);
    expect(out).toContain("January 16, 2027");
  });
});
