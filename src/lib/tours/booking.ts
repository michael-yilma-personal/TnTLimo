import { z } from "zod";
import type { Booking } from "@/lib/booking/schema";
import { getTourProduct, type TourProduct } from "./config";
import { isValidDateString, isValidTimeString } from "./time";

/**
 * Shapes shared by the customer booking API, the operator's manual-booking
 * API and everything that later reads a tour booking back.
 */

/** Snapshot stored in `bookings.payload` for a tour booking. */
export interface TourPayload {
  kind: "tour";
  productCode: string;
  date: string;
  time: string;
  tickets: Record<string, number> | null;
  guests: number;
  pickupAddress: string;
  pickupPlaceId: string | null;
  /** True when the picked address is outside the usual pickup area. */
  pickupOutsideArea: boolean;
  dropoffAddress: string | null;
  notes: string | null;
  promoCode: string | null;
  /** Operator-entered bookings only. */
  enteredByOperator?: boolean;
  paidOutsideSystem?: boolean;
  /** e.g. the Peek booking reference for an imported booking. */
  externalReference?: string | null;
}

export function isTourBooking(
  booking: Pick<Booking, "productCode">
): booking is Pick<Booking, "productCode"> & { productCode: string } {
  return typeof booking.productCode === "string" && booking.productCode.length > 0;
}

/** The product a booking is for, or null for transportation rows. */
export function tourProductOf(booking: Pick<Booking, "productCode">): TourProduct | null {
  return getTourProduct(booking.productCode);
}

export function tourPayloadOf(booking: Pick<Booking, "payload">): Partial<TourPayload> {
  const p = booking.payload;
  return p && typeof p === "object" ? (p as Partial<TourPayload>) : {};
}

const trimmed = (max: number) => z.string().trim().max(max);

const customerSchema = z.object({
  firstName: trimmed(80).min(1, "First name is required"),
  lastName: trimmed(80).min(1, "Last name is required"),
  email: trimmed(200).regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address"),
  phone: trimmed(40).refine((v) => v.replace(/\D/g, "").length >= 7, "Enter a valid phone number"),
});

const selectionFields = {
  productCode: z.string().min(1),
  date: z.string().refine(isValidDateString, "Pick a date"),
  time: z.string().refine(isValidTimeString, "Pick a start time"),
  tickets: z.record(z.string(), z.number().int().min(0).max(99)).optional(),
  guests: z.number().int().min(1).max(99).optional(),
  pickup: z.object({
    address: trimmed(300).min(3, "Tell us where to pick you up"),
    placeId: trimmed(300).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  }),
  dropoffAddress: trimmed(300).optional(),
  notes: trimmed(2000).optional(),
};

/** Body of POST /api/tours/bookings/create. */
export const createTourBookingSchema = z.object({
  ...selectionFields,
  customer: customerSchema,
  promoCode: trimmed(40).optional(),
  /**
   * Token of an earlier unpaid attempt by the same browser. Its seats are
   * released before the new hold is taken, so a customer who backs out of
   * Stripe and tries again doesn't block themselves out of the last seats.
   */
  releaseHoldToken: trimmed(300).optional(),
});
export type CreateTourBookingInput = z.infer<typeof createTourBookingSchema>;

/** Body of POST /api/admin/tours/bookings (operator-entered booking). */
export const manualTourBookingSchema = z.object({
  ...selectionFields,
  customer: customerSchema.extend({
    // A phone booking may not have an email; the operator can leave it blank.
    email: trimmed(200)
      .regex(/^[^\s@]+@[^\s@]+\.[^\s@]+$/, "Enter a valid email address")
      .or(z.literal("")),
  }),
  source: z.enum(["phone", "peek-import"]),
  /** Amount already collected outside our system, in cents. */
  amountPaidCents: z.number().int().min(0).max(10_000_000).optional(),
  externalReference: trimmed(120).optional(),
  overrideCapacity: z.boolean().optional(),
  sendConfirmationEmail: z.boolean().optional(),
});
export type ManualTourBookingInput = z.infer<typeof manualTourBookingSchema>;

/** First zod issue as a plain sentence, for API error responses. */
export function firstIssue(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return "Invalid request";
  return issue.message;
}
