import { joinURL } from "ufo"

const BASE_PATH = process.env.OPENSTOR_CONSOLE_BASE_PATH ?? "/openstor/console"

export function getBasePath(): string {
  return BASE_PATH
}

function getBaseURL(): string {
  if (typeof window !== "undefined") {
    const pathname = window.location.pathname
    if (!BASE_PATH) return ""
    const escaped = BASE_PATH.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const match = pathname.match(new RegExp(`^(${escaped})`))
    if (match) return match[1] + "/"
    return ""
  }
  return BASE_PATH
}

export function buildRoute(path: string): string {
  const baseURL = getBaseURL()
  const normalizedPath = path.replace(/^\//, "")
  if (!baseURL) {
    return normalizedPath ? `/${normalizedPath}` : "/"
  }
  return joinURL(baseURL.replace(/\/$/, ""), normalizedPath || "")
}

export function getLoginRoute(): string {
  return buildRoute("/auth/login")
}

function stripBasePath(path: string): string {
  if (!BASE_PATH) return path
  if (path === BASE_PATH) return "/"
  if (path.startsWith(`${BASE_PATH}/`)) return path.slice(BASE_PATH.length) || "/"
  return path
}

export function isSafeRedirectPath(path: string, fallback = "/"): string {
  if (!path || typeof path !== "string") return fallback
  const trimmed = path.trim()
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return fallback
  if (/^[\\/]{2,}/.test(trimmed)) return fallback
  if (trimmed.startsWith("\\")) return fallback
  if (/^\s*(javascript|data)\s*:/i.test(trimmed)) return fallback
  if (!trimmed.startsWith("/")) return fallback
  const appPath = stripBasePath(trimmed)
  if (/(?:^|\/)\.\.(?:\/|$)/.test(appPath)) return fallback
  return appPath
}
