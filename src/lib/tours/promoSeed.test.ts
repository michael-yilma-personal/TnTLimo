import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SITE_PROMO } from "@/lib/sitePromo";
import { TOUR_PRODUCT_CODES } from "./config";

/**
 * The banner reads SITE_PROMO; checkout reads the `promo_codes` table, which
 * is seeded by a migration. This test fails if someone changes one and not the
 * other, so the website can never advertise a discount checkout won't give.
 */
describe("site promo and the promo_codes seed stay in step", () => {
  const drizzleDir = join(process.cwd(), "drizzle");
  const sql = readdirSync(drizzleDir)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => readFileSync(join(drizzleDir, f), "utf8"))
    .join("\n");

  const seed = /INSERT INTO "promo_codes"[^;]*VALUES \('([A-Z0-9]+)', (\d+), ARRAY\[([^\]]*)\]::text\[\], (true|false)\)/.exec(
    sql
  );

  it("the migration seeds a promo", () => {
    expect(seed).not.toBeNull();
  });

  it("with the same code, percentage and products as the banner", () => {
    const [, code, percent, products, active] = seed!;
    expect(code).toBe(SITE_PROMO.code);
    expect(Number(percent)).toBe(SITE_PROMO.percentOff);
    expect(products.split(",").map((p) => p.trim().replace(/'/g, ""))).toEqual([
      ...SITE_PROMO.productCodes,
    ]);
    expect(active).toBe("true");
  });

  it("and only names real products", () => {
    for (const code of SITE_PROMO.productCodes) {
      expect(TOUR_PRODUCT_CODES).toContain(code);
    }
  });
});
