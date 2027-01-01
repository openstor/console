"use client"

import { useCallback } from "react"
import { useAdmin } from "@/contexts/api-context"
import { ADMIN_V3_ENDPOINTS } from "@/lib/admin-v3-client"

export function useOidcConfig() {
  const admin = useAdmin()

  const getOidcConfig = useCallback(async () => {
    const text = await admin.getEncryptedText(ADMIN_V3_ENDPOINTS.getConfigKV, {
      params: { key: "identity_openid" },
    })
    return {
      text,
      provider_id: "identity_openid",
      display_name: "OIDC",
      config: text,
    }
  }, [admin])

  const saveOidcConfig = useCallback(
    async (payload: { config: string }) => {
      await admin.putEncryptedText(ADMIN_V3_ENDPOINTS.setConfigKV, payload.config)
      return { success: true }
    },
    [admin],
  )

  return { getOidcConfig, saveOidcConfig }
}
