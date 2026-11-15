"use client";

import React from "react";
import { usePathname } from "next/navigation";
import { Menu, Activity, Globe } from "lucide-react";
import { NAVIGATION_ITEMS } from "@/constants/navigation";
import { Badge } from "@/components/ui/Badge";

interface HeaderProps {
  onToggleSidebar?: () => void;
}

export function Header({ onToggleSidebar }: HeaderProps) {
  const pathname = usePathname();

  // Find active nav title
  const currentNav = NAVIGATION_ITEMS.find((item) =>
    item.href === "/dashboard"
      ? pathname === "/dashboard"
      : pathname?.startsWith(item.href)
  );

  const title = currentNav?.title || "Dashboard";
  const description = currentNav?.description || "Load Balancer Administration";

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-zinc-200 bg-white/80 px-4 md:px-8 backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-950/80">
      <div className="flex items-center gap-3">
        {/* Mobile Hamburger Button */}
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Toggle navigation menu"
          className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-200 text-zinc-600 hover:bg-zinc-100 md:hidden dark:border-zinc-800 dark:text-zinc-400 dark:hover:bg-zinc-900"
        >
          <Menu className="h-5 w-5" />
        </button>

        <div>
          <h1 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {title}
          </h1>
          <p className="hidden text-xs text-zinc-500 sm:block dark:text-zinc-400">
            {description}
          </p>
        </div>
      </div>

      {/* Header Badges & Actions */}
      <div className="flex items-center gap-3">
        <Badge variant="success" className="hidden sm:inline-flex">
          <Activity className="h-3 w-3" />
          <span>LB Online (9000)</span>
        </Badge>

        <div className="flex items-center gap-1.5 rounded-lg border border-zinc-200 px-3 py-1.5 text-xs text-zinc-600 dark:border-zinc-800 dark:text-zinc-400">
          <Globe className="h-3.5 w-3.5 text-zinc-400" />
          <span className="font-mono text-[11px]">Round Robin</span>
        </div>
      </div>
    </header>
  );
}
