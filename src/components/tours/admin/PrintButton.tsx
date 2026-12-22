"use client";

import { adminButtonPrimary } from "./shared";

export default function PrintButton({ label = "Print" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={adminButtonPrimary}>
      {label}
    </button>
  );
}
