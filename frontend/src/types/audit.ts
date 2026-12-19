/** Admin audit log (GET /api/dashboard/audit). */
export type AuditOutcome = "success" | "failed" | "denied";
export type AuditEntity = "server" | "group" | "rule" | "setting";

export interface AuditChange {
  entity: AuditEntity;
  id: string;
  op: "upsert" | "delete";
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
}

export interface AuditEntry {
  id: number | string;
  at: string;
  instance: string;
  actor: string;
  client_ip: string | null;
  user_agent: string | null;
  method: string;
  path: string;
  route: string | null;
  target: string | null;
  status: number;
  outcome: AuditOutcome;
  changes: AuditChange[];
  request: unknown;
  error?: string;
}

export interface AuditPage {
  items: AuditEntry[];
  next_cursor: number | null;
  source: "postgres" | "memory";
}

export interface PersistenceStatus {
  enabled: boolean;
  state: "disabled" | "connecting" | "ready" | "unavailable" | "closed";
  backend: "postgres" | "memory";
  schema: string | null;
  last_error: string | null;
  last_write_at: string | null;
}
