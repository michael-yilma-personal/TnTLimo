/**
 * Small helpers shared by the operator tour screens (client side).
 */

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T & { error?: string };
}

/** POST JSON to an admin route. Never throws; network errors come back as status 0. */
export async function postJson<T = Record<string, unknown>>(
  url: string,
  body: unknown
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as T & { error?: string };
    return { ok: res.ok, status: res.status, data };
  } catch {
    return {
      ok: false,
      status: 0,
      data: { error: "Network problem. Check your connection and try again." } as T & {
        error?: string;
      },
    };
  }
}

export interface AdminSlot {
  time: string;
  endTime: string;
  capacity: number;
  seatsTaken: number;
  seatsLeft: number;
  available: boolean;
  reason: string | null;
}

/** Load the operator view of one date's availability for a product. */
export async function fetchAdminSlots(productCode: string, date: string): Promise<AdminSlot[] | null> {
  try {
    const res = await fetch(
      `/api/admin/tours/availability?product=${encodeURIComponent(productCode)}&from=${date}&to=${date}`,
      { cache: "no-store" }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { dates?: Array<{ times: AdminSlot[] }> };
    return data.dates?.[0]?.times ?? null;
  } catch {
    return null;
  }
}

/** Operator-facing explanation of a slot's state. */
export function slotStatusText(slot: AdminSlot): string {
  switch (slot.reason) {
    case "closed":
      return "Closed";
    case "vehicle-in-use":
      return "Vehicle already in use that day";
    case "sold-out":
      return "Full";
    default:
      return `${slot.seatsLeft} of ${slot.capacity} seats left`;
  }
}

export const SOURCE_LABELS: Record<string, string> = {
  site: "Website",
  phone: "Phone",
  "peek-import": "Peek",
};

export function sourceLabel(source: string | null | undefined): string {
  return SOURCE_LABELS[source ?? "site"] ?? String(source);
}

/** "tel:" href from a free-form phone number. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}

/** Dollars typed by the operator ("590", "$590.50") → cents, or null if not a number. */
export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.replace(/[$,\s]/g, "");
  if (cleaned === "") return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export function centsToDollarInput(cents: number): string {
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}

/* Shared class strings so every operator control has the same look and a
   tap target of at least 44px. */
export const adminInput =
  "w-full min-h-11 rounded-xl border border-stone-300 bg-white px-3 py-2 text-base text-stone-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-200 disabled:opacity-60";
export const adminLabel = "block text-xs font-semibold uppercase tracking-wider text-stone-500 mb-1";
export const adminButton =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-stone-300 bg-white px-4 py-2 text-sm font-semibold text-stone-800 transition-colors hover:border-stone-500 disabled:opacity-50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500";
export const adminButtonPrimary =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-stone-900 bg-stone-900 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-stone-700 disabled:opacity-50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500";
export const adminButtonDanger =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-red-300 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition-colors hover:border-red-500 hover:bg-red-50 disabled:opacity-50 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-red-400";
