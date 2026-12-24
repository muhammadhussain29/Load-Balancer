"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { SessionUser } from "@/types/auth";

interface SessionState {
  user: SessionUser | null;
  loading: boolean;
  /** Admins may change configuration; viewers are read-only. */
  canEdit: boolean;
  signOut: () => Promise<void>;
  reload: () => Promise<void>;
}

const SessionContext = createContext<SessionState>({
  user: null,
  loading: true,
  canEdit: false,
  signOut: async () => {},
  reload: async () => {},
});

/** Sends the browser to the sign-in page, returning here afterwards. */
export function redirectToLogin() {
  if (typeof window === "undefined" || window.location.pathname === "/login") return;
  const next = `${window.location.pathname}${window.location.search}`;
  // Full navigation on purpose: drops every piece of client state of the old session
  window.location.replace(`/login?next=${encodeURIComponent(next)}`);
}

/** Checks the session; @returns false when it is gone (and redirects to /login). */
export async function verifySession(): Promise<boolean> {
  try {
    const res = await fetch("/api/auth/me", { cache: "no-store" });
    if (res.status === 401) {
      redirectToLogin();
      return false;
    }
  } catch {
    // Network trouble is not a sign-out
  }
  return true;
}

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store" });
      if (res.status === 401) return redirectToLogin();
      const payload = await res.json();
      if (res.ok) setUser(payload.data as SessionUser);
    } catch {
      // Keep the last known user while the load balancer is unreachable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Initial session lookup on mount (external system → state)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void reload();
  }, [reload]);

  const signOut = useCallback(async () => {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
    window.location.replace("/login");
  }, []);

  return (
    <SessionContext.Provider value={{ user, loading, canEdit: user?.role === "admin", signOut, reload }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession() {
  return useContext(SessionContext);
}
