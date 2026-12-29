import { describe, expect, it } from "vitest";
import { routeTourEmail } from "./emailRouting";

describe("tour email routing", () => {
  it("in dev with no test address, nothing is sent", () => {
    expect(routeTourEmail("guest@example.com", "Hi", { NODE_ENV: "development" })).toEqual({
      mode: "log",
    });
    expect(routeTourEmail("guest@example.com", "Hi", { NODE_ENV: "test" })).toEqual({
      mode: "log",
    });
  });

  it("a test address receives everything, in any environment", () => {
    for (const NODE_ENV of ["development", "production"]) {
      expect(
        routeTourEmail("guest@example.com", "Booking confirmed", {
          NODE_ENV,
          TOUR_TEST_EMAIL_TO: " tester@example.com ",
        })
      ).toEqual({
        mode: "send",
        to: "tester@example.com",
        subject: "[TEST → guest@example.com] Booking confirmed",
      });
    }
  });

  it("production with no test address sends to the real recipient", () => {
    expect(routeTourEmail("guest@example.com", "Hi", { NODE_ENV: "production" })).toEqual({
      mode: "send",
      to: "guest@example.com",
      subject: "Hi",
    });
  });

  it("a blank test address counts as not set", () => {
    expect(
      routeTourEmail("guest@example.com", "Hi", { NODE_ENV: "production", TOUR_TEST_EMAIL_TO: " " })
    ).toMatchObject({ mode: "send", to: "guest@example.com" });
  });
});
