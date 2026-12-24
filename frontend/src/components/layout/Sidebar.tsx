"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Server,
  BarChart3,
  History,
  Cpu,
  Layers,
  Flame,
  Route,
  ShieldCheck,
  ScrollText,
  HeartPulse,
  FlaskConical,
  KeyRound,
  Settings2,
} from "lucide-react";
import { NAVIGATION_ITEMS, NavItem } from "@/constants/navigation";
import { formatAlgorithm, type LbStatus } from "@/hooks/useLbStatus";

// Icon mapping helper
const iconMap: Record<NavItem["iconName"], React.ComponentType<{ className?: string }>> = {
  LayoutDashboard,
  Server,
  BarChart3,
  History,
  Cpu,
  Flame,
  Route,
  ShieldCheck,
  ScrollText,
  HeartPulse,
  FlaskConical,
  KeyRound,
  Settings2,
};

interface SidebarProps {
  status?: LbStatus;
  isOpen?: boolean;
  onClose?: () => void;
}

export function Sidebar({ isOpen = false, onClose, status }: SidebarProps) {
  const pathname = usePathname();
  const { online, loading, overview } = status ?? { online: false, loading: true, overview: null };

  return (
    <>
      {/* Mobile Backdrop */}
      {isOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 backdrop-blur-xs md:hidden"
          onClick={onClose}
        />
      )}

      {/* Sidebar Container */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col border-r border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950 transition-transform duration-200 ease-in-out md:static md:translate-x-0 ${
          isOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        {/* Brand Header */}
        <div className="flex h-16 items-center gap-3 border-b border-zinc-200 px-6 dark:border-zinc-800">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-white dark:text-zinc-950">
            <Layers className="h-5 w-5" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              Nexus Balancer
            </span>
            <span className="text-xs text-zinc-500 dark:text-zinc-400">
              L7 HTTP Proxy & Monitor
            </span>
          </div>
        </div>

        {/* Navigation Menu */}
        <nav className="flex-1 space-y-1.5 p-4">
          <div className="px-2 py-1 text-[11px] font-medium tracking-wider uppercase text-zinc-400 dark:text-zinc-500">
            Menu
          </div>
          {NAVIGATION_ITEMS.map((item) => {
            const Icon = iconMap[item.iconName];
            const isActive =
              pathname === item.href ||
              (item.href !== "/dashboard" && pathname?.startsWith(item.href));

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                className={`group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all ${
                  isActive
                    ? "bg-zinc-900 text-white shadow-xs dark:bg-zinc-100 dark:text-zinc-950"
                    : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                <Icon
                  className={`h-4 w-4 transition-colors ${
                    isActive
                      ? "text-white dark:text-zinc-950"
                      : "text-zinc-400 group-hover:text-zinc-900 dark:text-zinc-500 dark:group-hover:text-zinc-100"
                  }`}
                />
                <span>{item.title}</span>
              </Link>
            );
          })}
        </nav>

        {/* Footer Info */}
        <div className="border-t border-zinc-200 p-4 dark:border-zinc-800">
          <div className="rounded-lg bg-zinc-50 p-3 dark:bg-zinc-900/60">
            <div className="flex items-center justify-between text-xs font-medium text-zinc-700 dark:text-zinc-300">
              <span>
                {overview ? `${overview.active_servers}/${overview.total_servers} backends` : "Load balancer"}
              </span>
              <span
                className={`flex items-center gap-1.5 ${
                  online ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${online ? "bg-emerald-500 animate-pulse" : "bg-rose-500"}`}
                />
                {loading ? "…" : online ? "Active" : "Offline"}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500 dark:text-zinc-400">
              Algorithm: {formatAlgorithm(overview?.algorithm)}
            </p>
          </div>
        </div>
      </aside>
    </>
  );
}
