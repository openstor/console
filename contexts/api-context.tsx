"use client"

import { createContext, useContext, useEffect, useRef, useState } from "react"
import { usePathname, useRouter } from "next/navigation"
import { ApiClient } from "@/lib/api-client"
import { sha256 } from "@noble/hashes/sha2.js"
import { bytesToHex } from "@/lib/admin-crypto"
import { AdminV3Client } from "@/lib/admin-v3-client"
import { AwsClient } from "@/lib/aws4fetch"
import { ApiErrorHandler } from "@/lib/api-error-handler"
import { useAuth } from "@/contexts/auth-context"
import { configManager } from "@/lib/config"
import { scheduleMicrotask } from "@/lib/schedule-microtask"
import { isSameSession, isValidCredentials, type StoredSession } from "@/lib/auth-session"

interface ApiContextValue {
  api: ApiClient | null
  admin: AdminV3Client | null
  isReady: boolean
}

const ApiContext = createContext<ApiContextValue>({ api: null, admin: null, isReady: false })

async function adminPayloadDigest(body: BodyInit | null | undefined): Promise<string> {
  if (body == null) return bytesToHex(sha256(new Uint8Array(0)))
  if (typeof body === "string") return bytesToHex(sha256(new TextEncoder().encode(body)))
  if (body instanceof Uint8Array) return bytesToHex(sha256(body))
  if (body instanceof ArrayBuffer) return bytesToHex(sha256(new Uint8Array(body)))
  if (ArrayBuffer.isView(body)) {
    return bytesToHex(sha256(new Uint8Array(body.buffer, body.byteOffset, body.byteLength)))
  }
  if (body instanceof Blob) return bytesToHex(sha256(new Uint8Array(await body.arrayBuffer())))
  return bytesToHex(sha256(new Uint8Array(0)))
}

export function ApiProvider({ children }: { children: React.ReactNode }) {
  const { session, isAuthenticated, expireSession, isCurrentSession, getIsLoggingOut } = useAuth()
  const [clientState, setClientState] = useState<{
    client: ApiClient
    admin: AdminV3Client
    session: StoredSession
  } | null>(null)
  const [isReady, setIsReady] = useState(false)
  const router = useRouter()
  const pathname = usePathname()
  const pathnameRef = useRef(pathname)

  useEffect(() => {
    pathnameRef.current = pathname
  }, [pathname])

  useEffect(() => {
    if (!isAuthenticated || !session?.AccessKeyId) {
      scheduleMicrotask(() => {
        setClientState(null)
        setIsReady(true)
      })
      return
    }

    scheduleMicrotask(() => setIsReady(false))
    let cancelled = false
    const expected = session

    configManager
      .loadConfig()
      .then((siteConfig) => {
        if (cancelled) return
        const region = siteConfig.s3.region || "us-east-1"
        const awsClient = new AwsClient({
          accessKeyId: expected.AccessKeyId || "",
          secretAccessKey: expected.SecretAccessKey || "",
          sessionToken: expected.SessionToken || "",
          region,
          service: "s3",
        })

        const expiryCheckedTransport = {
          async fetch(
            input: string | Request,
            init?: RequestInit & { body?: BodyInit | null; aws?: Record<string, unknown> },
          ) {
            if (!isValidCredentials(expected) || !isCurrentSession(expected)) {
              expireSession(expected)
              const error = new Error("Session expired") as Error & { code?: string; status?: number }
              error.code = "ExpiredToken"
              error.status = 401
              throw error
            }
            const headers = new Headers(init?.headers)
            if (!headers.has("X-Amz-Content-Sha256")) {
              headers.set("X-Amz-Content-Sha256", await adminPayloadDigest(init?.body))
            }
            return awsClient.fetch(input, { ...init, headers })
          },
        }

        const errorHandler = new ApiErrorHandler({
          onUnauthorized: async () => {
            expireSession(expected)
          },
          onForbidden: async () => {
            if (getIsLoggingOut() || !isCurrentSession(expected)) return
            if (pathnameRef.current === "/403/") return
            router.replace("/403/")
          },
        })

        const adminClient = new ApiClient(expiryCheckedTransport, {
          baseUrl: siteConfig.api.baseURL,
          headers: { "Content-Type": "application/json" },
          errorHandler,
        })
        const adminV3 = new AdminV3Client(adminClient, expected.SecretAccessKey || "")
        setClientState({ client: adminClient, admin: adminV3, session: expected })
        setIsReady(true)
      })
      .catch((err) => {
        if (cancelled) return
        console.error("Failed to load runtime configuration", err)
        setClientState(null)
        setIsReady(true)
      })

    return () => {
      cancelled = true
    }
  }, [isAuthenticated, session, expireSession, isCurrentSession, getIsLoggingOut, router])

  const current =
    isAuthenticated && session && clientState && isSameSession(session, clientState.session) ? clientState : null
  return (
    <ApiContext.Provider
      value={{
        api: current?.client ?? null,
        admin: current?.admin ?? null,
        isReady: isReady && (!isAuthenticated || !!current),
      }}
    >
      {children}
    </ApiContext.Provider>
  )
}

export function useApi() {
  const { api } = useContext(ApiContext)
  if (!api) {
    throw new Error("useApi must be used within ApiProvider")
  }
  return api
}

export function useApiOptional() {
  return useContext(ApiContext).api
}

export function useAdmin() {
  const { admin } = useContext(ApiContext)
  if (!admin) {
    throw new Error("useAdmin must be used within ApiProvider")
  }
  return admin
}

export function useAdminOptional() {
  return useContext(ApiContext).admin
}

export function useApiReady() {
  const { api, admin, isReady } = useContext(ApiContext)
  return { api, admin, isReady }
}
