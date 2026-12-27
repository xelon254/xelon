"use server";

import { revalidatePath } from "next/cache";

import { isValidEmail } from "@/lib/auth/errors";
import {
  createServiceClient,
  SupabaseServiceConfigurationError,
} from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/utils";

export type AdminActionResult = { ok: true } | { ok: false; error: string };

function mapError(message: string | undefined, fallback: string): string {
  if (!message) {
    return fallback;
  }
  if (message.includes("Access denied")) {
    return "You do not have admin access.";
  }
  return message;
}

/** Returns the current admin's id, or an error message for the caller. */
async function requireAdmin(): Promise<
  { ok: true; userId: string } | { ok: false; error: string }
> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { ok: false, error: "Sign in as an admin to manage users." };
  }
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.is_admin !== true) {
    return { ok: false, error: "You do not have admin access." };
  }
  return { ok: true, userId: user.id };
}

function serviceError(error: unknown): AdminActionResult {
  if (error instanceof SupabaseServiceConfigurationError) {
    return {
      ok: false,
      error:
        "User management needs SUPABASE_SERVICE_ROLE_KEY in the server environment.",
    };
  }
  return { ok: false, error: "User management is unavailable right now." };
}

export async function adjustUserBalance(input: {
  userId: string;
  amount: number;
  reason: string;
}): Promise<AdminActionResult> {
  if (!isUuid(input.userId)) {
    return { ok: false, error: "Invalid user." };
  }
  if (!Number.isFinite(input.amount) || input.amount === 0) {
    return { ok: false, error: "Enter a non-zero amount." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_adjust_balance", {
    p_user_id: input.userId,
    p_amount: input.amount,
    p_reason: input.reason,
  });

  if (error) {
    return { ok: false, error: mapError(error.message, "Could not adjust the balance.") };
  }

  revalidatePath("/admin/users");
  revalidatePath("/admin");
  return { ok: true };
}

export async function createUser(input: {
  email: string;
  fullName: string;
  password: string;
}): Promise<AdminActionResult> {
  const email = input.email.trim().toLowerCase();
  if (!isValidEmail(email)) {
    return { ok: false, error: "Enter a valid email address." };
  }
  if (input.password.length < 8) {
    return { ok: false, error: "Use a temporary password of at least 8 characters." };
  }

  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }

  try {
    const service = createServiceClient();
    const { error } = await service.auth.admin.createUser({
      email,
      password: input.password,
      email_confirm: true,
      user_metadata: input.fullName.trim()
        ? { full_name: input.fullName.trim() }
        : undefined,
    });

    if (error) {
      if (
        error.code === "email_exists" ||
        error.message.toLowerCase().includes("already")
      ) {
        return { ok: false, error: "A user with this email already exists." };
      }
      return { ok: false, error: error.message || "Could not create the user." };
    }
  } catch (error) {
    return serviceError(error);
  }

  revalidatePath("/admin/users");
  revalidatePath("/admin");
  return { ok: true };
}

export async function deleteUser(userId: string): Promise<AdminActionResult> {
  if (!isUuid(userId)) {
    return { ok: false, error: "Invalid user." };
  }

  const admin = await requireAdmin();
  if (!admin.ok) {
    return { ok: false, error: admin.error };
  }
  if (admin.userId === userId) {
    return { ok: false, error: "You cannot remove your own account." };
  }

  const supabase = await createClient();
  const { data: target } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", userId)
    .maybeSingle();
  if (target?.is_admin === true) {
    return {
      ok: false,
      error: "Revoke admin access before removing this account.",
    };
  }

  try {
    const service = createServiceClient();
    const { error } = await service.auth.admin.deleteUser(userId);
    if (error) {
      return { ok: false, error: error.message || "Could not remove the user." };
    }
  } catch (error) {
    return serviceError(error);
  }

  revalidatePath("/admin/users");
  revalidatePath("/admin");
  return { ok: true };
}

export async function setUserAdmin(input: {
  userId: string;
  isAdmin: boolean;
}): Promise<AdminActionResult> {
  if (!isUuid(input.userId)) {
    return { ok: false, error: "Invalid user." };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("admin_set_user_admin", {
    p_user_id: input.userId,
    p_is_admin: input.isAdmin,
  });

  if (error) {
    return {
      ok: false,
      error: mapError(error.message, "Could not update admin access."),
    };
  }

  revalidatePath("/admin/users");
  revalidatePath("/admin");
  return { ok: true };
}
