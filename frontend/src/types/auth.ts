export type Role = "admin" | "viewer";

export interface SessionUser {
  username: string | null;
  role: Role;
  kind: "session" | "api-key";
  actor: string;
}

export interface DashboardUser {
  username: string;
  role: Role;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}
