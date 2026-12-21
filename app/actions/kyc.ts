"use server";

import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import {
  createServiceClient,
  SupabaseServiceConfigurationError,
} from "@/lib/supabase/service";

export type KycAdminActionResult = { ok: true } | { ok: false; error: string };

export type KycDocumentUrls = {
  front: string;
  back: string;
  selfie: string;
};

export type KycDocumentUrlResult =
  | { ok: true; urls: KycDocumentUrls }
  | { ok: false; error: string };

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function requireAdmin(): Promise<
  { ok: true } | { ok: false; error: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "Sign in as an admin to review verifications." };
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.is_admin !== true) {
    return { ok: false, error: "You do not have admin access." };
  }
  return { ok: true };
}

function mapRpcError(message: string | undefined, fallback: string): string {
  if (!message) {
    return fallback;
  }
  if (message.includes("Access denied")) {
    return "You do not have admin access.";
  }
  if (message.includes("already been reviewed")) {
    return "This submission has already been reviewed.";
  }
  if (message.includes("not found")) {
    return "This submission no longer exists.";
  }
  if (message.includes("does not exist") || /schema cache/i.test(message)) {
    return "Verification review is not available yet. Run supabase/kyc.sql first.";
  }
  return message;
}

export async function getKycDocumentUrls(
  submissionId: string,
): Promise<KycDocumentUrlResult> {
  if (!UUID_PATTERN.test(submissionId)) {
    return { ok: false, error: "Invalid submission." };
  }

  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }

  try {
    const service = createServiceClient();
    const { error } = await service
      .from("kyc_submissions")
      .select("id")
      .eq("id", submissionId)
      .maybeSingle();
    if (error) {
      return {
        ok: false,
        error: "Could not load the documents. Check that supabase/kyc.sql has been run.",
      };
    }

    const { data: doc, error: docError } = await service
      .from("kyc_documents")
      .select("submission_id")
      .eq("submission_id", submissionId)
      .limit(1)
      .maybeSingle();
    if (docError) {
      return {
        ok: false,
        error: "Could not load the documents. Check that supabase/kyc.sql has been run.",
      };
    }
    if (!doc) {
      return { ok: false, error: "Documents for this submission were removed." };
    }

    return {
      ok: true,
      urls: {
        front: `/api/admin/kyc/${submissionId}/front`,
        back: `/api/admin/kyc/${submissionId}/back`,
        selfie: `/api/admin/kyc/${submissionId}/selfie`,
      },
    };
  } catch (error) {
    if (error instanceof SupabaseServiceConfigurationError) {
      return {
        ok: false,
        error: "Document review needs SUPABASE_SERVICE_ROLE_KEY on the server.",
      };
    }
    return { ok: false, error: "Could not load the documents right now." };
  }
}

export async function approveKycSubmission(
  submissionId: string,
): Promise<KycAdminActionResult> {
  if (!UUID_PATTERN.test(submissionId)) {
    return { ok: false, error: "Invalid submission." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("review_kyc_submission", {
    p_submission_id: submissionId,
    p_approve: true,
    p_reason: null,
  });

  if (error) {
    return {
      ok: false,
      error: mapRpcError(error.message, "Could not approve the verification."),
    };
  }

  revalidatePath("/admin/kyc");
  revalidatePath("/admin");
  revalidatePath("/dashboard/verification");
  revalidatePath("/dashboard/wallet");
  return { ok: true };
}

export async function deleteKycDocuments(
  submissionId: string,
): Promise<KycAdminActionResult> {
  if (!UUID_PATTERN.test(submissionId)) {
    return { ok: false, error: "Invalid submission." };
  }

  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }

  try {
    const service = createServiceClient();
    const { error } = await service
      .from("kyc_documents")
      .delete()
      .eq("submission_id", submissionId);

    if (error) {
      return { ok: false, error: "Could not delete the documents. Please try again." };
    }
    revalidatePath("/admin/kyc");
    return { ok: true };
  } catch (error) {
    if (error instanceof SupabaseServiceConfigurationError) {
      return {
        ok: false,
        error: "Deleting documents needs SUPABASE_SERVICE_ROLE_KEY on the server.",
      };
    }
    return { ok: false, error: "Could not delete the documents right now." };
  }
}

export async function rejectKycSubmission(
  submissionId: string,
  reason: string,
): Promise<KycAdminActionResult> {
  if (!UUID_PATTERN.test(submissionId)) {
    return { ok: false, error: "Invalid submission." };
  }

  const trimmed = reason.trim().slice(0, 500);
  if (!trimmed) {
    return { ok: false, error: "Add a short reason so the user knows what to fix." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("review_kyc_submission", {
    p_submission_id: submissionId,
    p_approve: false,
    p_reason: trimmed,
  });

  if (error) {
    return {
      ok: false,
      error: mapRpcError(error.message, "Could not reject the verification."),
    };
  }

  revalidatePath("/admin/kyc");
  revalidatePath("/admin");
  revalidatePath("/dashboard/verification");
  revalidatePath("/dashboard/wallet");
  return { ok: true };
}
