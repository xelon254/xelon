"use server";

export type ContactFormState = {
  status: "idle" | "success" | "error";
  message: string;
  fieldErrors?: {
    name?: string;
    email?: string;
    message?: string;
  };
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function submitContact(
  _prev: ContactFormState,
  formData: FormData,
): Promise<ContactFormState> {
  const name = String(formData.get("name") ?? "").trim();
  const email = String(formData.get("email") ?? "").trim();
  const message = String(formData.get("message") ?? "").trim();

  const fieldErrors: NonNullable<ContactFormState["fieldErrors"]> = {};

  if (name.length < 2) {
    fieldErrors.name = "Enter your name (at least 2 characters).";
  }
  if (!EMAIL_PATTERN.test(email)) {
    fieldErrors.email = "Enter a valid email address.";
  }
  if (message.length < 10) {
    fieldErrors.message = "Tell us a little more (at least 10 characters).";
  }

  if (Object.keys(fieldErrors).length > 0) {
    return {
      status: "error",
      message: "Please fix the highlighted fields.",
      fieldErrors,
    };
  }

  const apiKey = process.env.RESEND_API_KEY;

  if (apiKey) {
    try {
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: process.env.CONTACT_FROM_EMAIL ?? "Xelon Market <onboarding@resend.dev>",
          to:
            process.env.CONTACT_TO_EMAIL ??
            "support.xelonmarkets@xelonmarkets.tech",
          reply_to: email,
          subject: `Contact form — ${name}`,
          text: `${name} <${email}>\n\n${message}`,
        }),
      });

      if (!response.ok) {
        return {
          status: "error",
          message:
            "We couldn't send your message right now. Please try again shortly.",
        };
      }
    } catch {
      return {
        status: "error",
        message:
          "We couldn't send your message right now. Please try again shortly.",
      };
    }
  }

  return {
    status: "success",
    message:
      "Thanks — your message is in. We usually reply within two business days.",
  };
}