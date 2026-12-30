import {
  PanelsTopLeft,
  FolderClosed,
  Users,
  FileText,
  CircleCheck,
  FolderSymlink,
  ChartNoAxesColumn,
  FileChartColumn,
  Settings,
} from "lucide-react";
export const sections = [
  ["Dashboard", "dashboard", PanelsTopLeft],
  ["Projects", "projects", FolderClosed],
  ["Clients", "clients", Users],
  ["Scope Agreements", "scope", FileText],
  ["Approvals", "approvals", CircleCheck],
  ["Change Orders", "orders", FolderSymlink],
  ["Revenue", "revenue", ChartNoAxesColumn],
  ["Reports", "reports", FileChartColumn],
  ["Team", "team", Users],
  ["Settings", "settings", Settings],
] as const;
export const metrics = [
  "Active Projects",
  "Pending Approvals",
  "Open Change Orders",
  "Total Project Value",
];
