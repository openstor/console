"use client"

import { createContext, useContext, useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react"
import {
  hasConsoleScopes,
  hasConsolePermission,
  hasConsoleActionPotential,
  type ConsolePolicy,
} from "@/lib/console-policy-parser"
import {
  hasConsoleCapability,
  isForceCleanupTarget,
  capabilityCheckGroups,
  capabilityDecision,
  type CapabilityCheck,
  type ConsoleCapability,
} from "@/lib/permission-capabilities"
import {
  EffectivePermissionClient,
  type ActionPermissionCheck,
  type PermissionServiceStatus,
} from "@/lib/effective-permissions"
import type { PermissionResourceContext } from "@/lib/permission-resources"
import { CONSOLE_SCOPES, PAGE_PERMISSIONS } from "@/lib/console-permissions"
import { scheduleMicrotask } from "@/lib/schedule-microtask"
import { useAuth } from "@/contexts/auth-context"
import { useApiOptional } from "@/contexts/api-context"

interface PermissionsContextValue {
  userPolicy: ConsolePolicy | null
  userInfo: Record<string, unknown> | null
  isLoading: boolean
  hasResolvedAdmin: boolean
  hasFetchedPolicy: boolean
  fetchUserPolicy: () => Promise<void>
  hasPermission: (action: string | string[], matchAll?: boolean) => boolean
  canCapability: (capability: ConsoleCapability, context?: PermissionResourceContext) => boolean
  mayCapability: (capability: ConsoleCapability, context?: PermissionResourceContext) => boolean
  checkCapability: (capability: ConsoleCapability, context?: PermissionResourceContext) => Promise<boolean>
  canAction: (action: string, context?: PermissionResourceContext) => boolean
  checkAction: (action: string, context?: PermissionResourceContext) => Promise<boolean>
  loadAction: (check: ActionPermissionCheck) => Promise<void>
  registerActionChecks: (checks: ActionPermissionCheck[]) => () => void
  hasPendingChecks: (path?: string) => boolean
  permissionServiceStatus: PermissionServiceStatus
  retryPermissions: () => void
  permissionVersion: number
  canAccessPath: (path: string) => boolean
  isAdmin: boolean
}

const PermissionsContext = createContext<PermissionsContextValue | null>(null)

function bucketRouteCheck(path: string): ActionPermissionCheck | null {
  const pathname = path.split(/[?#]/, 1)[0]
  const route = pathname.split("/")[1]
  if (!["browser", "buckets", "lifecycle"].includes(route)) return null
  const params = new URLSearchParams(path.split("?")[1]?.split("#")[0])
  const scoped = pathname.match(/^\/(browser|buckets|lifecycle)\/([^/?#]+)/)
  let bucket: string
  try {
    bucket = scoped ? decodeURIComponent(scoped[2]) : (params.get("bucket") ?? "")
  } catch {
    return null
  }
  if (!bucket) return null
  const objectPath = params.get("key") ?? ""
  if (route === "browser" && objectPath && !objectPath.endsWith("/"))
    return { action: "s3:GetObject", context: { bucket, objectKey: objectPath } }
  const action =
    route === "lifecycle" ? "s3:GetBucketLifecycle" : route === "buckets" ? "s3:GetBucketLocation" : "s3:ListBucket"
  return { action, context: { bucket, ...(route === "browser" && { prefix: objectPath }) } }
}

function normalizePolicyField(value: unknown): string[] | undefined {
  if (typeof value === "string") return [value]
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string")
  return undefined
}

function normalizeAccountPolicy(info: Record<string, unknown>): ConsolePolicy | null {
  const raw = info.Policy ?? info.policy
  if (!raw) return null
  let document: unknown = raw
  if (typeof raw === "string") {
    try {
      document = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!document || typeof document !== "object" || Array.isArray(document)) return null
  const record = document as Record<string, unknown>
  const statements = Array.isArray(record.Statement) ? record.Statement : []
  const normalized = statements.flatMap((statement) => {
    if (!statement || typeof statement !== "object") return []
    const item = statement as Record<string, unknown>
    const effect = item.Effect === "Deny" ? "Deny" : "Allow"
    const action = normalizePolicyField(item.Action)
    const resource = normalizePolicyField(item.Resource)
    return [
      {
        Effect: effect as "Allow" | "Deny",
        ...(action ? { Action: action } : {}),
        ...(resource ? { Resource: resource } : {}),
        ...(item.Condition && typeof item.Condition === "object"
          ? { Condition: item.Condition as Record<string, unknown> }
          : {}),
      },
    ]
  })
  return { Version: typeof record.Version === "string" ? record.Version : "2012-10-17", Statement: normalized }
}

function hasAdminWildcard(policy: ConsolePolicy | null): boolean {
  if (!policy) return false
  return policy.Statement.some(
    (statement) =>
      statement.Effect === "Allow" &&
      (statement.Action ?? []).some((action) => action === "admin:*" || action === "*" || action === "consoleAdmin"),
  )
}

function normalizeAccountInfo(
  info: Record<string, unknown>,
  fallbackAccessKey?: string,
): { accountInfo: Record<string, unknown>; policy: ConsolePolicy | null } {
  const policy = normalizeAccountPolicy(info)
  const accountName =
    (typeof info.AccountName === "string" && info.AccountName.trim() ? info.AccountName : undefined) ??
    (typeof info.accountName === "string" && info.accountName.trim() ? info.accountName : undefined) ??
    (typeof info.account_name === "string" && info.account_name.trim() ? info.account_name : undefined) ??
    (fallbackAccessKey?.trim() || "")
  const rawBuckets = "Buckets" in info ? info.Buckets : info.buckets
  const buckets = Array.isArray(rawBuckets) ? rawBuckets : rawBuckets === null ? [] : undefined
  return {
    policy,
    accountInfo: {
      ...info,
      account_name: accountName,
      policy: policy ?? undefined,
      ...(buckets !== undefined ? { buckets } : {}),
    },
  }
}

export function PermissionsProvider({ children }: { children: React.ReactNode }) {
  const api = useApiOptional()
  const { session, isAdmin, isAuthenticated, credentials, setIsAdmin } = useAuth()
  const accessKeyId = credentials?.AccessKeyId
  const isRootSession = session?.kind === "root"
  const isUnclassifiedSession = session?.kind === "unclassified"

  const [userPolicy, setUserPolicy] = useState<ConsolePolicy | null>(null)
  const [userInfo, setUserInfo] = useState<Record<string, unknown> | null>(null)
  const [isOwner, setIsOwner] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [hasResolvedAdmin, setHasResolvedAdmin] = useState(false)
  const [hasFetchedPolicy, setHasFetchedPolicy] = useState(false)
  const requestEpochRef = useRef(0)
  const userPolicyRequestRef = useRef(0)
  const [permissionRevision, setPermissionRevision] = useState(0)
  const permissionClient = useMemo(() => {
    // OpenStor Admin v3 has no separate permission evaluation endpoint. Use the
    // policy document returned by /accountinfo and local policy parsing.
    return new EffectivePermissionClient(null, () => setPermissionRevision((revision) => revision + 1))
  }, [])
  const activePermissionClient = useRef(permissionClient)
  const legacyPolicy = useRef({ client: permissionClient, userPolicy, isAdmin, isOwner })
  useLayoutEffect(() => {
    activePermissionClient.current = permissionClient
    permissionClient.activate()
    return () => permissionClient.dispose()
  }, [permissionClient])
  useLayoutEffect(() => {
    legacyPolicy.current = { client: permissionClient, userPolicy, isAdmin, isOwner }
  }, [permissionClient, userPolicy, isAdmin, isOwner])

  useEffect(() => {
    requestEpochRef.current += 1
    setUserInfo(null)
    setUserPolicy(null)
    setIsOwner(false)
    setIsLoading(false)
    setHasResolvedAdmin(false)
    setHasFetchedPolicy(false)
    if (isAuthenticated) {
      setIsAdmin(false)
    }
  }, [
    api,
    credentials?.AccessKeyId,
    credentials?.SecretAccessKey,
    credentials?.SessionToken,
    isAuthenticated,
    setIsAdmin,
  ])

  const fetchAdminStatus = useCallback(async () => {
    if (!api) return
    const requestEpoch = requestEpochRef.current
    try {
      const info = (await api.get("/accountinfo", { suppress403Redirect: true })) as Record<string, unknown>
      if (requestEpoch !== requestEpochRef.current) return
      const { accountInfo, policy } = normalizeAccountInfo(info, accessKeyId)
      const admin = !isUnclassifiedSession && (isRootSession || hasAdminWildcard(policy))
      setIsAdmin(admin)
      setUserInfo(accountInfo)
      setUserPolicy(policy)
      setIsOwner(isRootSession)
      permissionClient.invalidate()
      setHasFetchedPolicy(true)
    } catch (e) {
      if (requestEpoch !== requestEpochRef.current) return
      console.error("Failed to resolve admin status", e)
      setIsAdmin(false)
      setIsOwner(false)
    } finally {
      if (requestEpoch === requestEpochRef.current) setHasResolvedAdmin(true)
    }
  }, [api, accessKeyId, isRootSession, isUnclassifiedSession, permissionClient, setIsAdmin])

  const fetchUserPolicy = useCallback(async () => {
    if (!api) return
    const requestEpoch = requestEpochRef.current
    const requestId = userPolicyRequestRef.current + 1
    userPolicyRequestRef.current = requestId
    const isCurrentRequest = () =>
      requestEpoch === requestEpochRef.current && requestId === userPolicyRequestRef.current
    setIsLoading(true)
    try {
      const info = (await api.get("/accountinfo", { suppress403Redirect: true })) as Record<string, unknown>
      if (!isCurrentRequest()) return
      const { accountInfo, policy } = normalizeAccountInfo(info, accessKeyId)
      setUserInfo(accountInfo)
      setUserPolicy(policy)
      setIsOwner(isRootSession)
      permissionClient.invalidate()
    } catch (e) {
      if (!isCurrentRequest()) return
      console.error("Failed to fetch user policy", e)
      setUserInfo(null)
      setUserPolicy(null)
      setIsOwner(isRootSession)
      permissionClient.invalidate()
    } finally {
      if (isCurrentRequest()) {
        setIsLoading(false)
        setHasFetchedPolicy(true)
      }
    }
  }, [api, accessKeyId, isRootSession, permissionClient])

  const loadAction = useCallback(
    async (check: ActionPermissionCheck) => {
      await permissionClient.load(check)
    },
    [permissionClient],
  )
  const registerActionChecks = useCallback(
    (checks: ActionPermissionCheck[]) => {
      const release = permissionClient.pin(checks)
      for (const check of checks) void permissionClient.load(check)
      return release
    },
    [permissionClient],
  )

  const hasPendingChecks = useCallback(
    (path?: string) => {
      const check = path ? bucketRouteCheck(path) : null
      if (!path) return permissionClient.hasPending()
      if (!check) return false
      const upload =
        check.action === "s3:ListBucket"
          ? { action: "s3:PutObject", context: { bucket: check.context?.bucket, authType: "REST-HEADER" as const } }
          : null
      return permissionClient.hasPending(check) || Boolean(upload && permissionClient.hasPending(upload))
    },
    [permissionClient],
  )
  const retryPermissions = useCallback(() => permissionClient.invalidate(), [permissionClient])

  const legacyAction = useCallback(
    (action: string, context: PermissionResourceContext = {}) => {
      if (activePermissionClient.current !== permissionClient) return false
      const snapshot = legacyPolicy.current
      if (snapshot.client !== permissionClient) return false
      if (snapshot.isAdmin) return true
      const resource = context.keyId
        ? context.keyId
        : context.bucket
          ? `arn:aws:s3:::${context.bucket}${context.objectKey ? `/${context.objectKey}` : ""}`
          : "*"
      return hasConsolePermission(snapshot.userPolicy ?? undefined, action, resource)
    },
    [permissionClient],
  )

  const canAction = useCallback(
    (action: string, context: PermissionResourceContext = {}) => {
      const check = { action, context }
      // Registration is deduplicated and deferred; no React state is changed during rendering.
      void permissionClient.load(check)
      if (permissionClient.status === "unsupported") {
        if (!isAuthenticated) return false
        if (isAdmin) return true
        const resource =
          context.keyId ??
          (context.bucket ? `arn:aws:s3:::${context.bucket}${context.objectKey ? `/${context.objectKey}` : ""}` : "*")
        return hasConsolePermission(userPolicy ?? undefined, action, resource)
      }
      return permissionClient.peek(check)?.decision === "allowed"
    },
    [isAuthenticated, isAdmin, userPolicy, permissionClient],
  )

  const checkAction = useCallback(
    async (action: string, context: PermissionResourceContext = {}) => {
      if (activePermissionClient.current !== permissionClient) return false
      const result = await permissionClient.load({ action, context }, true)
      if (activePermissionClient.current !== permissionClient) return false
      return permissionClient.status === "unsupported" ? legacyAction(action, context) : result.decision === "allowed"
    },
    [legacyAction, permissionClient],
  )

  const hasPermission = useCallback(
    (action: string | string[], matchAll: boolean = true) => {
      const actions = Array.isArray(action) ? action : [action]
      const allowed = (item: string) =>
        item.startsWith("console:") || item === CONSOLE_SCOPES.CONSOLE_ADMIN
          ? isAdmin || hasConsoleScopes(userPolicy ?? undefined, [item])
          : canAction(item)
      return matchAll ? actions.every(allowed) : actions.some(allowed)
    },
    [isAdmin, userPolicy, canAction],
  )

  const canCapability = useCallback(
    (capability: ConsoleCapability, context: PermissionResourceContext = {}) => {
      if (capability === "objects.forceCleanup" && !isForceCleanupTarget(context)) return false
      const groups = capabilityCheckGroups(capability, context)
      for (const { checks } of groups) for (const check of checks) void permissionClient.load(check)
      if (permissionClient.status === "unsupported") {
        if (capability === "objects.forceCleanup")
          return isOwner || hasConsoleCapability(userPolicy, capability, context)
        return isAdmin || hasConsoleCapability(userPolicy, capability, context)
      }
      return capabilityDecision(groups, (check) => permissionClient.peek(check)) === "allowed"
    },
    [isAdmin, isOwner, userPolicy, permissionClient],
  )

  const mayCapability = useCallback(
    (capability: ConsoleCapability, context: PermissionResourceContext = {}) => {
      if (capability === "objects.forceCleanup" && !isForceCleanupTarget(context)) return false
      const groups = capabilityCheckGroups(capability, context)
      for (const { checks } of groups) for (const check of checks) void permissionClient.load(check)
      if (permissionClient.status === "unsupported")
        return (
          isAdmin ||
          groups.every(({ checks, mode }) =>
            mode === "any"
              ? checks.some(({ action }) => hasConsoleActionPotential(userPolicy, action))
              : checks.every(({ action }) => hasConsoleActionPotential(userPolicy, action)),
          )
        )
      return groups.every(({ checks, mode }) => {
        const possible = (check: ActionPermissionCheck) => {
          const result = permissionClient.peek(check)
          return result?.decision === "allowed" || (result?.decision === "unknown" && result.potential === true)
        }
        return mode === "any" ? checks.some(possible) : checks.every(possible)
      })
    },
    [isAdmin, userPolicy, permissionClient],
  )

  const checkCapability = useCallback(
    async (capability: ConsoleCapability, context: PermissionResourceContext = {}) => {
      if (activePermissionClient.current !== permissionClient) return false
      if (capability === "objects.forceCleanup" && !isForceCleanupTarget(context)) return false
      const groups = capabilityCheckGroups(capability, context)
      const checks = groups.flatMap((group) => group.checks)
      const results = await Promise.all(checks.map((check) => permissionClient.load(check, true)))
      if (activePermissionClient.current !== permissionClient) return false
      if (permissionClient.status === "unsupported") {
        const snapshot = legacyPolicy.current
        if (snapshot.client !== permissionClient) return false
        if (capability === "bucket.create") {
          return snapshot.isAdmin || hasConsoleActionPotential(snapshot.userPolicy, "s3:CreateBucket")
        }
        if (capability === "objects.forceCleanup")
          return snapshot.isOwner || hasConsoleCapability(snapshot.userPolicy, capability, context)
        return snapshot.isAdmin || hasConsoleCapability(snapshot.userPolicy, capability, context)
      }
      const byCheck = new Map(checks.map((check, index) => [JSON.stringify(check), results[index]]))
      return capabilityDecision(groups, (check) => byCheck.get(JSON.stringify(check))) === "allowed"
    },
    [permissionClient],
  )

  const canAccessPath = useCallback(
    (path: string) => {
      if (isAdmin) return true

      const pathname = path.split(/[?#]/, 1)[0]

      let requiredScopes = PAGE_PERMISSIONS[pathname]
      if (!requiredScopes) {
        const match = Object.keys(PAGE_PERMISSIONS).find((key) => pathname.startsWith(key))
        if (match) {
          requiredScopes = PAGE_PERMISSIONS[match]
        }
      }

      if (!requiredScopes) return true

      if (hasPermission(requiredScopes)) return true
      if (permissionClient.status === "unsupported") return false
      // Bucket-policy-only callers may have no matching identity-policy scope.
      // Query the bucket from the route rather than treating a global wildcard as a resource.
      const check = bucketRouteCheck(path)
      if (!check) return false
      const readable = canAction(check.action, check.context)
      const writable =
        check.action === "s3:ListBucket" && mayCapability("objects.upload", { bucket: check.context?.bucket })
      return readable || writable
    },
    [isAdmin, hasPermission, permissionClient, canAction, mayCapability],
  )

  useEffect(() => {
    let cancelled = false
    if (api && isAuthenticated && !hasResolvedAdmin) {
      scheduleMicrotask(() => {
        if (!cancelled) void fetchAdminStatus()
      })
    }

    return () => {
      cancelled = true
    }
  }, [api, isAuthenticated, hasResolvedAdmin, fetchAdminStatus])

  useEffect(() => {
    if (api && isAuthenticated && hasResolvedAdmin && !hasFetchedPolicy && !isLoading) {
      fetchUserPolicy()
    }
  }, [api, isAuthenticated, hasResolvedAdmin, hasFetchedPolicy, isLoading, fetchUserPolicy])

  const value = useMemo(
    () => ({
      userPolicy,
      userInfo,
      isLoading,
      hasResolvedAdmin,
      hasFetchedPolicy,
      fetchUserPolicy,
      hasPermission,
      canCapability,
      mayCapability,
      checkCapability,
      canAction,
      checkAction,
      loadAction,
      registerActionChecks,
      hasPendingChecks,
      permissionServiceStatus: permissionClient.status,
      retryPermissions,
      permissionVersion: permissionRevision,
      canAccessPath,
      isAdmin,
    }),
    [
      userPolicy,
      userInfo,
      isLoading,
      hasResolvedAdmin,
      hasFetchedPolicy,
      fetchUserPolicy,
      hasPermission,
      canCapability,
      mayCapability,
      checkCapability,
      canAction,
      checkAction,
      loadAction,
      registerActionChecks,
      hasPendingChecks,
      retryPermissions,
      permissionRevision,
      permissionClient.status,
      canAccessPath,
      isAdmin,
    ],
  )

  return <PermissionsContext.Provider value={value}>{children}</PermissionsContext.Provider>
}

export function useActionChecks(checks: ActionPermissionCheck[]): void {
  const { registerActionChecks } = usePermissions()
  const serialized = JSON.stringify(checks)
  useEffect(() => {
    const entries = JSON.parse(serialized) as ActionPermissionCheck[]
    return registerActionChecks(entries)
  }, [registerActionChecks, serialized])
}

export function useCapabilityChecks(checks: CapabilityCheck[]): void {
  const actions = checks.flatMap(({ capability, context }) =>
    capabilityCheckGroups(capability, context).flatMap((group) => group.checks),
  )
  useActionChecks(actions)
}

export function usePermissions() {
  const ctx = useContext(PermissionsContext)
  if (!ctx) {
    throw new Error("usePermissions must be used within PermissionsProvider")
  }
  return ctx
}
