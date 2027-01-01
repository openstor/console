import type { OidcProvider } from "@/types/config"
import { isSafeRedirectPath } from "@/lib/routes"

export interface OidcCallbackCredentials {
  accessKey: string
  secretKey: string
  sessionToken: string
  expiration: string
  redirect: string
}

const OIDC_BROWSER_PREFIX = "/openstor/console/api/oidc"

export function normalizeOidcProviders(value: unknown): OidcProvider[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return []
    const record = item as Record<string, unknown>
    const providerId = typeof record.provider_id === "string" ? record.provider_id : ""
    if (!providerId) return []
    const displayName =
      typeof record.display_name === "string" && record.display_name ? record.display_name : providerId
    return [{ provider_id: providerId, display_name: displayName }]
  })
}

export function getOidcProvidersFromConfig(config: { capabilities?: Record<string, unknown> }): OidcProvider[] {
  return normalizeOidcProviders(config.capabilities?.oidcProviders)
}

export function buildOidcLoginUrl(managementOrigin: string, providerId: string, redirectAfter?: string): string {
  const base = managementOrigin.replace(/\/$/, "")
  let url = `${base}${OIDC_BROWSER_PREFIX}/authorize/${encodeURIComponent(providerId)}`
  if (redirectAfter) url += `?redirect_after=${encodeURIComponent(redirectAfter)}`
  return url
}

export function initiateOidcLogin(managementOrigin: string, providerId: string, redirectAfter?: string): void {
  window.location.href = buildOidcLoginUrl(managementOrigin, providerId, redirectAfter)
}

export function parseOidcCallbackHash(hash: string): OidcCallbackCredentials | null {
  const cleaned = hash.replace(/^#\/?/, "")
  if (!cleaned) return null
  const params = new URLSearchParams(cleaned)
  const accessKey = params.get("accessKey") ?? params.get("accessKeyId")
  const secretKey = params.get("secretKey") ?? params.get("secretAccessKey")
  const sessionToken = params.get("sessionToken")
  const expiration = params.get("expiration") ?? ""
  if (!accessKey || !secretKey || !sessionToken || !expiration) return null
  return {
    accessKey,
    secretKey,
    sessionToken,
    expiration,
    redirect: isSafeRedirectPath(params.get("redirect") ?? "", "/"),
  }
}

interface FragmentLocation {
  hash: string
  pathname: string
  search: string
  history: { replaceState(data: unknown, unused: string, url?: string | URL | null): void }
}

/**
 * Consume the one-time OIDC fragment and clear it from browser history before
 * returning credentials to memory/sessionStorage.
 */
export function consumeOidcCallbackFragment(location: FragmentLocation): OidcCallbackCredentials | null {
  const hash = location.hash
  location.history.replaceState(null, "", `${location.pathname}${location.search}`)
  return parseOidcCallbackHash(hash)
}
