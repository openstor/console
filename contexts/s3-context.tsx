"use client"

import { createContext, useContext, useEffect, useState } from "react"
import { S3Client } from "@aws-sdk/client-s3"
import { useAuth } from "@/contexts/auth-context"
import { configManager } from "@/lib/config"
import { addS3ErrorMiddleware } from "@/lib/s3-error-middleware"
import { scheduleMicrotask } from "@/lib/schedule-microtask"
import type { SiteConfig } from "@/types/config"
import { isSameSession, isValidCredentials, type StoredSession } from "@/lib/auth-session"

interface S3ContextValue {
  client: S3Client | null
  isReady: boolean
  usesDefaultEndpoint: boolean
}

const S3Context = createContext<S3ContextValue>({
  client: null,
  isReady: false,
  usesDefaultEndpoint: false,
})

export function S3Provider({ children }: { children: React.ReactNode }) {
  const { session, isAuthenticated, expireSession, isCurrentSession } = useAuth()
  const [s3Client, setS3Client] = useState<{
    client: S3Client
    session: StoredSession
    usesDefaultEndpoint: boolean
  } | null>(null)
  const [isReady, setIsReady] = useState(false)

  useEffect(() => {
    if (!isAuthenticated || !session?.AccessKeyId) {
      scheduleMicrotask(() => {
        setS3Client(null)
        setIsReady(true)
      })
      return
    }

    scheduleMicrotask(() => setIsReady(false))
    let cancelled = false
    const expected = session

    configManager
      .loadConfig()
      .then((siteConfig: SiteConfig) => {
        if (cancelled) return
        const client = new S3Client({
          endpoint: siteConfig.s3.endpoint,
          region: siteConfig.s3.region || "us-east-1",
          forcePathStyle: true,
          requestChecksumCalculation: "WHEN_REQUIRED",
          credentials: async () => {
            if (!isValidCredentials(expected) || !isCurrentSession(expected)) {
              expireSession(expected)
              throw new Error("Session expired")
            }
            return {
              accessKeyId: expected.AccessKeyId || "",
              secretAccessKey: expected.SecretAccessKey || "",
              sessionToken: expected.SessionToken || "",
            }
          },
        })
        addS3ErrorMiddleware(client, () => expireSession(expected))
        const usesDefaultEndpoint = siteConfig.s3Url === siteConfig.adminUrl
        setS3Client({ client, session: expected, usesDefaultEndpoint })
        setIsReady(true)
      })
      .catch((err) => {
        if (cancelled) return
        console.error("Failed to load runtime configuration", err)
        setS3Client(null)
        setIsReady(true)
      })

    return () => {
      cancelled = true
    }
  }, [isAuthenticated, session, expireSession, isCurrentSession])

  const current = isAuthenticated && session && s3Client && isSameSession(session, s3Client.session) ? s3Client : null
  return (
    <S3Context.Provider
      value={{
        client: current?.client ?? null,
        isReady: isReady && (!isAuthenticated || !!current),
        usesDefaultEndpoint: current?.usesDefaultEndpoint ?? false,
      }}
    >
      {children}
    </S3Context.Provider>
  )
}

export function useS3() {
  const { client } = useContext(S3Context)
  if (!client) {
    throw new Error("useS3 must be used within S3Provider")
  }
  return client
}

export function useS3Optional() {
  return useContext(S3Context).client
}

export function useS3Ready() {
  return useContext(S3Context)
}
