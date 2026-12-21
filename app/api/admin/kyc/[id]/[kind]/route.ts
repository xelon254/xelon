import { NextResponse } from "next/server";

import { createClient } from "@/lib/supabase/server";
import {
  createServiceClient,
  SupabaseServiceConfigurationError,
} from "@/lib/supabase/service";

export const dynamic = "force-dynamic";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DOC_KINDS = new Set(["front", "back", "selfie"]);

function fail(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

function decodeBytea(value: unknown): Uint8Array | null {
  if (typeof value !== "string") {
    return null;
  }
  const hex = value.startsWith("\\x") ? value.slice(2) : null;
  if (hex === null || hex.length === 0 || hex.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(hex)) {
    return null;
  }
  return new Uint8Array(Buffer.from(hex, "hex"));
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; kind: string }> },
) {
  const { id, kind } = await params;
  if (!UUID_PATTERN.test(id) || !DOC_KINDS.has(kind)) {
    return fail("Not found.", 404);
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return fail("Sign in as an admin to review verifications.", 401);
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.is_admin !== true) {
    return fail("You do not have admin access.", 403);
  }

  let service;
  try {
    service = createServiceClient();
  } catch (error) {
    if (error instanceof SupabaseServiceConfigurationError) {
      return fail("Document review needs SUPABASE_SERVICE_ROLE_KEY on the server.", 503);
    }
    return fail("Could not load the document right now.", 500);
  }

  const { data, error } = await service
    .from("kyc_documents")
    .select("data, content_type")
    .eq("submission_id", id)
    .eq("kind", kind)
    .maybeSingle();

  if (error) {
    return fail("Could not load the document. Check that supabase/kyc.sql has been run.", 503);
  }
  if (!data) {
    return fail("Document not found.", 404);
  }

  const bytes = decodeBytea(data.data);
  if (!bytes) {
    return fail("Document is unreadable.", 500);
  }

  return new NextResponse(new Uint8Array(bytes).buffer, {
    status: 200,
    headers: {
      "Content-Type": typeof data.content_type === "string" ? data.content_type : "image/jpeg",
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
