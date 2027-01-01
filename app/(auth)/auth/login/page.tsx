"use client"

import { useEffect, Suspense, useState, useRef } from "react"
import { useRouter } from "next/navigation"
import { useTranslation } from "react-i18next"
import { LoginForm } from "@/components/auth/login-form"
import { AppLoadingShell } from "@/components/app-loading-shell"
import { useAuth } from "@/contexts/auth-context"
import { useMessage } from "@/lib/feedback/message"
import { configManager } from "@/lib/config"
import { getOidcProvidersFromConfig, initiateOidcLogin } from "@/lib/oidc"
import type { OidcProvider } from "@/types/config"

export default function LoginPage() {
  return (
    <Suspense fallback={<AppLoadingShell />}>
      <LoginPageContent />
    </Suspense>
  )
}

function LoginPageContent() {
  const router = useRouter()
  const message = useMessage()
  const { login, isAuthenticated, isHydrated, consumeSessionExpirationNotice, consumeLogoutRevocationNotice } =
    useAuth()
  const { t } = useTranslation()

  const [accessKeyAndSecretKey, setAccessKeyAndSecretKey] = useState({
    accessKeyId: "",
    secretAccessKey: "",
  })
  const loginPendingRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  const [oidcProviders, setOidcProviders] = useState<OidcProvider[]>([])

  useEffect(() => {
    if (!isHydrated || !isAuthenticated) return
    router.replace("/")
  }, [isAuthenticated, isHydrated, router])

  useEffect(() => {
    if (!isHydrated || isAuthenticated) return
    if (consumeSessionExpirationNotice()) {
      message.warning(t("Your session has expired. Please log in again."))
    }
    const logoutNotice = consumeLogoutRevocationNotice()
    if (logoutNotice && !logoutNotice.revoked && !logoutNotice.skipped) {
      message.warning(
        `${t("Session cleared, but server-side revocation could not be confirmed.")}${
          logoutNotice.error ? `: ${logoutNotice.error}` : ""
        }`,
      )
    }
  }, [isHydrated, isAuthenticated, consumeSessionExpirationNotice, consumeLogoutRevocationNotice, message, t])

  useEffect(() => {
    let cancelled = false
    const loadOidcProviders = () => {
      configManager
        .loadConfig()
        .then((config) => {
          if (!cancelled) setOidcProviders(getOidcProvidersFromConfig(config))
        })
        .catch(() => {
          if (!cancelled) setOidcProviders([])
        })
    }
    const idleWindow = window as Window & {
      requestIdleCallback?: (callback: IdleRequestCallback) => number
      cancelIdleCallback?: (handle: number) => void
    }
    if (typeof idleWindow.requestIdleCallback === "function") {
      const idleId = idleWindow.requestIdleCallback(loadOidcProviders)
      return () => {
        cancelled = true
        idleWindow.cancelIdleCallback?.(idleId)
      }
    }
    const timerId = window.setTimeout(loadOidcProviders, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timerId)
    }
  }, [])

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (loginPendingRef.current) return
    loginPendingRef.current = true
    setSubmitting(true)
    try {
      const currentConfig = await configManager.loadConfig()
      await login(
        {
          accessKeyId: accessKeyAndSecretKey.accessKeyId,
          secretAccessKey: accessKeyAndSecretKey.secretAccessKey,
        },
        currentConfig,
      )
      setAccessKeyAndSecretKey({ accessKeyId: "", secretAccessKey: "" })
      message.success(t("Login Success"))
    } catch {
      message.error(t("Login Failed"))
    } finally {
      loginPendingRef.current = false
      setSubmitting(false)
    }
  }

  const handleOidcLogin = async (providerId: string) => {
    if (loginPendingRef.current) return
    loginPendingRef.current = true
    setSubmitting(true)
    try {
      const config = await configManager.loadConfig()
      initiateOidcLogin(config.adminUrl, providerId)
    } catch {
      message.error(t("Login Failed"))
    } finally {
      loginPendingRef.current = false
      setSubmitting(false)
    }
  }

  return (
    <LoginForm
      accessKeyAndSecretKey={accessKeyAndSecretKey}
      setAccessKeyAndSecretKey={setAccessKeyAndSecretKey}
      handleLogin={handleLogin}
      submitting={submitting}
      oidcProviders={oidcProviders}
      onOidcLogin={handleOidcLogin}
    />
  )
}
