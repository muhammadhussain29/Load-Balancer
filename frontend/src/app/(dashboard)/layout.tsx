"use client";

import React, { useState } from "react";
import { Sidebar } from "@/components/layout/Sidebar";
import { Header } from "@/components/layout/Header";
import { ToastProvider } from "@/components/ui/Toast";
import { useLbStatus } from "@/hooks/useLbStatus";
import { LiveStreamProvider } from "@/lib/live/LiveStreamProvider";

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  // One live stream for every dashboard page (replaces per-page polling)
  return (
    <LiveStreamProvider>
      <DashboardShell>{children}</DashboardShell>
    </LiveStreamProvider>
  );
}

function DashboardShell({ children }: { children: React.ReactNode }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const lbStatus = useLbStatus();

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
            <div className="mx-auto max-w-7xl">{children}</div>
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}
