"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";

/** Shows the promo code and copies it, since customers type it into Peek themselves. */
export default function PromoCodeButton({ code, className }: { code: string; className?: string }) {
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
      aria-label={`Copy promo code ${code}`}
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
