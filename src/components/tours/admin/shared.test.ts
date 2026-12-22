import { describe, expect, it } from "vitest";
import {
  centsToDollarInput,
  parseDollarsToCents,
  slotStatusText,
  sourceLabel,
  telHref,
  type AdminSlot,
} from "./shared";

describe("operator screen helpers", () => {
  it("parses dollars typed by the operator into cents", () => {
    expect(parseDollarsToCents("590")).toBe(59000);
    expect(parseDollarsToCents("$1,180.50")).toBe(118050);
    expect(parseDollarsToCents(" 96.5 ")).toBe(9650);
    expect(parseDollarsToCents("0")).toBe(0);
    expect(parseDollarsToCents("")).toBeNull();
    expect(parseDollarsToCents("abc")).toBeNull();
    expect(parseDollarsToCents("12.345")).toBeNull();
    expect(parseDollarsToCents("-5")).toBeNull();
  });

  it("formats cents back for the amount field", () => {
    expect(centsToDollarInput(59000)).toBe("590");
    expect(centsToDollarInput(25290)).toBe("252.90");
    expect(centsToDollarInput(0)).toBe("0");
  });

  it("builds a tel: link from a free-form number", () => {
    expect(telHref("(714) 555-0100")).toBe("tel:7145550100");
    expect(telHref("+1 714-555-0100")).toBe("tel:+17145550100");
  });

  it("labels booking sources", () => {
    expect(sourceLabel("site")).toBe("Website");
    expect(sourceLabel("phone")).toBe("Phone");
    expect(sourceLabel("peek-import")).toBe("Peek");
    expect(sourceLabel(null)).toBe("Website");
  });

  it("explains a slot's state", () => {
    const slot: AdminSlot = {
      time: "08:00",
      endTime: "18:00",
      capacity: 24,
      seatsTaken: 21,
      seatsLeft: 3,
      available: true,
      reason: null,
    };
    expect(slotStatusText(slot)).toBe("3 of 24 seats left");
    expect(slotStatusText({ ...slot, reason: "closed" })).toBe("Closed");
    expect(slotStatusText({ ...slot, reason: "sold-out" })).toBe("Full");
    expect(slotStatusText({ ...slot, reason: "vehicle-in-use" })).toContain("Vehicle");
  });
});
