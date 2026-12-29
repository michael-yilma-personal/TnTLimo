import { NextResponse } from "next/server";
import type { z } from "zod";
import { isAdminRequestAuthenticated } from "@/lib/admin/auth";
import { firstIssue } from "@/lib/tours/booking";

/**
 * Shared plumbing for the operator tour routes: every one of them checks the
 * admin session, zod-parses a JSON body, calls one function in
 * `src/lib/tours/admin.ts`, and maps its `{ ok: false, status, error }` result
 * to a JSON error with that status.
 */

export const NO_STORE = { "Cache-Control": "no-store" };

export function jsonError(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status, headers: NO_STORE });
}

/** 401 response when the caller is not a signed-in operator, else null. */
export async function requireAdmin(request: Request): Promise<NextResponse | null> {
  if (await isAdminRequestAuthenticated(request)) return null;
  return jsonError("Unauthorized", 401);
}

/** Parse a JSON body against a schema. Returns the data or a 400 response. */
export async function parseBody<S extends z.ZodType>(
  request: Request,
  schema: S
): Promise<{ data: z.infer<S> } | { response: NextResponse }> {
  const body = await request.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (!parsed.success) return { response: jsonError(firstIssue(parsed.error), 400) };
  return { data: parsed.data };
}

/** Wrap a handler so an unexpected exception becomes a logged JSON 500. */
export async function guarded(
  label: string,
  fn: () => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    return await fn();
  } catch (err) {
    console.error(`[admin/tours ${label}] unhandled error:`, err);
    const detail = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      {
        ok: false,
        error: "Something went wrong. Please try again.",
        ...(process.env.NODE_ENV !== "production" ? { detail } : {}),
      },
      { status: 500, headers: NO_STORE }
    );
  }
}
