/**
 * Type definitions for Advanced HTTP Application-Layer Routing & Session Affinity.
 */

export type RouteType = "path" | "header" | "host";
export type MatchType = "prefix" | "exact" | "regex" | "suffix";

export interface RouteMatchCriteria {
  path?: string;
  header?: string;
  host?: string;
  value?: string;
  matchType: MatchType;
}

export interface RouteAffinityConfig {
  enabled: boolean;
  cookieName?: string;
  ttlSeconds?: number;
}

/** Diverts `weight`% of the rule's traffic to another backend group (per request). */
export interface RouteCanaryConfig {
  enabled: boolean;
  targetGroup: string | null;
  weight: number;
}

export interface RoutingRule {
  id: string;
  name: string;
  priority: number;
  enabled: boolean;
  type: RouteType;
  match: RouteMatchCriteria;
  targetGroup: string;
  affinity: RouteAffinityConfig;
  canary?: RouteCanaryConfig;
  createdAt: string;
  updatedAt: string;
}

export interface BackendGroupServer {
  server_id: string;
  host: string;
  port: number;
  healthy: boolean;
  enabled: boolean;
  draining: boolean;
  circuitState: "CLOSED" | "OPEN" | "HALF_OPEN";
}

export interface BackendGroup {
  name: string;
  description: string;
  serverIds: string[];
  fallbackGroup?: string | null;
  totalServers?: number;
  healthyServers?: number;
  activeServers?: number;
  servers?: BackendGroupServer[];
}

export interface RoutingOverview {
  rules: RoutingRule[];
  totalRules: number;
  activeRules: number;
  backendGroups: BackendGroup[];
}

export interface RuleFormData {
  id?: string;
  name: string;
  priority: number;
  enabled?: boolean;
  type: RouteType;
  match: RouteMatchCriteria;
  targetGroup: string;
  affinity?: RouteAffinityConfig;
  canary?: RouteCanaryConfig;
}
