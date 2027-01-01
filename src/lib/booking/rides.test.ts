import { describe, expect, it } from "vitest";
import { pickupAtFromPayload, ridesOn } from "./rides";
import type { Booking } from "./schema";

const booking = (serviceCode: string, payload: Record<string, unknown>) =>
  ({ serviceCode, payload }) as unknown as Booking;

describe("ridesOn", () => {
  const trip = {
    airportDirection: "from-airport",
    flightTime: "2027-02-04T18:05",
    returnFlightTime: "2027-02-11T17:00",
  };

  it("lists each leg of a round trip on its own day", () => {
    const b = booking("airport-transfer", { ...trip, roundTrip: true });
    expect(ridesOn(b, "2027-02-04")).toMatchObject([{ time: "18:05", kind: "arrival", isReturn: false }]);
    expect(ridesOn(b, "2027-02-11")).toMatchObject([{ time: "17:00", kind: "departure", isReturn: true }]);
    expect(ridesOn(b, "2027-02-05")).toEqual([]);
  });

  it("ignores a leftover return date on a one-way trip, and uses the pickup time for other rides", () => {
    expect(ridesOn(booking("airport-transfer", { ...trip, roundTrip: false }), "2027-02-11")).toEqual([]);
    expect(ridesOn(booking("hourly-charter", { pickupDateTime: "2027-02-04T09:30" }), "2027-02-04")).toMatchObject([
      { time: "09:30", kind: "pickup" },
    ]);
  });
});

it("pickupAtFromPayload reads the typed time as Pacific time", () => {
  const at = (service: string, payload: Record<string, unknown>) =>
    pickupAtFromPayload(service, payload, "America/Los_Angeles")?.toISOString();
  expect(at("airport-transfer", { flightTime: "2027-02-04T18:05", pickupDateTime: "" })).toBe("2027-02-05T02:05:00.000Z");
  expect(at("point-to-point", { pickupDateTime: "2027-06-23T09:15" })).toBe("2027-06-23T16:15:00.000Z");
  expect(at("hourly-charter", { pickupDateTime: "" })).toBeUndefined();
});
