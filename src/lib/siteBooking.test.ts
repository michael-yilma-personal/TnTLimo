import { describe, expect, it } from "vitest";
import { TOURS_CONFIG, TOUR_PRODUCT_CODES } from "@/lib/tours/config";
import { SITE_PROMO } from "./sitePromo";
import {
  PEEK_BOOKING_URL,
  TOUR_BOOKING_PATH,
  TOUR_CHECKOUT_MODE,
  TOUR_PRODUCTS,
  buildTourBookingHref,
  buildTourBookingLinkProps,
  parseTourCheckoutMode,
  tourBookingHref,
  tourBookingLinkProps,
  tourProductForPath,
  type TourLinkPromo,
} from "./siteBooking";

const promoOn: TourLinkPromo = { enabled: true, code: "DIRECT10", productCodes: ["best-of-la"] };
const promoOff: TourLinkPromo = { ...promoOn, enabled: false };

describe("the switch", () => {
  it("is `site` only when the env var says exactly that; everything else is peek", () => {
    expect(parseTourCheckoutMode("site")).toBe("site");
    expect(parseTourCheckoutMode(" SITE ")).toBe("site");
    expect(parseTourCheckoutMode("peek")).toBe("peek");
    expect(parseTourCheckoutMode(undefined)).toBe("peek");
    expect(parseTourCheckoutMode(null)).toBe("peek");
    expect(parseTourCheckoutMode("")).toBe("peek");
    expect(parseTourCheckoutMode("true")).toBe("peek");
    expect(parseTourCheckoutMode("on")).toBe("peek");
  });

  it("the env-bound helpers follow NEXT_PUBLIC_TOUR_CHECKOUT (unset here → peek)", () => {
    const mode = parseTourCheckoutMode(process.env.NEXT_PUBLIC_TOUR_CHECKOUT);
    expect(TOUR_CHECKOUT_MODE).toBe(mode);
    expect(tourBookingHref("private-tour")).toBe(buildTourBookingHref(mode, "private-tour"));
    expect(tourBookingHref()).toBe(buildTourBookingHref(mode, null));
    expect(tourBookingLinkProps("private-tour")).toEqual(
      buildTourBookingLinkProps(mode, "private-tour")
    );
    // Asking for no promo leaves it off the link in either mode.
    expect(tourBookingHref("best-of-la", { promo: false })).not.toContain("promo=");
  });
});

describe("peek mode: every button goes to Peek", () => {
  it.each([["best-of-la"], ["private-tour"], ["universal-transport"], [null], [undefined]])(
    "product %s → the Peek URL",
    (product) => {
      expect(buildTourBookingHref("peek", product, promoOn)).toBe(PEEK_BOOKING_URL);
      expect(buildTourBookingHref("peek", product, promoOff)).toBe(PEEK_BOOKING_URL);
    }
  );

  it("opens in a new tab", () => {
    expect(buildTourBookingLinkProps("peek", "best-of-la", promoOn)).toEqual({
      href: PEEK_BOOKING_URL,
      target: "_blank",
      rel: "noopener noreferrer",
      external: true,
    });
  });
});

describe("site mode: buttons go to our own checkout", () => {
  it("each product gets its own link", () => {
    expect(buildTourBookingHref("site", "private-tour", promoOn)).toBe(
      "/tours/book?product=private-tour"
    );
    expect(buildTourBookingHref("site", "universal-transport", promoOn)).toBe(
      "/tours/book?product=universal-transport"
    );
  });

  it("Best of LA carries the promo code while the promo is running", () => {
    expect(buildTourBookingHref("site", "best-of-la", promoOn)).toBe(
      "/tours/book?product=best-of-la&promo=DIRECT10"
    );
  });

  it("the promo is only added to the product it applies to", () => {
    expect(buildTourBookingHref("site", "private-tour", promoOn)).not.toContain("promo");
    expect(buildTourBookingHref("site", "universal-transport", promoOn)).not.toContain("promo");
    const both: TourLinkPromo = { ...promoOn, productCodes: ["best-of-la", "private-tour"] };
    expect(buildTourBookingHref("site", "private-tour", both)).toBe(
      "/tours/book?product=private-tour&promo=DIRECT10"
    );
  });

  it("no promo on the link once the promo is switched off, or when asked to leave it out", () => {
    expect(buildTourBookingHref("site", "best-of-la", promoOff)).toBe(
      "/tours/book?product=best-of-la"
    );
    expect(buildTourBookingHref("site", "best-of-la", null)).toBe("/tours/book?product=best-of-la");
  });

  it("a generic Book a Tour button opens the picker", () => {
    expect(buildTourBookingHref("site", null, promoOn)).toBe("/tours/book");
    expect(buildTourBookingHref("site", undefined, promoOn)).toBe("/tours/book");
    expect(buildTourBookingHref("site", "", promoOn)).toBe("/tours/book");
  });

  it("stays in the same tab", () => {
    const props = buildTourBookingLinkProps("site", "best-of-la", promoOn);
    expect(props).toEqual({ href: "/tours/book?product=best-of-la&promo=DIRECT10", external: false });
    expect(props.target).toBeUndefined();
    expect(props.rel).toBeUndefined();
  });

  it("uses the real site promo by default", () => {
    const href = buildTourBookingHref("site", "best-of-la");
    if (SITE_PROMO.enabled && SITE_PROMO.productCodes.includes("best-of-la")) {
      expect(href).toBe(`/tours/book?product=best-of-la&promo=${SITE_PROMO.code}`);
    } else {
      expect(href).toBe("/tours/book?product=best-of-la");
    }
  });
});

describe("which product a page sells", () => {
  it("maps the three product pages", () => {
    expect(tourProductForPath("/los-angeles-hollywood-tour-from-anaheim")).toBe("best-of-la");
    expect(tourProductForPath("/private-los-angeles-tour")).toBe("private-tour");
    expect(tourProductForPath("/universal-studios-transportation-anaheim/")).toBe(
      "universal-transport"
    );
  });

  it("is null everywhere else, so the button opens the picker", () => {
    expect(tourProductForPath("/")).toBeNull();
    expect(tourProductForPath("/transportation")).toBeNull();
    expect(tourProductForPath("/tours/book")).toBeNull();
    expect(tourProductForPath(null)).toBeNull();
  });
});

describe("the literals here match config/tours.json", () => {
  it("same product codes", () => {
    expect(Object.values(TOUR_PRODUCTS).sort()).toEqual([...TOUR_PRODUCT_CODES].sort());
  });

  it("same page for each product", () => {
    for (const product of TOURS_CONFIG.products) {
      expect(tourProductForPath(product.sitePath)).toBe(product.code);
    }
  });

  it("the checkout path is /tours/book", () => {
    expect(TOUR_BOOKING_PATH).toBe("/tours/book");
  });
});
