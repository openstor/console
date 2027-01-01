"use client"

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type { AwsCredentialIdentity, AwsCredentialIdentityProvider } from "@aws-sdk/types"
import type { SiteConfig } from "@/types/config"
import { getLoginRoute } from "@/lib/routes"
import { configManager } from "@/lib/config"
import { sessionScopeFromSiteConfig } from "@/lib/config-helpers"
import { assertRuntimeEndpoints } from "@/lib/runtime-config"
import {
  getSessionExpiration,
  isValidCredentials,
  type SessionCredentials,
  type SessionKind,
  type SessionScope,
  type StoredSession,
} from "@/lib/auth-session"
import {
  clearRootSessionMemory,
  clearSession,
  clearSessionIfCurrent,
  isSessionCurrent,
  loadSession,
  purgeLegacyCredentialKeys,
  saveSession,
} from "@/lib/session-store"
import { classifyNativeSessionKind } from "@/lib/session-kind"
import {
  consumeLogoutRevocationNotice as consumePreservedLogoutNotice,
  preserveLogoutRevocationNotice,
  revokeSelfSession,
  type LogoutOutcome,
} from "@/lib/logout"

export type LoginOutcome = { status: "authenticated" }

interface AuthContextValue {
  login: (
    credentials: AwsCredentialIdentity | AwsCredentialIdentityProvider,
    customConfig?: SiteConfig,
  ) => Promise<LoginOutcome>
  loginWithStsCredentials: (credentials: SessionCredentials) => Promise<void>
  logout: () => Promise<LogoutOutcome>
  logoutAndRedirect: () => Promise<LogoutOutcome>
  consumeLogoutRevocationNotice: () => LogoutOutcome | null
  getIsLoggingOut: () => boolean
  isCurrentSession: (credentials: SessionCredentials | StoredSession) => boolean
  expireSession: (credentials: SessionCredentials | StoredSession) => void
  consumeSessionExpirationNotice: () => boolean
  setIsAdmin: (value: boolean) => void
  getIsAdmin: () => boolean
  session: StoredSession | undefined
  credentials: SessionCredentials | undefined
  isAuthenticated: boolean
  isHydrated: boolean
  isAdmin: boolean
}

const AuthContext = createContext<AuthContextValue | null>(null)

function isStaticCredentials(
  credentials: AwsCredentialIdentity | AwsCredentialIdentityProvider,
): credentials is AwsCredentialIdentity {
  return typeof credentials !== "function" && typeof credentials?.accessKeyId === "string"
}

function currentConsoleOrigin(config: SiteConfig): string {
  if (typeof window !== "undefined" && window.location?.origin) return window.location.origin
  return config.adminUrl
}

function normalizeExpiration(value: Date | string | undefined): string | undefined {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.toISOString() : undefined
  return typeof value === "string" && value.trim() ? value : undefined
}

function buildStoredSession(credentials: SessionCredentials, kind: SessionKind, config: SiteConfig): StoredSession {
  const expiration = normalizeExpiration(credentials.Expiration)
  const session: StoredSession = {
    AccessKeyId: credentials.AccessKeyId,
    SecretAccessKey: credentials.SecretAccessKey,
    SessionToken: credentials.SessionToken,
    Expiration: expiration,
    kind,
    deploymentId: config.deploymentId,
    endpoints: {
      adminUrl: config.adminUrl,
      s3Url: config.s3Url,
      stsUrl: config.stsEndpoint,
    },
  }
  if (
    !session.AccessKeyId ||
    !session.SecretAccessKey ||
    !session.SessionToken ||
    !session.Expiration ||
    !isValidCredentials(session)
  ) {
    throw new Error("Failed to retrieve a valid temporary session")
  }
  return session
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const loggingOutRef = useRef(false)
  const getIsLoggingOut = useCallback(() => loggingOutRef.current, [])
  const pendingSessionExpiration = useRef<symbol | undefined>(undefined)
  const [sessionExpiration, setSessionExpiration] = useState<symbol>()
  const [session, setSession] = useState<StoredSession | undefined>(undefined)
  const [isHydrated, setIsHydrated] = useState(false)
  const [logoutNotice, setLogoutNotice] = useState<LogoutOutcome | null>(null)
  const sessionRef = useRef<StoredSession | undefined>(undefined)
  const scopeRef = useRef<SessionScope | undefined>(undefined)
  const isAdminRef = useRef(false)
  const [isAdminStore, setIsAdminStore] = useState(false)

  useEffect(() => {
    sessionRef.current = session
  }, [session])

  const applyRuntimeScope = useCallback(async (customConfig?: SiteConfig) => {
    const config = customConfig ?? (await configManager.loadConfig())
    const runtime = await configManager.loadRuntime()
    assertRuntimeEndpoints(runtime, currentConsoleOrigin(config))
    const scope = sessionScopeFromSiteConfig(config)
    scopeRef.current = scope
    return { config, scope }
  }, [])

  const setStoredSession = useCallback((next: StoredSession | undefined, scope?: SessionScope) => {
    if (next) {
      const targetScope = scope ?? scopeRef.current
      if (!targetScope) throw new Error("Session scope is unavailable")
      saveSession(next, targetScope)
      loggingOutRef.current = false
      pendingSessionExpiration.current = undefined
    } else {
      const targetScope = scope ?? scopeRef.current
      if (targetScope) clearSession(targetScope)
      else clearRootSessionMemory()
    }
    sessionRef.current = next
    setSession(next)
  }, [])

  const setIsAdmin = useCallback((value: boolean) => {
    isAdminRef.current = value
    setIsAdminStore(value)
  }, [])

  const getIsAdmin = useCallback(() => isAdminRef.current, [])

  // Restore only after the runtime bootstrap has been awaited and validated.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        purgeLegacyCredentialKeys(typeof localStorage === "undefined" ? undefined : localStorage)
        purgeLegacyCredentialKeys(typeof sessionStorage === "undefined" ? undefined : sessionStorage)
        const { scope } = await applyRuntimeScope()
        if (cancelled) return
        const restored = loadSession(scope)
        if (!cancelled) {
          sessionRef.current = restored ?? undefined
          setSession(restored ?? undefined)
        }
      } catch {
        if (!cancelled) {
          sessionRef.current = undefined
          setSession(undefined)
        }
      } finally {
        if (!cancelled) setIsHydrated(true)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [applyRuntimeScope])

  const login = useCallback(
    async (
      credentials: AwsCredentialIdentity | AwsCredentialIdentityProvider,
      customConfig?: SiteConfig,
    ): Promise<LoginOutcome> => {
      const { config, scope } = await applyRuntimeScope(customConfig)
      const { getStsToken } = await import("@/lib/sts")
      const tempCredentials = isStaticCredentials(credentials)
        ? await getStsToken(credentials, "arn:aws:iam::*:role/Admin", config)
        : await getStsToken(credentials, "arn:aws:iam::*:role/Admin", config)
      const kind = await classifyNativeSessionKind(
        {
          AccessKeyId: tempCredentials.AccessKeyId,
          SecretAccessKey: tempCredentials.SecretAccessKey,
          SessionToken: tempCredentials.SessionToken,
          Expiration: tempCredentials.Expiration,
        },
        { adminUrl: config.adminUrl, region: config.s3.region },
      )
      const stored = buildStoredSession(
        {
          AccessKeyId: tempCredentials.AccessKeyId,
          SecretAccessKey: tempCredentials.SecretAccessKey,
          SessionToken: tempCredentials.SessionToken,
          Expiration: tempCredentials.Expiration?.toISOString(),
        },
        kind,
        config,
      )
      setStoredSession(stored, scope)
      setIsAdmin(false)
      return { status: "authenticated" }
    },
    [applyRuntimeScope, setStoredSession, setIsAdmin],
  )

  const loginWithStsCredentials = useCallback(
    async (creds: SessionCredentials) => {
      const { config, scope } = await applyRuntimeScope()
      const stored = buildStoredSession(creds, "oidc", config)
      setStoredSession(stored, scope)
      setIsAdmin(false)
    },
    [applyRuntimeScope, setStoredSession, setIsAdmin],
  )

  const isCurrentSession = useCallback((expected: SessionCredentials | StoredSession) => {
    const scope = scopeRef.current
    if (!scope) return false
    return isSessionCurrent(expected, scope)
  }, [])

  const expireSession = useCallback((expected: SessionCredentials | StoredSession) => {
    if (loggingOutRef.current) return
    const scope = scopeRef.current
    if (!scope) return
    if (!clearSessionIfCurrent(expected, scope)) return
    sessionRef.current = undefined
    setSession(undefined)
    if (getSessionExpiration(expected) === undefined) return
    const notice = Symbol()
    pendingSessionExpiration.current = notice
    setSessionExpiration(notice)
  }, [])

  const consumeSessionExpirationNotice = useCallback(() => {
    if (sessionExpiration === undefined || pendingSessionExpiration.current !== sessionExpiration) return false
    pendingSessionExpiration.current = undefined
    const current = sessionRef.current
    return !current || !isValidCredentials(current)
  }, [sessionExpiration])

  const revokeAndClear = useCallback(async (): Promise<LogoutOutcome> => {
    const snapshot = sessionRef.current
    const scope = scopeRef.current
    if (!snapshot) {
      if (scope) clearSession(scope)
      else clearRootSessionMemory()
      sessionRef.current = undefined
      setSession(undefined)
      const outcome = { revoked: true, skipped: true }
      preserveLogoutRevocationNotice(outcome)
      return outcome
    }
    loggingOutRef.current = true
    let outcome: LogoutOutcome
    try {
      const config = await configManager.loadConfig()
      outcome = await revokeSelfSession(snapshot, config)
    } catch (error) {
      outcome = { revoked: false, error: error instanceof Error ? error.message : "Session revocation failed" }
    } finally {
      const currentScope = scopeRef.current ?? scope
      if (currentScope) {
        const cleared = clearSessionIfCurrent(snapshot, currentScope)
        if (cleared) {
          sessionRef.current = undefined
          setSession(undefined)
        }
      }
    }
    preserveLogoutRevocationNotice(outcome)
    if (!outcome.revoked) setLogoutNotice(outcome)
    return outcome
  }, [])

  const logout = useCallback(() => revokeAndClear(), [revokeAndClear])

  const logoutAndRedirect = useCallback(async () => {
    const outcome = await revokeAndClear()
    window.location.assign(getLoginRoute())
    return outcome
  }, [revokeAndClear])

  const consumeLogoutRevocationNotice = useCallback(() => {
    const preserved = consumePreservedLogoutNotice()
    const notice = logoutNotice
    setLogoutNotice(null)
    return notice ?? preserved
  }, [logoutNotice])

  useEffect(() => {
    const current = session
    if (!current?.Expiration) return
    const expiration = Date.parse(current.Expiration)
    let timer: number | undefined
    const checkExpiration = () => {
      window.clearTimeout(timer)
      if (loggingOutRef.current) return
      const remaining = expiration - Date.now()
      if (!Number.isFinite(remaining) || remaining <= 0) {
        // Route expiry directly to expireSession (identity-checked raw clear);
        // isCurrentSession below would discard expired records before cleanup.
        expireSession(current)
        return
      }
      if (!isCurrentSession(current)) return
      timer = window.setTimeout(checkExpiration, Math.min(remaining, 2 ** 31 - 1))
    }
    const handleVisibility = () => {
      if (document.visibilityState === "visible") checkExpiration()
    }
    checkExpiration()
    document.addEventListener("visibilitychange", handleVisibility)
    window.addEventListener("pageshow", checkExpiration)
    return () => {
      window.clearTimeout(timer)
      document.removeEventListener("visibilitychange", handleVisibility)
      window.removeEventListener("pageshow", checkExpiration)
    }
  }, [session, isCurrentSession, expireSession])

  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      const current = sessionRef.current
      clearRootSessionMemory()
      if (current && (current.kind === "root" || current.kind === "unclassified")) {
        sessionRef.current = undefined
        setSession(undefined)
      }
      if (loggingOutRef.current) window.location.replace(getLoginRoute())
    }
    window.addEventListener("pageshow", handlePageShow)
    return () => window.removeEventListener("pageshow", handlePageShow)
  }, [expireSession])

  const credentials = session && isValidCredentials(session) ? session : undefined
  const isAuthenticated = !!session && isValidCredentials(session)

  useLayoutEffect(() => {
    if (isAuthenticated) loggingOutRef.current = false
  }, [isAuthenticated])

  useLayoutEffect(() => {
    if (isAuthenticated && pendingSessionExpiration.current === sessionExpiration) {
      pendingSessionExpiration.current = undefined
    }
  }, [isAuthenticated, sessionExpiration])

  const value = useMemo<AuthContextValue>(
    () => ({
      login,
      loginWithStsCredentials,
      logout,
      logoutAndRedirect,
      consumeLogoutRevocationNotice,
      getIsLoggingOut,
      isCurrentSession,
      expireSession,
      consumeSessionExpirationNotice,
      setIsAdmin,
      getIsAdmin,
      session,
      credentials,
      isAuthenticated,
      isHydrated,
      isAdmin: isAdminStore,
    }),
    [
      login,
      loginWithStsCredentials,
      logout,
      logoutAndRedirect,
      consumeLogoutRevocationNotice,
      getIsLoggingOut,
      isCurrentSession,
      expireSession,
      consumeSessionExpirationNotice,
      setIsAdmin,
      getIsAdmin,
      session,
      credentials,
      isAuthenticated,
      isHydrated,
      isAdminStore,
    ],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error("useAuth must be used within AuthProvider")
  return context
}
