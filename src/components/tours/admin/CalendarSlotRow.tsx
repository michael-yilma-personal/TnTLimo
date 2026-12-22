"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { formatTime12 } from "@/lib/tours/time";
import { adminButton, adminButtonPrimary, adminInput, postJson } from "./shared";

export interface OverrideState {
  closed: boolean;
  capacity: number | null;
}

export interface CalendarSlot {
  productCode: string;
  date: string;
  time: string;
  /** Show the start time (products with several start times a day). */
  showTime: boolean;
  seatsTaken: number;
  capacity: number;
  /** The product's normal capacity, shown as the placeholder. */
  defaultCapacity: number;
  reason: string | null;
  /** Override row for this start time, if any. */
  slotOverride: OverrideState | null;
  /** Whole-day override row for this date, if any. */
  dayOverride: OverrideState | null;
}

async function saveOverride(body: {
  productCode: string;
  date: string;
  time: string | null;
  closed: boolean;
  capacity: number | null;
}) {
  return postJson("/api/admin/tours/overrides", body);
}

/** One start time on one date: how full it is, close/reopen, change capacity. */
export default function CalendarSlotRow({ slot }: { slot: CalendarSlot }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [capacityText, setCapacityText] = useState(
    slot.slotOverride?.capacity != null ? String(slot.slotOverride.capacity) : ""
  );

  const slotClosed = slot.slotOverride?.closed === true;
  const dayClosed = slot.dayOverride?.closed === true;
  const closed = slot.reason === "closed";
  // Closed with no override row means a blackout date in config/tours.json.
  const closedByConfig = closed && !slotClosed && !dayClosed;
  const full = slot.reason === "sold-out";
  const vehicle = slot.reason === "vehicle-in-use";
  const seatsLeft = Math.max(0, slot.capacity - slot.seatsTaken);

  async function run(calls: Array<Parameters<typeof saveOverride>[0]>) {
    setBusy(true);
    setError(null);
    for (const body of calls) {
      const res = await saveOverride(body);
      if (!res.ok) {
        if (res.status === 401) {
          router.push("/admin/login");
          return;
        }
        setBusy(false);
        setError(res.data.error ?? "Could not save.");
        return;
      }
    }
    setBusy(false);
    setEditing(false);
    router.refresh();
  }

  function toggleClosed() {
    const base = { productCode: slot.productCode, date: slot.date };
    if (closed) {
      const calls: Array<Parameters<typeof saveOverride>[0]> = [];
      if (slotClosed) {
        calls.push({
          ...base,
          time: slot.time,
          closed: false,
          capacity: slot.slotOverride?.capacity ?? null,
        });
      }
      if (dayClosed) {
        calls.push({
          ...base,
          time: null,
          closed: false,
          capacity: slot.dayOverride?.capacity ?? null,
        });
      }
      void run(calls);
    } else {
      void run([
        { ...base, time: slot.time, closed: true, capacity: slot.slotOverride?.capacity ?? null },
      ]);
    }
  }

  function saveCapacity() {
    const text = capacityText.trim();
    let capacity: number | null = null;
    if (text !== "") {
      if (!/^\d{1,3}$/.test(text)) {
        setError("Capacity must be a whole number (or empty for the default).");
        return;
      }
      capacity = Number(text);
    }
    void run([
      {
        productCode: slot.productCode,
        date: slot.date,
        time: slot.time,
        closed: slotClosed,
        capacity,
      },
    ]);
  }

  const chip = closed
    ? { text: "Closed", cls: "bg-red-100 text-red-800" }
    : full
      ? { text: "Full", cls: "bg-amber-100 text-amber-900" }
      : vehicle
        ? { text: "Vehicle in use", cls: "bg-stone-200 text-stone-700" }
        : { text: `${seatsLeft} left`, cls: "bg-green-100 text-green-800" };

  return (
    <div
      data-testid={`cal-${slot.productCode}-${slot.date}-${slot.time}`}
      className="border-t border-stone-100 px-4 py-3 first:border-t-0"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {slot.showTime && (
            <span className="w-16 text-sm font-medium text-stone-700">{formatTime12(slot.time)}</span>
          )}
          <span className="text-base font-semibold tabular-nums text-stone-900">
            {slot.seatsTaken} / {slot.capacity}
          </span>
          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${chip.cls}`}>
            {chip.text}
          </span>
          {slot.slotOverride?.capacity != null && (
            <span className="text-xs text-stone-500">(normally {slot.defaultCapacity})</span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="toggle-closed"
            aria-pressed={closed}
            onClick={toggleClosed}
            disabled={busy || closedByConfig}
            title={closedByConfig ? "Blackout date set in config/tours.json" : undefined}
            className={adminButton}
          >
            {busy ? "Saving…" : closed ? "Reopen" : "Close"}
          </button>
          <button
            type="button"
            aria-expanded={editing}
            onClick={() => setEditing((v) => !v)}
            disabled={busy}
            className={adminButton}
          >
            Capacity
          </button>
        </div>
      </div>

      {editing && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <div>
            <label
              className="block text-xs font-semibold uppercase tracking-wider text-stone-500 mb-1"
              htmlFor={`cap-${slot.productCode}-${slot.date}-${slot.time}`}
            >
              Seats (empty = normal {slot.defaultCapacity})
            </label>
            <input
              id={`cap-${slot.productCode}-${slot.date}-${slot.time}`}
              data-testid="capacity-input"
              type="number"
              inputMode="numeric"
              min={0}
              max={500}
              value={capacityText}
              onChange={(e) => setCapacityText(e.target.value)}
              placeholder={String(slot.defaultCapacity)}
              className={`${adminInput} w-32`}
            />
          </div>
          <button
            type="button"
            data-testid="capacity-save"
            onClick={saveCapacity}
            disabled={busy}
            className={adminButtonPrimary}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      )}

      {closedByConfig && (
        <p className="mt-1 text-xs text-stone-500">Blackout date set in the tour config file.</p>
      )}
      {error && (
        <p className="mt-2 text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Close or reopen every start time on a date at once (multi-time products). */
export function CalendarDayToggle({
  productCode,
  date,
  dayOverride,
}: {
  productCode: string;
  date: string;
  dayOverride: OverrideState | null;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = dayOverride?.closed === true;

  async function toggle() {
    setBusy(true);
    setError(null);
    const res = await saveOverride({
      productCode,
      date,
      time: null,
      closed: !closed,
      capacity: dayOverride?.capacity ?? null,
    });
    setBusy(false);
    if (!res.ok) {
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      setError(res.data.error ?? "Could not save.");
      return;
    }
    router.refresh();
  }

  return (
    <span className="inline-flex flex-col items-end">
      <button
        type="button"
        data-testid="toggle-day-closed"
        aria-pressed={closed}
        onClick={toggle}
        disabled={busy}
        className={adminButton}
      >
        {busy ? "Saving…" : closed ? "Reopen whole day" : "Close whole day"}
      </button>
      {error && (
        <span className="mt-1 text-xs text-red-700" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
