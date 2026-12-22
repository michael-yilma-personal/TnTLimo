import { beforeEach, describe, expect, it } from "vitest";
import { clientIp, rateLimit, resetRateLimits } from "./rateLimit";

describe("rateLimit", () => {
  beforeEach(resetRateLimits);
  const opts = { limit: 3, windowMs: 60_000 };

  it("allows up to the limit, then refuses until the window ends", () => {
    const t = 1_000_000;
    expect(rateLimit("a", { ...opts, now: t }).allowed).toBe(true);
    expect(rateLimit("a", { ...opts, now: t + 1 }).allowed).toBe(true);
    expect(rateLimit("a", { ...opts, now: t + 2 }).allowed).toBe(true);
    const refused = rateLimit("a", { ...opts, now: t + 3 });
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBe(60);
    expect(rateLimit("a", { ...opts, now: t + 60_000 }).allowed).toBe(true);
  });

  it("counts each key separately", () => {
    for (let i = 0; i < 3; i++) rateLimit("a", { ...opts, now: 1 });
    expect(rateLimit("a", { ...opts, now: 2 }).allowed).toBe(false);
    expect(rateLimit("b", { ...opts, now: 2 }).allowed).toBe(true);
  });

  it("reads the client IP from proxy headers", () => {
    const req = (headers: Record<string, string>) => new Request("http://x", { headers });
    expect(clientIp(req({ "x-forwarded-for": "1.2.3.4, 5.6.7.8" }))).toBe("1.2.3.4");
    expect(clientIp(req({ "x-nf-client-connection-ip": "9.9.9.9" }))).toBe("9.9.9.9");
    expect(clientIp(req({}))).toBe("unknown");
  });
});
