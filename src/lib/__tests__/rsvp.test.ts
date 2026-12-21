import { describe, it, expect } from "vitest";
import { arrivalSlots, slotKey, rsvpState, resolveArrivalChoice } from "../rsvp";

const start = new Date("2027-01-16T18:00:00Z");
const end = new Date("2027-01-16T21:00:00Z");
const ev = (rsvpMode: "OFF" | "OPTIONAL" | "REQUIRED") => ({ rsvpMode, date: start, endDate: end });
const before = new Date("2027-01-16T17:59:00Z");
const atStart = new Date("2027-01-16T18:00:00Z");

describe("arrivalSlots", () => {
  it("every 30 minutes from start, excluding the end", () => {
    expect(arrivalSlots(start, end).map(slotKey)).toEqual([
      "2027-01-16T18:00", "2027-01-16T18:30", "2027-01-16T19:00", "2027-01-16T19:30", "2027-01-16T20:00", "2027-01-16T20:30",
    ]);
  });
  it("needs an end after the start", () => {
    expect(arrivalSlots(start, null)).toEqual([]);
    expect(arrivalSlots(start, start)).toEqual([]);
  });
  it("caps very long events at 48 slots", () => {
    expect(arrivalSlots(start, new Date("2027-01-20T00:00:00Z"))).toHaveLength(48);
  });
});

describe("resolveArrivalChoice", () => {
  it("required: must choose before start", () => {
    const st = rsvpState(ev("REQUIRED"), "UTC", before);
    expect(resolveArrivalChoice(st, null)).toEqual({ error: "Please choose your arrival time" });
    expect(resolveArrivalChoice(st, "2027-01-16T18:30")).toEqual({ arrivalTime: new Date("2027-01-16T18:30:00Z") });
  });
  it("rejects times that aren't offered", () => {
    const st = rsvpState(ev("REQUIRED"), "UTC", before);
    expect(resolveArrivalChoice(st, "2027-01-16T21:00")).toHaveProperty("error");
    expect(resolveArrivalChoice(st, "2027-01-16T18:15")).toHaveProperty("error");
  });
  it("optional: no choice is fine", () => {
    expect(resolveArrivalChoice(rsvpState(ev("OPTIONAL"), "UTC", before), "")).toEqual({ arrivalTime: null });
  });
  it("turns off once the event starts and ignores stale choices", () => {
    const st = rsvpState(ev("REQUIRED"), "UTC", atStart);
    expect(st.open).toBe(false);
    expect(resolveArrivalChoice(st, "2027-01-16T18:30")).toEqual({ arrivalTime: null });
  });
  it("OFF ignores input", () => {
    expect(resolveArrivalChoice(rsvpState(ev("OFF"), "UTC", before), "2027-01-16T18:30")).toEqual({ arrivalTime: null });
  });
  it("uses the org's zone to decide whether the event started", () => {
    // 11:30 AM Chicago = 17:30 UTC; a floating 18:00 event hasn't started there.
    expect(rsvpState(ev("OPTIONAL"), "America/Chicago", new Date("2027-01-16T17:30:00Z")).open).toBe(true);
    // 6:30 PM Chicago: started.
    expect(rsvpState(ev("OPTIONAL"), "America/Chicago", new Date("2027-01-17T00:30:00Z")).open).toBe(false);
  });
});
