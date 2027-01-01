"use client"

import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { RiArrowLeftLine, RiRefreshLine } from "@remixicon/react"
import Link from "next/link"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { useAccount, type AccountInfo } from "@/hooks/use-account"

export default function AccountSecurityPage() {
  const { t } = useTranslation()
  const { getAccountInfo } = useAccount()
  const [info, setInfo] = useState<AccountInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      const result = await getAccountInfo()
      if (!result) {
        setLoadError(t("API not ready"))
        return
      }
      setInfo(result)
    } catch (error) {
      setLoadError((error as Error)?.message || t("Failed to get data"))
    } finally {
      setLoading(false)
    }
  }, [getAccountInfo, t])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <Page>
      <PageHeader
        title={t("Security")}
        description={t("Credential settings for your account.")}
        actions={
          <>
            <Button
              variant="outline"
              render={
                <Link href="/account">
                  <RiArrowLeftLine className="size-4" aria-hidden />
                  <span>{t("Profile")}</span>
                </Link>
              }
            />
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              <RiRefreshLine className="size-4" aria-hidden />
              <span>{t("Refresh")}</span>
            </Button>
          </>
        }
      />
      {loadError ? (
        <Alert variant="destructive">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      ) : loading ? (
        <Skeleton className="h-40" />
      ) : info ? (
        <div className="space-y-4">
          <section className="border p-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-heading font-semibold tracking-tight">{t("Session")}</h2>
                <p className="text-sm text-muted-foreground">
                  {t("Browser sessions use short-lived STS credentials and end on expiration or logout.")}
                </p>
              </div>
              <Badge variant="secondary">{t("Temporary")}</Badge>
            </div>
          </section>
        </div>
      ) : null}
    </Page>
  )
}
