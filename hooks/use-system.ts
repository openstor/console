"use client"

import { useCallback } from "react"
import { useAdmin } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"

export function useSystem() {
  const admin = useAdmin()

  const getSystemInfo = useCallback(
    async (signal?: AbortSignal, options?: { suppress403Redirect?: boolean; includeInventory?: boolean }) => {
      return admin.getJson<Record<string, unknown>>(ADMIN_V3_ENDPOINTS.info, {
        ...(options?.includeInventory ? { params: { include: "inventory" } } : {}),
        ...(signal ? { signal } : {}),
        ...(options?.suppress403Redirect ? { suppress403Redirect: true } : {}),
      })
    },
    [admin],
  )

  const getStorageInfo = useCallback(
    async (signal?: AbortSignal) =>
      admin.getJson<Record<string, unknown>>(ADMIN_V3_ENDPOINTS.storageinfo, {
        suppress403Redirect: true,
        signal,
      }),
    [admin],
  )

  const getDataUsageInfo = useCallback(
    async (signal?: AbortSignal) =>
      admin.getJson<Record<string, unknown>>(ADMIN_V3_ENDPOINTS.datausageinfo, {
        suppress403Redirect: true,
        signal,
      }),
    [admin],
  )

  return { getSystemInfo, getStorageInfo, getDataUsageInfo }
}
