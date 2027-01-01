"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { useAuth } from "@/contexts/auth-context"
import { useMessage } from "@/lib/feedback/message"
import { consumeOidcCallbackFragment } from "@/lib/oidc"
import { useTranslation } from "react-i18next"
import { Spinner } from "@/components/ui/spinner"

export default function OidcCallbackPage() {
  const router = useRouter()
  const { loginWithStsCredentials, isAuthenticated } = useAuth()
  const message = useMessage()
  const { t } = useTranslation()
  const processed = useRef(false)
  const [credentialsSet, setCredentialsSet] = useState(false)
  const redirectPath = useRef("/")

  useEffect(() => {
    if (processed.current) return
    processed.current = true

    const credentials = consumeOidcCallbackFragment({
      hash: window.location.hash,
      pathname: window.location.pathname,
      search: window.location.search,
      history: window.history,
    })
    if (!credentials) {
      message.error(t("SSO login failed: invalid callback"))
      router.replace("/auth/login")
      return
    }
    redirectPath.current = credentials.redirect

    loginWithStsCredentials({
      AccessKeyId: credentials.accessKey,
      SecretAccessKey: credentials.secretKey,
      SessionToken: credentials.sessionToken,
      Expiration: credentials.expiration,
    })
      .then(() => {
        message.success(t("SSO Login Success"))
        setCredentialsSet(true)
      })
      .catch(() => {
        message.error(t("SSO Login Failed"))
        router.replace("/auth/login")
      })
  }, [loginWithStsCredentials, router, message, t])

  useEffect(() => {
    if (!credentialsSet || !isAuthenticated) return
    router.replace(redirectPath.current)
  }, [credentialsSet, isAuthenticated, router])

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-4 py-8">
      <div role="status" className="flex min-w-0 flex-col items-center gap-4 text-center">
        <Spinner aria-hidden="true" className="size-8 text-primary motion-reduce:animate-none" />
        <h1 className="font-heading text-xl font-semibold tracking-tight">{t("Completing SSO login…")}</h1>
      </div>
    </div>
  )
}
