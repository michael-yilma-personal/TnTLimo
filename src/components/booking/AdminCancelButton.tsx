"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

interface CancelResponse {
  ok?: boolean;
  refunded?: boolean;
  alreadyCancelled?: boolean;
  refundId?: string;
  error?: string;
}

/**
 * Operator-facing cancel button — bypasses the 24h free-cancel window.
 * Two-step UX so the operator can't cancel by accident.
 */
export default function AdminCancelButton({
  bookingId,
  confirmationCode,
  total,
  size = "sm",
}: {
  bookingId: string;
  confirmationCode: string;
  total: string;
  /**
   * "sm" (default) is the compact text link used in the bookings table.
   * "lg" is a full-size button for the phone-first tour manifest.
   */
  size?: "sm" | "lg";
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);

  async function cancel() {
    setStatus("loading");
    setError(null);

    const res = await fetch(`/api/bookings/${encodeURIComponent(bookingId)}/admin-cancel`, {
      method: "POST",
    });
    const data = (await res.json().catch(() => ({}))) as CancelResponse;

    if (!res.ok) {
      if (res.status === 401) {
        router.push("/admin/login");
        return;
      }
      setError(data.error ?? "Cancel failed");
      setStatus("error");
      return;
    }

    setStatus("done");
    router.refresh();
  }

  if (status === "done") {
    return <span className="text-xs text-stone-600 font-semibold">Cancelled · refunded</span>;
  }

  if (size === "lg") {
    const big =
      "inline-flex min-h-11 items-center justify-center rounded-xl border px-4 py-2 text-sm font-semibold transition-colors disabled:opacity-50 cursor-pointer";
    if (!confirming) {
      return (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className={`${big} border-red-300 bg-white text-red-700 hover:border-red-500 hover:bg-red-50`}
        >
          Cancel + refund {total}
        </button>
      );
    }
    return (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-stone-700">
          Refund {total} to the card and cancel {confirmationCode}?
        </p>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={cancel}
            disabled={status === "loading"}
            className={`${big} border-red-600 bg-red-600 text-white hover:bg-red-700`}
          >
            {status === "loading" ? "Cancelling…" : "Yes, cancel + refund"}
          </button>
          <button
            type="button"
            onClick={() => {
              setConfirming(false);
              setStatus("idle");
              setError(null);
            }}
            disabled={status === "loading"}
            className={`${big} border-stone-300 bg-white text-stone-700 hover:border-stone-500`}
          >
            Keep booking
          </button>
        </div>
        {error && (
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  }

  if (!confirming) {
    return (
      <button
        type="button"
        onClick={() => setConfirming(true)}
        className="text-xs font-semibold text-red-700 hover:text-red-900 underline cursor-pointer"
      >
        Cancel + refund
      </button>
    );
  }

  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        onClick={cancel}
        disabled={status === "loading"}
        className="text-xs font-semibold text-red-700 hover:text-red-900 underline disabled:opacity-50 cursor-pointer"
      >
        {status === "loading" ? "Cancelling…" : "Confirm cancel"}
      </button>
      <button
        type="button"
        onClick={() => {
          setConfirming(false);
          setStatus("idle");
          setError(null);
        }}
        disabled={status === "loading"}
        className="text-xs font-semibold text-stone-500 hover:text-stone-700 cursor-pointer"
      >
        Keep
      </button>
      {error && (
        <span className="text-[10px] text-red-700 max-w-[200px] leading-tight">{error}</span>
      )}
    </span>
  );
}
