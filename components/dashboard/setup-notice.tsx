import { CircleExclamationPoint, Terminal } from "lucide-react";

import { Wordmark } from "@/components/wordmark";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const steps = [
  "Create a project at supabase.com and run supabase/schema.sql in the SQL editor.",
  "Copy the project URL and anon key into .env.local (see .env.local.example).",
  "Add http://localhost:3000/auth/callback to Authentication → URL configuration.",
  "Restart the dev server and reload this page.",
];

export function SetupNotice() {
  return (
    <div className="grid min-h-screen place-items-center p-5">
      <div className="w-full max-w-lg">
        <div className="mb-6 flex items-center justify-between">
          <Wordmark />
          <Badge variant="outline">Setup required</Badge>
        </div>
        <Card>
          <CardHeader>
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-lg border border-amber-500/25 bg-amber-500/10">
              <CircleExclamationPoint
                className="h-5 w-5 text-amber-600 dark:text-amber-300"
                aria-hidden="true"
              />
            </div>
            <CardTitle>Connect Supabase to open the dashboard</CardTitle>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Authentication is not configured yet. The dashboard requires a
              real Supabase project so sessions and redirects work end to end.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <ol className="space-y-2.5 text-sm text-muted-foreground">
              {steps.map((step, index) => (
                <li key={step} className="flex gap-3">
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-line bg-panel-soft font-mono text-[10px] text-foreground">
                    {index + 1}
                  </span>
                  <span className="leading-relaxed">{step}</span>
                </li>
              ))}
            </ol>
            <div className="flex items-start gap-2 rounded-lg border border-line bg-panel-soft px-3 py-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
              <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                NEXT_PUBLIC_SUPABASE_URL=…
                <br />
                NEXT_PUBLIC_SUPABASE_ANON_KEY=…
              </span>
            </div>
          </CardContent>
        </Card>
        <p className="mt-4 text-center text-[11px] text-muted-foreground">
          See README.md → “How to set up Supabase”.
        </p>
      </div>
    </div>
  );
}