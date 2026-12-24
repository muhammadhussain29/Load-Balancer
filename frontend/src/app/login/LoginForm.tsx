"use client";

import React, { useState } from "react";
import { useSearchParams } from "next/navigation";
import { Network, LogIn, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/Button";

/** Only same-site relative paths are accepted as a post-login destination. */
export function safeNext(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\") || next.startsWith("/login")) {
    return "/dashboard";
  }
  return next;
}

export function LoginForm() {
  const params = useSearchParams();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setError("Enter your username and password.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const payload = await res.json().catch(() => null);
      if (!res.ok) {
        setError(
          res.status === 429
            ? `Too many failed attempts. Try again in ${Math.ceil(Number(res.headers.get("retry-after") ?? 60) / 60)} minute(s).`
            : (payload?.message ?? "Sign-in failed")
        );
        return;
      }
      window.location.assign(safeNext(params.get("next")));
    } catch {
      setError("The dashboard server is unreachable.");
    } finally {
      setSubmitting(false);
    }
  };

  const field =
    "w-full rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm text-zinc-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100";

  return (
    <form
      onSubmit={submit}
      className="w-full max-w-sm space-y-5 rounded-xl border border-zinc-200 bg-white p-8 shadow-sm dark:border-zinc-800 dark:bg-zinc-900"
      aria-label="Sign in"
    >
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-600 text-white">
          <Network className="h-5 w-5" />
        </div>
        <div>
          <h1 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">Nexus Load Balancer</h1>
          <p className="text-xs text-zinc-500 dark:text-zinc-400">Sign in to the management dashboard</p>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-300">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="space-y-1.5">
        <label htmlFor="username" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Username
        </label>
        <input id="username" autoComplete="username" autoFocus value={username} onChange={(e) => setUsername(e.target.value)} className={field} />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="password" className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Password
        </label>
        <input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className={field} />
      </div>

      <Button type="submit" className="w-full" disabled={submitting}>
        <LogIn className="h-4 w-4" />
        {submitting ? "Signing in…" : "Sign in"}
      </Button>
      <p className="text-[11px] leading-relaxed text-zinc-400">
        The first administrator is created from <code className="font-mono">DASHBOARD_ADMIN_PASSWORD</code>. Further
        accounts are managed under Security.
      </p>
    </form>
  );
}
