"use client";

import React, { useState } from "react";
import { Sidebar } from "@/components/layout/Sidebar";
import { Header } from "@/components/layout/Header";
import { ToastProvider } from "@/components/ui/Toast";
import { useLbStatus } from "@/hooks/useLbStatus";
import { LiveStreamProvider } from "@/lib/live/LiveStreamProvider";
import { SessionProvider, useSession } from "@/lib/auth/SessionProvider";
import { Eye } from "lucide-react";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  // One live stream for every dashboard page (replaces per-page polling)
  return (
    <SessionProvider>
      <LiveStreamProvider>
        <DashboardShell>{children}</DashboardShell>
      </LiveStreamProvider>
    </SessionProvider>
  );
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const lbStatus = useLbStatus();
  const { user } = useSession();

  return (
    <ToastProvider>
      <div className="flex h-screen w-full overflow-hidden bg-zinc-50 dark:bg-zinc-950">
        {/* Sidebar Navigation */}
        <Sidebar
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          status={lbStatus}
        />

        {/* Main Content Area */}
        <div className="flex flex-1 flex-col overflow-y-auto">
          <Header onToggleSidebar={() => setSidebarOpen((prev) => !prev)} status={lbStatus} />
          <main className="flex-1 p-4 md:p-8">
            {user?.role === "viewer" && (
              <div className="mx-auto mb-4 flex max-w-7xl items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-300">
                <Eye className="h-3.5 w-3.5" />
                Read-only access: you are signed in as a viewer, so changes are rejected.
              </div>
            )}
            <div className="mx-auto max-w-7xl">{children}</div>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
