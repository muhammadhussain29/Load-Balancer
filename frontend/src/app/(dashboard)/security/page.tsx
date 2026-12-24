"use client";

import React, { useCallback, useEffect, useState } from "react";
import { KeyRound, UserPlus, Trash2, ShieldCheck, Lock } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Skeleton } from "@/components/ui/Skeleton";
import { useToast } from "@/components/ui/Toast";
import { EmptyState, ErrorNotice, PageHeader, inputClass } from "@/components/shared/PageHeader";
import { useSession } from "@/lib/auth/SessionProvider";
import { systemService, userService } from "@/lib/api/systemService";
import { getErrorMessage } from "@/lib/errors";
import { newUserError, passwordError } from "@/lib/validation";
import type { DashboardUser, Role } from "@/types/auth";
import type { SystemInfo } from "@/types/system";

function ChangePasswordCard() {
  const { toast } = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const problem = passwordError(next, confirm);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (problem || !current) return;
    setSaving(true);
    try {
      await userService.changeOwnPassword(current, next);
      toast({ type: "success", title: "Password changed", message: "Other sessions of this account were signed out." });
      setCurrent("");
      setNext("");
      setConfirm("");
      setTouched(false);
    } catch (err) {
      toast({ type: "error", title: "Password not changed", message: getErrorMessage(err, "Request failed") });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Lock className="h-4 w-4" /> Change your password
        </CardTitle>
        <CardDescription>Changing it revokes every other session of your account.</CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="grid gap-3 md:grid-cols-4" aria-label="Change password">
          <input type="password" autoComplete="current-password" placeholder="Current password" aria-label="Current password" value={current} onChange={(e) => setCurrent(e.target.value)} className={inputClass} />
          <input type="password" autoComplete="new-password" placeholder="New password (10+ characters)" aria-label="New password" value={next} onChange={(e) => setNext(e.target.value)} className={inputClass} />
          <input type="password" autoComplete="new-password" placeholder="Repeat new password" aria-label="Repeat new password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
          <Button type="submit" disabled={saving}>
            {saving ? "Saving…" : "Change password"}
          </Button>
          {touched && (problem || !current) && (
            <p className="text-xs text-rose-600 md:col-span-4">{!current ? "Enter your current password" : problem}</p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}

function UsersCard({ self }: { self: string | null }) {
  const { toast } = useToast();
  const [users, setUsers] = useState<DashboardUser[] | null>(null);
  const [persistent, setPersistent] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<DashboardUser | null>(null);
  const problem = newUserError(username.trim().toLowerCase(), password, confirm);

  const load = useCallback(async () => {
    try {
      const data = await userService.list();
      setUsers(data.users);
      setPersistent(data.persistent);
      setError(null);
    } catch (err) {
      setError(getErrorMessage(err, "Could not load users"));
    }
  }, []);

  useEffect(() => {
    // Load the account list from the load balancer on mount
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (problem) return;
    setBusy(true);
    try {
      await userService.create(username.trim().toLowerCase(), password, role);
      toast({ type: "success", title: `User ${username.trim().toLowerCase()} created`, message: `Role: ${role}` });
      setUsername("");
      setPassword("");
      setConfirm("");
      setTouched(false);
      await load();
    } catch (err) {
      toast({ type: "error", title: "User not created", message: getErrorMessage(err, "Request failed") });
    } finally {
      setBusy(false);
    }
  };

  const changeRole = async (user: DashboardUser, next: Role) => {
    try {
      await userService.update(user.username, { role: next });
      toast({ type: "success", title: `${user.username} is now ${next}`, message: "Their existing sessions were signed out." });
      await load();
    } catch (err) {
      toast({ type: "error", title: "Role not changed", message: getErrorMessage(err, "Request failed") });
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await userService.remove(deleting.username);
      toast({ type: "success", title: `User ${deleting.username} deleted` });
      await load();
    } catch (err) {
      toast({ type: "error", title: "User not deleted", message: getErrorMessage(err, "Request failed") });
    } finally {
      setBusy(false);
      setDeleting(null);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="h-4 w-4" /> Dashboard accounts
        </CardTitle>
        <CardDescription>
          Admins can change configuration; viewers have read-only access.{" "}
          {!persistent && "Accounts are kept in memory only (no control-plane database) and reset on restart."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {error && <ErrorNotice message={error} onRetry={() => void load()} />}
        {!users && !error ? (
          <Skeleton className="h-24" />
        ) : users && users.length === 0 ? (
          <EmptyState title="No accounts" />
        ) : users ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-zinc-100 text-zinc-500 dark:border-zinc-800">
                <tr>
                  <th className="py-2 pr-4 font-medium">Username</th>
                  <th className="py-2 pr-4 font-medium">Role</th>
                  <th className="py-2 pr-4 font-medium">Last sign-in</th>
                  <th className="py-2 pr-4 font-medium">Created</th>
                  <th className="py-2 font-medium" />
                </tr>
              </thead>
              <tbody>
                {users.map((u) => (
                  <tr key={u.username} className="border-b border-zinc-50 last:border-0 dark:border-zinc-900">
                    <td className="py-2 pr-4 font-mono">
                      {u.username} {u.username === self && <Badge variant="outline">you</Badge>}
                    </td>
                    <td className="py-2 pr-4">
                      <select
                        aria-label={`Role of ${u.username}`}
                        value={u.role}
                        disabled={u.username === self}
                        onChange={(e) => void changeRole(u, e.target.value as Role)}
                        className={`${inputClass} py-1 text-xs`}
                      >
                        <option value="admin">admin</option>
                        <option value="viewer">viewer</option>
                      </select>
                    </td>
                    <td className="py-2 pr-4 font-mono">{u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "never"}</td>
                    <td className="py-2 pr-4 font-mono">{new Date(u.created_at).toLocaleDateString()}</td>
                    <td className="py-2 text-right">
                      <Button size="sm" variant="ghost" aria-label={`Delete ${u.username}`} disabled={u.username === self} onClick={() => setDeleting(u)}>
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        <form onSubmit={create} className="grid gap-3 border-t border-zinc-100 pt-4 dark:border-zinc-800 md:grid-cols-5" aria-label="Create user">
          <input placeholder="username" aria-label="New username" autoComplete="off" value={username} onChange={(e) => setUsername(e.target.value)} className={inputClass} />
          <input type="password" placeholder="password (10+)" aria-label="New user password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} />
          <input type="password" placeholder="repeat password" aria-label="Repeat new user password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={inputClass} />
          <select aria-label="New user role" value={role} onChange={(e) => setRole(e.target.value as Role)} className={inputClass}>
            <option value="viewer">viewer</option>
            <option value="admin">admin</option>
          </select>
          <Button type="submit" disabled={busy}>
            <UserPlus className="h-4 w-4" /> Add user
          </Button>
          {touched && problem && <p className="text-xs text-rose-600 md:col-span-5">{problem}</p>}
        </form>
      </CardContent>
      <ConfirmModal
        isOpen={Boolean(deleting)}
        title={`Delete ${deleting?.username}?`}
        message="The account and all of its sessions stop working immediately. This cannot be undone."
        confirmText="Delete user"
        isLoading={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={() => void remove()}
      />
    </Card>
  );
}

function CredentialsCard({ system }: { system: SystemInfo | null }) {
  if (!system) return <Skeleton className="h-40" />;
  const s = system.security;
  const rows: [string, React.ReactNode][] = [
    ["Admin API key (automation)", s.admin_api_key],
    ["Session signing secret", s.session_secret],
    ["Session lifetime", `${Math.round(s.session_ttl_seconds / 3600)} h`],
    ["Reads require credentials", s.management_read_auth ? "yes" : "no"],
    ["Sign-in lockout", `${s.login_lockout.max_failures} failures → ${Math.round(s.login_lockout.lockout_seconds / 60)} min`],
    ["Management plane", system.listeners.admin_plane_separate ? `separate port ${system.listeners.admin_port}` : `shared with proxy port ${system.listeners.proxy_port}`],
    ["Failure simulation", s.simulation_enabled ? `enabled (token ${s.simulation_token})` : "disabled"],
    ["Allowed backend hosts", s.allowed_backend_hosts.join(", ")],
    ["CORS origins", s.cors_allowed_origins.join(", ")],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <KeyRound className="h-4 w-4" /> Credentials and protections
        </CardTitle>
        <CardDescription>Secret values are never shown: only whether they are configured.</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-6 gap-y-2 text-xs md:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 border-b border-zinc-50 py-1.5 dark:border-zinc-900">
              <dt className="text-zinc-500">{label}</dt>
              <dd className="text-right font-mono text-zinc-800 dark:text-zinc-200">{value}</dd>
            </div>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

export default function SecurityPage() {
  const { user, canEdit } = useSession();
  const [system, setSystem] = useState<SystemInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    systemService.getSystem().then(setSystem, (err) => setError(getErrorMessage(err, "Could not load security settings")));
  }, []);

  return (
    <div className="space-y-6">
      <PageHeader
        icon={<KeyRound className="h-6 w-6 text-amber-500" />}
        title="Security"
        description="Who can manage this load balancer. The management API requires a dashboard session or the admin API key for every request, and is served apart from public proxy traffic."
      />
      {error && <ErrorNotice message={error} />}
      {user?.kind === "session" && <ChangePasswordCard />}
      {canEdit && <UsersCard self={user?.username ?? null} />}
      <CredentialsCard system={system} />
    </div>
  );
}
