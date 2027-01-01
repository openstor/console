export const RUNTIME_CONFIG_PATH = "/openstor/console/runtime-config.json"
export const DEFAULT_SESSION_DURATION_SECONDS = 3600
export const MIN_SESSION_DURATION_SECONDS = 900
export const MAX_SESSION_DURATION_SECONDS = 43200
export const CONSOLE_BASE_PATH = "/openstor/console"
export const ADMIN_V3_BASE_PATH = "/openstor/admin/v3"

export interface OidcProviderDescriptor {
  provider_id: string
  display_name: string
}

export interface RuntimeConfigCapabilities {
  fs?: boolean
  erasure?: boolean
  conditionalWrites?: boolean
  distributedErasure?: boolean
  oidcProviders?: OidcProviderDescriptor[]
  [key: string]: unknown
}

export interface RuntimeConfig {
  adminUrl: string
  s3Url: string
  stsUrl: string
  sessionDurationSeconds: number
  deploymentId: string
  region: string
  version: string
  capabilities: RuntimeConfigCapabilities
}

export interface EndpointValidationResult {
  valid: boolean
  errors: string[]
}

const LOOPBACK_IPV4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

export function isLiteralLoopbackHost(hostname: string): boolean {
  const host = hostname
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
  if (host === "::1") return true
  const ipv4 = LOOPBACK_IPV4.exec(host)
  if (!ipv4) return false
  return ipv4.slice(1).every((part) => Number(part) >= 0 && Number(part) <= 255)
}

function parsePublicOrigin(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim()) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    if (url.username || url.password || url.search || url.hash) return null
    if (url.pathname !== "/") return null
    return url.origin
  } catch {
    return null
  }
}

function normalizeSessionDuration(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value)) return DEFAULT_SESSION_DURATION_SECONDS
  if (value < MIN_SESSION_DURATION_SECONDS || value > MAX_SESSION_DURATION_SECONDS) {
    return DEFAULT_SESSION_DURATION_SECONDS
  }
  return value
}

function normalizeCapabilities(value: unknown): RuntimeConfigCapabilities {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {}
  const capabilities = { ...(value as Record<string, unknown>) }
  const rawProviders = capabilities.oidcProviders ?? capabilities.oidc_providers
  if (Array.isArray(rawProviders)) {
    capabilities.oidcProviders = rawProviders.flatMap((item) => {
      if (!item || typeof item !== "object") return []
      const record = item as Record<string, unknown>
      const providerId = typeof record.provider_id === "string" ? record.provider_id : ""
      const displayName = typeof record.display_name === "string" ? record.display_name : providerId
      return providerId ? [{ provider_id: providerId, display_name: displayName || providerId }] : []
    })
  } else {
    delete capabilities.oidcProviders
  }
  delete capabilities.oidc_providers
  return capabilities as RuntimeConfigCapabilities
}

/**
 * Parse the public runtime bootstrap document. Missing/malformed endpoint origins
 * fail closed by throwing; missing, malformed or out-of-range session duration
 * fails closed to 3600 seconds and never to the upstream 43200-second fallback.
 */
export function parseRuntimeConfig(raw: unknown): RuntimeConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Invalid runtime bootstrap document")
  }
  const record = raw as Record<string, unknown>
  const adminUrl = parsePublicOrigin(record.adminUrl)
  const s3Url = parsePublicOrigin(record.s3Url)
  const stsUrl = parsePublicOrigin(record.stsUrl)
  if (!adminUrl || !s3Url || !stsUrl) {
    throw new Error("Runtime bootstrap is missing valid adminUrl, s3Url or stsUrl origins")
  }

  const deploymentId =
    typeof record.deploymentId === "string" && record.deploymentId.trim() ? record.deploymentId.trim() : "unknown"
  const region = typeof record.region === "string" && record.region.trim() ? record.region.trim() : "us-east-1"
  const version = typeof record.version === "string" && record.version.trim() ? record.version.trim() : "unknown"

  return {
    adminUrl,
    s3Url,
    stsUrl,
    sessionDurationSeconds: normalizeSessionDuration(record.sessionDurationSeconds),
    deploymentId,
    region,
    version,
    capabilities: normalizeCapabilities(record.capabilities),
  }
}

export function assertRuntimeEndpoints(
  config: Pick<RuntimeConfig, "adminUrl" | "s3Url" | "stsUrl">,
  consoleOrigin: string,
): void {
  const result = validateRuntimeEndpoints(config, consoleOrigin)
  if (!result.valid) throw new Error(result.errors.join("; "))
}

export function validateRuntimeEndpoints(
  config: Pick<RuntimeConfig, "adminUrl" | "s3Url" | "stsUrl">,
  consoleOrigin: string,
): EndpointValidationResult {
  const errors: string[] = []
  const consoleUrl = parsePublicOrigin(consoleOrigin)
  const adminUrl = parsePublicOrigin(config.adminUrl)
  const s3Url = parsePublicOrigin(config.s3Url)
  const stsUrl = parsePublicOrigin(config.stsUrl)

  if (!consoleUrl) errors.push("Console origin must be an absolute HTTP(S) origin")
  if (!adminUrl) errors.push("adminUrl must be an absolute HTTP(S) origin")
  if (!s3Url) errors.push("s3Url must be an absolute HTTP(S) origin")
  if (!stsUrl) errors.push("stsUrl must be an absolute HTTP(S) origin")
  if (errors.length) return { valid: false, errors }
  if (adminUrl !== consoleUrl) {
    errors.push("adminUrl must be the same origin as the Console")
  }

  const urls = [new URL(consoleUrl!), new URL(adminUrl!), new URL(s3Url!), new URL(stsUrl!)]
  const anyHttp = urls.some((url) => url.protocol === "http:")
  if (anyHttp) {
    const allLoopbackHttp = urls.every((url) => url.protocol === "http:" && isLiteralLoopbackHost(url.hostname))
    if (!allLoopbackHttp) {
      errors.push(
        "HTTP is allowed only when Console, Admin, S3 and STS endpoints are literal loopback HTTP URLs; use HTTPS otherwise",
      )
    }
  }
  return { valid: errors.length === 0, errors }
}

let runtimeConfigPromise: Promise<RuntimeConfig> | null = null
let runtimeConfigCache: RuntimeConfig | null = null

async function fetchRuntimeConfig(fetcher: typeof fetch): Promise<RuntimeConfig> {
  const response = await fetcher(RUNTIME_CONFIG_PATH, {
    method: "GET",
    cache: "no-store",
    credentials: "omit",
    headers: { Accept: "application/json" },
  })
  if (!response.ok) {
    throw new Error(`Runtime bootstrap request failed with HTTP ${response.status}`)
  }
  const data: unknown = await response.json()
  return parseRuntimeConfig(data)
}

/** Await the runtime bootstrap before constructing any API, S3 or STS client. */
export function loadRuntimeConfig(fetcher: typeof fetch = globalThis.fetch): Promise<RuntimeConfig> {
  if (!runtimeConfigPromise) {
    runtimeConfigPromise = fetchRuntimeConfig(fetcher)
      .then((cfg) => {
        runtimeConfigCache = cfg
        return cfg
      })
      .catch((error: unknown) => {
        // Never cache a failed bootstrap as a working config; a later call retries.
        runtimeConfigPromise = null
        runtimeConfigCache = null
        throw error
      })
  }
  return runtimeConfigPromise
}

/** Synchronous accessor for already-resolved runtime bootstrap (never fetches). */
export function getCachedRuntimeConfig(): RuntimeConfig | null {
  return runtimeConfigCache
}

export function resetRuntimeConfigForTests(): void {
  runtimeConfigPromise = null
  runtimeConfigCache = null
}
