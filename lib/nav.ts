import {
  ArrowLeftRight, ChartNoAxesCombined, ChartPie, Lightbulb, PanelsTopLeft,
  Wallet, Waypoints, type LucideIcon,
} from "lucide-react";

export type NavItem = { label: string; href: string; icon: LucideIcon };
export type NavGroup = { label: string; items: NavItem[] };

export const navGroups: NavGroup[] = [
  {
    label: "Personal",
    items: [
      { label: "Overview", href: "/", icon: PanelsTopLeft },
      { label: "Accounts", href: "/accounts", icon: Wallet },
      { label: "Transactions", href: "/transactions", icon: ArrowLeftRight },
      { label: "Budget", href: "/budget", icon: ChartPie },
    ],
  },
  {
    label: "Planning",
    items: [
      { label: "Investments", href: "/investments", icon: ChartNoAxesCombined },
      { label: "Projections", href: "/projections", icon: Waypoints },
      { label: "Insights", href: "/insights", icon: Lightbulb },
    ],
  },
];
