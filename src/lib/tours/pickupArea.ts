import { haversineMiles, type LatLng } from "@/lib/geo/service-area";
import { TOURS_CONFIG } from "./config";

/**
 * Soft check of a pickup point against the usual tour pickup area
 * (Anaheim / Buena Park / Fullerton). Outside the area is a warning for the
 * customer and a flag for the operator, never a block: plenty of guests stay
 * just outside it and the owner decides case by case.
 */
export function isInsidePickupArea(point: LatLng): boolean {
  const { center, radiusMiles } = TOURS_CONFIG.pickupArea;
  return haversineMiles(point, center) <= radiusMiles;
}

export const PICKUP_AREA_LABEL = TOURS_CONFIG.pickupArea.label;
