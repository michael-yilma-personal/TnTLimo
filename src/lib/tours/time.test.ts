import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  dateRange,
  daysBetween,
  formatDateLong,
  formatDateShort,
  formatTime12,
  hourInZone,
  isValidDateString,
  isValidTimeString,
  todayInZone,
  zonedDateTimeToUtc,
} from "./time";

const LA = "America/Los_Angeles";

describe("todayInZone", () => {
  it("uses the Pacific calendar date, not UTC", () => {
    // 06:30 UTC on Jan 15 is still 10:30 PM on Jan 14 in Los Angeles.
    expect(todayInZone(new Date("2027-01-15T06:30:00Z"), LA)).toBe("2027-01-14");
    expect(todayInZone(new Date("2027-01-15T08:00:00Z"), LA)).toBe("2027-01-15");
  });

  it("rolls over exactly at Pacific midnight in winter (UTC-8) and summer (UTC-7)", () => {
    expect(todayInZone(new Date("2027-01-15T07:59:59Z"), LA)).toBe("2027-01-14");
    expect(todayInZone(new Date("2027-01-15T08:00:00Z"), LA)).toBe("2027-01-15");
    expect(todayInZone(new Date("2027-07-15T06:59:59Z"), LA)).toBe("2027-07-14");
    expect(todayInZone(new Date("2027-07-15T07:00:00Z"), LA)).toBe("2027-07-15");
  });
});

describe("zonedDateTimeToUtc", () => {
  it("8:00 AM Pacific is 16:00 UTC in winter and 15:00 UTC in summer", () => {
    expect(zonedDateTimeToUtc("2027-01-15", "08:00", LA).toISOString()).toBe(
      "2027-01-15T16:00:00.000Z"
    );
    expect(zonedDateTimeToUtc("2027-07-15", "08:00", LA).toISOString()).toBe(
      "2027-07-15T15:00:00.000Z"
    );
  });

  it("is right on the days the clocks change", () => {
    // Spring forward: Sunday 14 March 2027, 2 AM → 3 AM.
    expect(zonedDateTimeToUtc("2027-03-14", "08:00", LA).toISOString()).toBe(
      "2027-03-14T15:00:00.000Z"
    );
    expect(zonedDateTimeToUtc("2027-03-13", "08:00", LA).toISOString()).toBe(
      "2027-03-13T16:00:00.000Z"
    );
    // Fall back: Sunday 7 November 2027, 2 AM → 1 AM.
    expect(zonedDateTimeToUtc("2027-11-07", "08:15", LA).toISOString()).toBe(
      "2027-11-07T16:15:00.000Z"
    );
    expect(zonedDateTimeToUtc("2027-11-06", "08:15", LA).toISOString()).toBe(
      "2027-11-06T15:15:00.000Z"
    );
  });

  it("midnight on a clock-change day", () => {
    expect(zonedDateTimeToUtc("2027-03-14", "00:00", LA).toISOString()).toBe(
      "2027-03-14T08:00:00.000Z"
    );
    expect(zonedDateTimeToUtc("2027-11-07", "00:00", LA).toISOString()).toBe(
      "2027-11-07T07:00:00.000Z"
    );
  });
});

describe("date arithmetic", () => {
  it("adds days across month, year and leap-day boundaries", () => {
    expect(addDays("2027-01-31", 1)).toBe("2027-02-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });

  it("adds months, clamping to the end of a shorter month", () => {
    expect(addMonths("2026-12-22", 3)).toBe("2027-03-22");
    expect(addMonths("2026-11-30", 3)).toBe("2027-02-28");
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
  });

  it("counts days and lists ranges", () => {
    expect(daysBetween("2027-01-01", "2027-03-01")).toBe(59);
    expect(daysBetween("2027-03-13", "2027-03-15")).toBe(2); // across spring forward
    expect(dateRange("2027-02-27", "2027-03-01")).toEqual([
      "2027-02-27",
      "2027-02-28",
      "2027-03-01",
    ]);
    expect(dateRange("2027-02-02", "2027-02-01")).toEqual([]);
  });
});

describe("validation and formatting", () => {
  it("accepts only real dates and 24h times", () => {
    expect(isValidDateString("2027-02-28")).toBe(true);
    expect(isValidDateString("2027-02-30")).toBe(false);
    expect(isValidDateString("27-02-01")).toBe(false);
    expect(isValidDateString(null)).toBe(false);
    expect(isValidTimeString("08:15")).toBe(true);
    expect(isValidTimeString("8:15")).toBe(false);
    expect(isValidTimeString("24:00")).toBe(false);
  });

  it("formats times and dates for people", () => {
    expect(formatTime12("08:00")).toBe("8:00 AM");
    expect(formatTime12("08:15")).toBe("8:15 AM");
    expect(formatTime12("12:00")).toBe("12:00 PM");
    expect(formatTime12("00:30")).toBe("12:30 AM");
    expect(formatTime12("19:00")).toBe("7:00 PM");
    expect(formatDateLong("2027-01-15")).toBe("Friday, January 15, 2027");
    expect(formatDateShort("2027-01-15")).toBe("Fri, Jan 15");
  });

  it("reads the Pacific hour", () => {
    expect(hourInZone(new Date("2027-01-15T00:00:00Z"), LA)).toBe(16); // PST
    expect(hourInZone(new Date("2027-07-15T23:00:00Z"), LA)).toBe(16); // PDT
    expect(hourInZone(new Date("2027-07-15T07:00:00Z"), LA)).toBe(0);
  });
});
