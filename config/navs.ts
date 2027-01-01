import type { NavItem } from "@/types/app-config"

// icons: https://icones.js.org/collection/ri
export default [
  {
    label: "Data Management",
    type: "divider",
  },
  {
    key: "buckets",
    label: "Buckets",
    to: "/browser",
    icon: "ri:box-3-line",
  },
  {
    label: "Lifecycle",
    to: "/lifecycle",
    icon: "ri:time-line",
  },
  {
    label: "Identity",
    type: "divider",
  },
  {
    label: "Access Keys",
    to: "/access-keys",
    icon: "ri:door-lock-line",
  },
  {
    label: "Policies",
    to: "/policies",
    icon: "ri:shield-check-line",
  },
  {
    label: "User Groups",
    to: "/user-groups",
    icon: "ri:group-line",
  },
  {
    label: "Users",
    to: "/users",
    icon: "ri:file-user-line",
  },
  {
    label: "OIDC Settings",
    to: "/oidc",
    icon: "ri:fingerprint-line",
  },
  {
    label: "Operations",
    type: "divider",
  },
  {
    label: "Running Status",
    to: "/status",
    icon: "ri:bar-chart-box-line",
  },
  {
    label: "Administration",
    type: "divider",
  },
  {
    label: "System Setting",
    to: "/settings",
    icon: "ri:settings-line",
  },
] as NavItem[]

export const footerNavs: NavItem[] = []
