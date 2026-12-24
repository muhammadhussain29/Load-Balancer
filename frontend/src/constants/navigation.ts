export interface NavItem {
  title: string;
  href: string;
  iconName: "LayoutDashboard" | "Server" | "BarChart3" | "History" | "Cpu" | "Flame" | "Route" | "ShieldCheck" | "ScrollText" | "HeartPulse" | "FlaskConical" | "KeyRound" | "Settings2";
  description: string;
}

export const NAVIGATION_ITEMS: NavItem[] = [
  {
    title: "Overview",
    href: "/dashboard",
    iconName: "LayoutDashboard",
    description: "System health and quick metrics",
  },
  {
    title: "Servers",
    href: "/servers",
    iconName: "Server",
    description: "Backend node statuses and controls",
  },
  {
    title: "Health",
    href: "/health",
    iconName: "HeartPulse",
    description: "Probe results, transitions and failure reasons",
  },
  {
    title: "Failure Simulation",
    href: "/simulation",
    iconName: "FlaskConical",
    description: "Inject latency, errors and outages into backends",
  },
  {
    title: "Routing",
    href: "/routing",
    iconName: "Route",
    description: "Path, header, host rules & session affinity",
  },
  {
    title: "Traffic Control",
    href: "/traffic",
    iconName: "ShieldCheck",
    description: "Rate limiting, caching & cluster events",
  },
  {
    title: "Algorithms",
    href: "/algorithms",
    iconName: "Cpu",
    description: "Load balancing strategy details",
  },
  {
    title: "Load Testing",
    href: "/load-testing",
    iconName: "Flame",
    description: "Controlled concurrent performance testing",
  },
  {
    title: "Analytics",
    href: "/analytics",
    iconName: "BarChart3",
    description: "Traffic distribution and latencies",
  },
  {
    title: "Requests Log",
    href: "/requests",
    iconName: "History",
    description: "Live incoming request history",
  },
  {
    title: "Activity",
    href: "/activity",
    iconName: "ScrollText",
    description: "Audit log of administrative changes",
  },
  {
    title: "Security",
    href: "/security",
    iconName: "KeyRound",
    description: "Dashboard accounts, roles and credentials",
  },
  {
    title: "System",
    href: "/system",
    iconName: "Settings2",
    description: "Effective configuration and persistence status",
  },
];
