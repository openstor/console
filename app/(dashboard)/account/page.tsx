"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useTranslation } from "react-i18next"
import { RiRefreshLine, RiShieldKeyholeLine } from "@remixicon/react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { useAccount, type AccountInfo } from "@/hooks/use-account"
import { resolveAccountDisplayName } from "@/lib/account-display"
import { localizeIdentityStatus } from "@/components/user/identity-display"

export default function AccountPage() {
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

  const identityTypeLabel = (value: AccountInfo["identity_type"]) => {
    switch (value) {
      case "root":
        return t("Root credential")
      case "iam":
        return t("IAM user")
      case "oidc":
        return t("OIDC user")
      case "sts":
        return t("Temporary session")
      case "service-account":
        return t("Service account")
    }
  }

  const displayName = info
    ? resolveAccountDisplayName({
        access_key: info.access_key,
        username: info.username,
        display_name: info.display_name,
      })
    : ""

  return (
    <Page>
      <PageHeader
        title={t("Account")}
        description={t("The identity you are signed in as.")}
        actions={
          <>
            <Button variant="outline" onClick={() => void load()} disabled={loading}>
              <RiRefreshLine className="size-4" aria-hidden />
              <span>{t("Refresh")}</span>
            </Button>
            <Button
              render={
                <Link href="/account/security">
                  <RiShieldKeyholeLine className="size-4" aria-hidden />
                  <span>{t("Security")}</span>
                </Link>
              }
            />
          </>
        }
      />
      {loadError ? (
        <Alert variant="destructive">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      ) : loading ? (
        <div className="grid gap-4 md:grid-cols-2">
          <Skeleton className="h-40" />
          <Skeleton className="h-40" />
        </div>
      ) : info ? (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="min-w-0 border p-4">
            <h2 className="mb-4 font-heading font-semibold tracking-tight">{t("Profile")}</h2>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-muted-foreground">{t("Account")}</dt>
                <dd className="break-all font-medium">{displayName || "-"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("Identity type")}</dt>
                <dd>{identityTypeLabel(info.identity_type)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("Status")}</dt>
                <dd>
                  <Badge variant={info.status === "enabled" ? "secondary" : "outline"}>
                    {localizeIdentityStatus(info.status, t)}
                  </Badge>
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("Administrator")}</dt>
                <dd>{info.is_admin ? t("Yes") : t("No")}</dd>
              </div>
            </dl>
          </section>
          <section className="min-w-0 border p-4">
            <h2 className="mb-4 font-heading font-semibold tracking-tight">{t("Access")}</h2>
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-muted-foreground">{t("Visible buckets")}</dt>
                <dd>{info.buckets?.length ?? 0}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t("Credentials")}</dt>
                <dd>{t("Temporary STS session")}</dd>
              </div>
            </dl>
          </section>
        </div>
      ) : null}
    </Page>
  )
}
