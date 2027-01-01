"use client"

import { useCallback } from "react"
import { useAdmin } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"
import {
  createServiceAccount as createServiceAccountRequest,
  updateServiceAccount as updateServiceAccountRequest,
} from "@/lib/service-account-api"

export function useAccessKeys() {
  const admin = useAdmin()

  const listUserServiceAccounts = useCallback(
    async (params: Record<string, string> = {}) => {
      const response = await admin.getEncryptedJson<{ accounts?: string[] }>(ADMIN_V3_ENDPOINTS.listServiceAccounts, {
        params,
      })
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

  const createServiceAccount = useCallback(
    async (data: Record<string, unknown>) => ({
      credentials: await createServiceAccountRequest(admin, data),
    }),
    [admin],
  )

  const getServiceAccount = useCallback(
    async (name: string) => {
      return admin.getEncryptedJson<{
        parentUser?: string
        accountStatus?: string
        impliedPolicy?: boolean
        policy?: string
      }>(ADMIN_V3_ENDPOINTS.infoServiceAccount, { params: { accessKey: name } })
    },
    [admin],
  )

  const updateServiceAccount = useCallback(
    (name: string, data: Record<string, unknown>) => updateServiceAccountRequest(admin, name, data),
    [admin],
  )

  const deleteServiceAccount = useCallback(
    async (name: string) => {
      return admin.deleteJson(ADMIN_V3_ENDPOINTS.deleteServiceAccount, { params: { accessKey: name } })
    },
    [admin],
  )

  return {
    listUserServiceAccounts,
    createServiceAccount,
    deleteServiceAccount,
    updateServiceAccount,
    getServiceAccount,
  }
}
