export interface NavItem {
  title: string;
  href: string;
  iconName: "LayoutDashboard" | "Server" | "BarChart3" | "History" | "Cpu" | "Flame" | "Route" | "ShieldCheck" | "ScrollText";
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
];
