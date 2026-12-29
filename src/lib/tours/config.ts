import { z } from "zod";
import rawConfig from "@/../config/tours.json";

/**
 * Tour product catalogue.
 *
 * Every product fact (prices, departure times, capacity, pickup wording, the
 * shared-vehicle rule) lives in `config/tours.json`. This module validates the
 * file once at load and exposes typed accessors. Nothing in the components or
 * the API hard-codes a product fact, so the owner can change a price or add a
 * second vehicle by editing the JSON.
 *
 * Safe to import from client components: it is plain data, no secrets.
 */

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:MM (24h)");
const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");

const ticketSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  note: z.string().optional(),
  priceCents: z.number().int().min(0),
});

const tierSchema = z.object({
  id: z.string().min(1),
  minGuests: z.number().int().min(1),
  maxGuests: z.number().int().min(1),
  priceCents: z.number().int().min(0),
});

const pricingSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("per-ticket"),
    /** Ticket id that every booking needs at least one of (e.g. an adult). */
    requiredTicket: z.string().optional(),
    tickets: z.array(ticketSchema).min(1),
  }),
  z.object({
    mode: z.literal("per-group"),
    tiers: z.array(tierSchema).min(1),
  }),
]);

const slotSchema = z.object({ start: time, end: time });

const productSchema = z.object({
  code: z.string().min(1),
  name: z.string().min(1),
  sitePath: z.string().startsWith("/"),
  summary: z.string(),
  priceFromText: z.string(),
  pricing: pricingSchema,
  /** Start/end of each departure, tenant-local. `end` drives the vehicle rule. */
  times: z.array(slotSchema).min(1),
  /** Seats per departure. */
  capacity: z.number().int().min(1),
  /** One booking takes the whole departure (private tour). */
  exclusive: z.boolean(),
  /** Shared resource (vehicle) id, or null when the product has its own. */
  resource: z.string().nullable(),
  maxGuestsPerBooking: z.number().int().min(1),
  askDropoff: z.boolean(),
  pickupLabel: z.string(),
  pickupWindowText: z.string(),
  returnInfoText: z.string().optional(),
  whatToKnow: z.array(z.string()).default([]),
  blackoutDates: z.array(dateString).default([]),
});

const configSchema = z
  .object({
    /** How long an unpaid booking holds its seats. Stripe's minimum is 30. */
    holdMinutes: z.number().int().min(30),
    /** How far ahead the calendar opens. */
    bookingWindowMonths: z.number().int().min(1).max(12),
    reviewUrl: z.string().url(),
    /** Where groups too large to book online are sent. */
    customQuotePath: z.string(),
    pickupArea: z.object({
      label: z.string(),
      center: z.object({ lat: z.number(), lng: z.number() }),
      radiusMiles: z.number().positive(),
    }),
    /** Dates closed for every product. */
    blackoutDates: z.array(dateString).default([]),
    resources: z.array(
      z.object({
        id: z.string().min(1),
        /** How many of this vehicle exist. */
        units: z.number().int().min(1),
        seats: z.number().int().min(1),
      })
    ),
    products: z.array(productSchema).min(1),
  })
  .superRefine((config, ctx) => {
    const resourceIds = new Set(config.resources.map((r) => r.id));
    const codes = new Set<string>();
    for (const product of config.products) {
      if (codes.has(product.code)) {
        ctx.addIssue({ code: "custom", message: `Duplicate product code ${product.code}` });
      }
      codes.add(product.code);
      if (product.resource && !resourceIds.has(product.resource)) {
        ctx.addIssue({
          code: "custom",
          message: `${product.code} uses unknown resource ${product.resource}`,
        });
      }
      for (const slot of product.times) {
        if (slot.end <= slot.start) {
          ctx.addIssue({ code: "custom", message: `${product.code}: slot end must be after start` });
        }
      }
      if (product.pricing.mode === "per-ticket" && product.pricing.requiredTicket) {
        const required = product.pricing.requiredTicket;
        if (!product.pricing.tickets.some((t) => t.id === required)) {
          ctx.addIssue({ code: "custom", message: `${product.code}: unknown requiredTicket` });
        }
      }
    }
  });

export type ToursConfig = z.infer<typeof configSchema>;
export type TourProduct = ToursConfig["products"][number];
export type TourTicket = z.infer<typeof ticketSchema>;
export type TourTier = z.infer<typeof tierSchema>;
export type TourSlot = z.infer<typeof slotSchema>;
export type TourResource = ToursConfig["resources"][number];

/** Exposed for tests, which validate alternative configs (e.g. two vehicles). */
export function parseToursConfig(input: unknown): ToursConfig {
  return configSchema.parse(input);
}

export const TOURS_CONFIG: ToursConfig = parseToursConfig(rawConfig);

export const TOUR_PRODUCT_CODES: readonly string[] = TOURS_CONFIG.products.map((p) => p.code);

export function getTourProduct(
  code: string | null | undefined,
  config: ToursConfig = TOURS_CONFIG
): TourProduct | null {
  if (!code) return null;
  return config.products.find((p) => p.code === code) ?? null;
}

export function isTourProductCode(code: unknown): code is string {
  return typeof code === "string" && TOUR_PRODUCT_CODES.includes(code);
}

export function getTourResource(
  id: string | null,
  config: ToursConfig = TOURS_CONFIG
): TourResource | null {
  if (!id) return null;
  return config.resources.find((r) => r.id === id) ?? null;
}

export function getSlot(product: TourProduct, startTime: string): TourSlot | null {
  return product.times.find((s) => s.start === startTime) ?? null;
}
