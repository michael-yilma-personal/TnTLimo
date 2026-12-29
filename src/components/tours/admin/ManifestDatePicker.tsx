"use client";

import { useRouter } from "next/navigation";
import { adminInput } from "./shared";

/** Date input that jumps the manifest (or any page taking `?date=`) to a day. */
export default function ManifestDatePicker({
  date,
  basePath = "/admin/tours",
}: {
  date: string;
  basePath?: string;
}) {
  const router = useRouter();
  return (
    <input
      type="date"
      aria-label="Jump to date"
      value={date}
      onChange={(e) => {
        if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) {
          router.push(`${basePath}?date=${e.target.value}`);
        }
      }}
      className={`${adminInput} sm:w-auto`}
    />
  );
}
