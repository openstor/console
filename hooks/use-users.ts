"use client"

import { useCallback } from "react"
import { useAdminOptional } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"
import { buildListUserServiceAccountsRequest, createUserServiceAccount } from "@/lib/user-service-account-api"

interface AdminUserInfo {
  secretKey?: string
  policyName?: string
  status?: string
  memberOf?: string[]
  updatedAt?: string
}

export function useUsers() {
  const admin = useAdminOptional()

  const listUsers = useCallback(async () => {
    if (!admin) return null
    const users = await admin.getEncryptedJson<Record<string, AdminUserInfo>>(ADMIN_V3_ENDPOINTS.listUsers)
    const sanitized: Record<string, AdminUserInfo> = {}
    for (const [accessKey, info] of Object.entries(users ?? {})) {
      const safe = { ...(info ?? {}) }
      delete safe.secretKey
      sanitized[accessKey] = safe
    }
    return sanitized
  }, [admin])

  const createUser = useCallback(
    async (data: Record<string, unknown>, options?: { suppress403Redirect?: boolean; createOnly?: boolean }) => {
      if (!admin) return null
      const { accessKey, secretKey, status } = data
      return admin.putEncryptedJson(
        ADMIN_V3_ENDPOINTS.addUser,
        { secretKey, status: typeof status === "string" ? status : "enabled" },
        {
          params: {
            accessKey: String(accessKey ?? ""),
            ...(options?.createOnly ? { createOnly: "true" } : {}),
          },
          suppress403Redirect: options?.suppress403Redirect,
        },
      )
    },
    [admin],
  )

  const getUser = useCallback(
    async (name: string) => {
      if (!admin) return null
      return admin.getJson(ADMIN_V3_ENDPOINTS.userInfo, { params: { accessKey: name } })
    },
    [admin],
  )

  const changeUserStatus = useCallback(
    async (name: string, data: { status: string }) => {
      if (!admin) return null
      return admin.putJson(ADMIN_V3_ENDPOINTS.setUserStatus, {}, { params: { accessKey: name, status: data.status } })
    },
    [admin],
  )

  const deleteUser = useCallback(
    async (name: string) => {
      if (!admin) return null
      return admin.deleteJson(ADMIN_V3_ENDPOINTS.removeUser, { params: { accessKey: name } })
    },
    [admin],
  )

  const listAllUserServiceAccounts = useCallback(
    async (name: string) => {
      if (!admin) return null
      const request = buildListUserServiceAccountsRequest(name)
      const response = await admin.getEncryptedJson<{ accounts?: string[] }>(request.url, { params: request.params })
      const accessKeys = response?.accounts ?? []
      const accounts = await Promise.all(
        accessKeys.map(async (accessKey) => {
          try {
            const info = await admin.getEncryptedJson<{
              parentUser?: string
              accountStatus?: string
              impliedPolicy?: boolean
              policy?: string
            }>(ADMIN_V3_ENDPOINTS.infoServiceAccount, { params: { accessKey } })
            return {
              accessKey,
              accountStatus: info.accountStatus ?? "on",
              impliedPolicy: info.impliedPolicy,
              policy: info.policy,
            }
          } catch {
            return { accessKey, accountStatus: "on" }
          }
        }),
      )
      return { accounts }
    },
    [admin],
  )

  const createAUserServiceAccount = useCallback(
    async (name: string, data: Record<string, unknown>) => {
      if (!admin) return null
      return createUserServiceAccount(admin, name, data)
    },
    [admin],
  )

  return {
    listUsers,
    createUser,
    getUser,
    deleteUser,
    changeUserStatus,
    listAllUserServiceAccounts,
    createAUserServiceAccount,
  }
}
