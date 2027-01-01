export type ConsoleScope = string

export const CONSOLE_SCOPES = {
  CONSOLE_ADMIN: "consoleAdmin",
  VIEW_BROWSER: "console:Browser",
  VIEW_ACCESS_KEYS: "console:AccessKeys",
  VIEW_POLICIES: "console:Policies",
  VIEW_USERS: "console:Users",
  VIEW_USER_GROUPS: "console:UserGroups",
  VIEW_PERFORMANCE: "console:Performance",
  VIEW_BUCKET_LIFECYCLE: "console:BucketLifecycle",
  VIEW_OIDC_SETTINGS: "console:OIDCSettings",
  VIEW_SETTINGS: "console:Settings",
} as const

export const PAGE_PERMISSIONS: Record<string, ConsoleScope[]> = {
  "/browser": [CONSOLE_SCOPES.VIEW_BROWSER],
  "/buckets": [CONSOLE_SCOPES.VIEW_BROWSER],
  "/access-keys": [CONSOLE_SCOPES.VIEW_ACCESS_KEYS],
  "/policies": [CONSOLE_SCOPES.VIEW_POLICIES],
  "/users": [CONSOLE_SCOPES.VIEW_USERS],
  "/user-groups": [CONSOLE_SCOPES.VIEW_USER_GROUPS],
  "/lifecycle": [CONSOLE_SCOPES.VIEW_BUCKET_LIFECYCLE],
  "/oidc": [CONSOLE_SCOPES.VIEW_OIDC_SETTINGS],
  "/status": [CONSOLE_SCOPES.VIEW_PERFORMANCE],
  "/settings": [CONSOLE_SCOPES.VIEW_SETTINGS],
}
