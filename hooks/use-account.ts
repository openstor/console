"use client"

import { useCallback } from "react"
import { useAdminOptional } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"

export type CredentialsSource = "env" | "iam"
export type IdentityType = "root" | "iam" | "oidc" | "sts" | "service-account"

export interface AccountInfo {
  access_key: string
  username?: string
  email?: string
  display_name?: string
  picture?: string
  identity_type: IdentityType
  session_access_key?: string
  is_admin: boolean
  status: string
  member_of: string[]
  policies: string[]
  credentials_source: CredentialsSource
  policy?: Record<string, unknown>
  buckets?: Array<Record<string, unknown>>
}

function policyAllowsAdmin(policy: Record<string, unknown> | undefined): boolean {
  if (!policy) return false
  const statements = Array.isArray(policy.Statement) ? policy.Statement : []
  return statements.some((statement) => {
    if (!statement || typeof statement !== "object") return false
    const record = statement as Record<string, unknown>
    if (record.Effect === "Deny") return false
    const actions = Array.isArray(record.Action)
      ? record.Action
      : typeof record.Action === "string"
        ? [record.Action]
        : []
    return actions.some((action) => action === "admin:*" || action === "consoleAdmin" || action === "*")
  })
}

export function mapKind(kind: string | undefined): IdentityType {
  if (kind === "root") return "root"
  if (kind === "service") return "service-account"
  if (kind === "oidc") return "oidc"
  if (kind === "sts") return "sts"
  return "iam"
}

export function useAccount() {
  const admin = useAdminOptional()

  const getAccountInfo = useCallback(async (): Promise<AccountInfo | null> => {
    if (!admin) return null
    const [account, self] = await Promise.all([
      admin.getJson<Record<string, unknown>>(ADMIN_V3_ENDPOINTS.accountInfo, { suppress403Redirect: true }),
      admin.getJson<{ kind?: string; status?: string }>(ADMIN_V3_ENDPOINTS.selfCredentials, {
        suppress403Redirect: true,
      }),
    ])
    const rawPolicy = account?.Policy ?? account?.policy
    const policy =
      rawPolicy && typeof rawPolicy === "object" && !Array.isArray(rawPolicy)
        ? (rawPolicy as Record<string, unknown>)
        : undefined
    const kind = self?.kind ?? "iam"
    const identityType = mapKind(kind)
    const isRoot = identityType === "root"
    const isAdmin = isRoot || policyAllowsAdmin(policy)
    const accountName =
      (typeof account?.AccountName === "string" ? account.AccountName : undefined) ??
      (typeof account?.accountName === "string" ? account.accountName : undefined) ??
      ""
    return {
      access_key: accountName,
      username: accountName,
      identity_type: identityType,
      is_admin: isAdmin,
      status: self?.status ?? "enabled",
      member_of: [],
      policies: [],
      credentials_source: "iam",
      policy,
      buckets: Array.isArray(account?.Buckets)
        ? (account.Buckets as Array<Record<string, unknown>>)
        : Array.isArray(account?.buckets)
          ? (account.buckets as Array<Record<string, unknown>>)
          : [],
    }
  }, [admin])

  return { getAccountInfo }
}
