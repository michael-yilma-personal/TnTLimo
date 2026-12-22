"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { IS_SITE_TOUR_CHECKOUT } from "@/lib/siteBooking";

/**
 * Shows the promo code and copies it.
 *
 * With Peek checkout (`NEXT_PUBLIC_TOUR_CHECKOUT=peek`) customers have to type
 * the code into Peek themselves, so copying it is the point. With our own
 * checkout the "Book" links already carry the code and it is applied
 * automatically; the button then mostly shows which code they are getting,
 * and copying still works for anyone who wants to keep it.
 */
export default function PromoCodeButton({ code, className }: { code: string; className?: string }) {
  const label = IS_SITE_TOUR_CHECKOUT
    ? `Promo code ${code}, applied automatically at checkout. Copy code`
    : `Copy promo code ${code}`;
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    []
  );

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      return; // Clipboard blocked: the code is still on screen to type in.
    }
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 2000);
  };

  const Icon = copied ? Check : Copy;

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={label}
      title={IS_SITE_TOUR_CHECKOUT ? "Applied automatically at checkout" : undefined}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border border-dashed border-ink/50 px-2 py-1 font-sans text-xs font-bold tracking-wider text-ink transition-colors hover:bg-ink/10 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-ink",
        className
      )}
    >
      {code}
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="sr-only" role="status">
        {copied ? "Code copied" : ""}
      </span>
    </button>
  );
}
