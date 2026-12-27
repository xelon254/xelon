"use client";

import { toast } from "sonner";

import { Button } from "@/components/ui/button";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47a5.57 5.57 0 0 1-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A11.99 11.99 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29A7.2 7.2 0 0 1 4.89 12c0-.8.14-1.57.38-2.29V6.62H1.29A11.99 11.99 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.98-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75Z"
      />
    </svg>
  );
}

function AppleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 fill-current" aria-hidden="true">
      <path d="M16.37 12.7c-.02-2.17 1.77-3.22 1.85-3.27-1.01-1.48-2.58-1.68-3.13-1.7-1.33-.14-2.6.79-3.28.79-.68 0-1.72-.77-2.83-.75-1.45.02-2.8.85-3.55 2.16-1.52 2.63-.39 6.52 1.09 8.66.72 1.05 1.59 2.23 2.72 2.19 1.09-.05 1.5-.71 2.83-.71 1.31 0 1.7.71 2.85.68 1.18-.02 1.93-1.07 2.65-2.12.84-1.22 1.18-2.41 1.2-2.47-.03-.01-2.3-.89-2.4-3.46ZM14.27 6.25c.6-.74 1.01-1.75.9-2.76-.87.04-1.94.59-2.57 1.31-.56.65-1.06 1.7-.93 2.69.98.08 1.98-.5 2.6-1.24Z" />
    </svg>
  );
}

export function SocialButtons() {
  function comingSoon(provider: string) {
    toast.info("Social login is coming soon.", {
      description: `${provider} sign-in isn't available yet — use your email for now.`,
    });
  }

  return (
    <div className="grid grid-cols-2 gap-2.5">
      <Button
        type="button"
        variant="outline"
        className="h-auto flex-col gap-1 py-2.5 text-xs text-foreground/80"
        onClick={() => comingSoon("Google")}
      >
        <span className="flex items-center gap-2 text-sm">
          <GoogleIcon />
          Google
        </span>
        <span className="text-[10px] font-semibold text-muted-foreground">
          Coming soon
        </span>
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-auto flex-col gap-1 py-2.5 text-xs text-foreground/80"
        onClick={() => comingSoon("Apple")}
      >
        <span className="flex items-center gap-2 text-sm">
          <AppleIcon />
          Apple
        </span>
        <span className="text-[10px] font-semibold text-muted-foreground">
          Coming soon
        </span>
      </Button>
    </div>
  );
}