import type { SiteConfig } from "@/types/config"
import { ADMIN_V3_BASE_PATH, type RuntimeConfig } from "./runtime-config"

export const DEFAULT_REGION = "us-east-1"

export const normalizeS3Endpoint = (value: string): string => {
  const input = value.trim()
  if (!input) return ""
  const url = new URL(input)
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
    throw new Error("Expected an HTTP or HTTPS S3 endpoint without credentials, query, or fragment")
  }
  return url.href.replace(/\/$/, "")
}

export const createSiteConfig = (runtime: RuntimeConfig): SiteConfig => ({
  serverHost: runtime.adminUrl,
  adminUrl: runtime.adminUrl,
  s3Url: runtime.s3Url,
  stsEndpoint: runtime.stsUrl,
  deploymentId: runtime.deploymentId,
  version: runtime.version,
  capabilities: runtime.capabilities,
  api: {
    baseURL: `${runtime.adminUrl}${ADMIN_V3_BASE_PATH}`,
  },
  s3: {
    endpoint: runtime.s3Url,
    region: runtime.region || DEFAULT_REGION,
    accessKeyId: "",
    secretAccessKey: "",
  },
  session: {
    durationSeconds: runtime.sessionDurationSeconds,
  },
  release: {
    version: runtime.version,
    date: "",
  },
})

export const validateConfig = (config: SiteConfig): { valid: boolean; errors: string[] } => {
  const errors: string[] = []
  if (!config.adminUrl && !config.serverHost) errors.push("adminUrl is required")
  if (!config.api?.baseURL) errors.push("api.baseURL is required")
  if (!config.s3?.endpoint) errors.push("s3.endpoint is required")
  if (!config.s3?.region) errors.push("s3.region is required")
  if (!config.stsEndpoint) errors.push("stsEndpoint is required")
  return { valid: errors.length === 0, errors }
}

export function sessionScopeFromSiteConfig(config: import("@/types/config").SiteConfig) {
  return {
    deploymentId: config.deploymentId,
    adminUrl: config.adminUrl,
    s3Url: config.s3Url,
    stsUrl: config.stsEndpoint,
    basePath: process.env.OPENSTOR_CONSOLE_BASE_PATH ?? "/openstor/console",
  }
}
