import { createHash, randomUUID, timingSafeEqual } from "node:crypto";

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";

import { PaymentError, validationError } from "./errors";
import type { Logger } from "./types";

export type Caller = {
  userId: string | null;
  viaApiKey: boolean;
};

export type ApiErrorBody = {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
  requestId: string;
};

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{1,80}$/;

export function getRequestId(request: Request): string {
  const header = request.headers.get("x-request-id")?.trim();
  if (header && REQUEST_ID_PATTERN.test(header)) {
    return header;
  }
  return randomUUID();
}

function safeEqual(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * Accepts either a server API key (Authorization: Bearer <PAYMENTS_API_KEY>
 * or x-api-key) or a signed-in Supabase browser session.
 */
export async function authenticateCaller(
  request: NextRequest,
): Promise<Caller | null> {
  const configuredKey = process.env.PAYMENTS_API_KEY?.trim();
  if (configuredKey) {
    const authorization = request.headers.get("authorization");
    const bearer =
      authorization && authorization.toLowerCase().startsWith("bearer ")
        ? authorization.slice(7).trim()
        : null;
    const provided = bearer ?? request.headers.get("x-api-key")?.trim() ?? null;
    if (provided && safeEqual(provided, configuredKey)) {
      return { userId: null, viaApiKey: true };
    }
  }

  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      return { userId: user.id, viaApiKey: false };
    }
  } catch {
    // Missing Supabase config or no session: fall through to unauthorized.
  }

  return null;
}

export async function readJsonBody(request: NextRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw validationError("Request body must be valid JSON.");
  }
}

export function apiErrorResponse(
  status: number,
  code: string,
  message: string,
  requestId: string,
  options?: {
    details?: Record<string, unknown>;
    headers?: Record<string, string>;
  },
): NextResponse {
  const body: ApiErrorBody = {
    error: {
      code,
      message,
      ...(options?.details ? { details: options.details } : {}),
    },
    requestId,
  };
  return NextResponse.json(body, {
    status,
    headers: {
      "x-request-id": requestId,
      "Cache-Control": "no-store",
      ...(options?.headers ?? {}),
    },
  });
}

export function toErrorResponse(
  error: unknown,
  requestId: string,
  logger: Logger,
): NextResponse {
  if (error instanceof PaymentError) {
    if (error.httpStatus >= 500) {
      logger.error("api.error", {
        requestId,
        code: error.code,
        message: error.message,
        retryable: error.retryable,
      });
    }
    return apiErrorResponse(
      error.httpStatus,
      error.code,
      error.message,
      requestId,
      error.details ? { details: error.details } : undefined,
    );
  }

  logger.error("api.unhandled_error", {
    requestId,
    name: error instanceof Error ? error.name : "UnknownError",
    message: error instanceof Error ? error.message : "Unknown error",
  });
  return apiErrorResponse(
    500,
    "INTERNAL_ERROR",
    "Something went wrong. Please try again.",
    requestId,
  );
}
