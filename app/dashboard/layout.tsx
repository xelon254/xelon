import { redirect } from "next/navigation";

import { FundStatusWatcher } from "@/components/dashboard/fund-status-watcher";
import { SetupNotice } from "@/components/dashboard/setup-notice";
import { Sidebar } from "@/components/dashboard/sidebar";
import { Topbar } from "@/components/dashboard/topbar";
import { getSupabaseEnv } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

// Auth is checked on every request; never prerender the dashboard shell.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!getSupabaseEnv()) {
    return <SetupNotice />;
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/dashboard");
  }

  const email = user.email ?? "trader@xelonmarkets.tech";

  // Missing column pre-migration just means "not an admin".
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_admin")
    .eq("id", user.id)
    .maybeSingle();
  const isAdmin = profile?.is_admin === true;

  return (
    <div className="min-h-screen bg-background">
      <Sidebar email={email} isAdmin={isAdmin} />

      <div className="flex min-h-screen flex-col lg:pl-64">
        <FundStatusWatcher />
        <Topbar email={email} isAdmin={isAdmin} />
        <main
          id="main"
          className="flex-1 bg-[radial-gradient(ellipse_at_top,rgba(255,207,1,0.045),transparent_55%)] px-4 pb-10 pt-5 sm:px-6 lg:px-8"
        >
          {children}
        </main>
      </div>
    </div>
  );
}