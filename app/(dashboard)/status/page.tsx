"use client"

import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { RiRefreshLine } from "@remixicon/react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { useSystem } from "@/hooks/use-system"

function formatJson(value: unknown) {
  return JSON.stringify(value ?? {}, null, 2)
}

export default function RunningStatusPage() {
  const { t } = useTranslation()
  const { getSystemInfo, getStorageInfo, getDataUsageInfo } = useSystem()
  const [systemInfo, setSystemInfo] = useState<Record<string, unknown> | null>(null)
  const [storageInfo, setStorageInfo] = useState<Record<string, unknown> | null>(null)
  const [usageInfo, setUsageInfo] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    const results = await Promise.allSettled([
      getSystemInfo(undefined, { suppress403Redirect: true }),
      getStorageInfo(),
      getDataUsageInfo(),
    ])
    const [systemResult, storageResult, usageResult] = results
    if (systemResult.status === "fulfilled") setSystemInfo(systemResult.value)
    if (storageResult.status === "fulfilled") setStorageInfo(storageResult.value)
    if (usageResult.status === "fulfilled") setUsageInfo(usageResult.value)
    if (results.every((result) => result.status === "rejected")) {
      setError(t("Server diagnostics are unavailable for this identity."))
    }
    setLoading(false)
  }, [getDataUsageInfo, getStorageInfo, getSystemInfo, t])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <Page>
      <PageHeader
        title={t("Running Status")}
        description={t("Diagnostics from the OpenStor Admin v3 info, storageinfo and datausageinfo endpoints.")}
        actions={
          <Button variant="outline" onClick={() => void load()} disabled={loading}>
            <RiRefreshLine className="size-4" aria-hidden />
            <span>{t("Refresh")}</span>
          </Button>
        }
      />
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
      {loading ? (
        <div className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner className="size-4" />
          {t("Loading…")}
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <section className="min-w-0 border p-4">
            <h2 className="mb-3 font-heading font-semibold tracking-tight">{t("Server Info")}</h2>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">{formatJson(systemInfo)}</pre>
          </section>
          <section className="min-w-0 border p-4">
            <h2 className="mb-3 font-heading font-semibold tracking-tight">{t("Storage Info")}</h2>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">
              {formatJson(storageInfo)}
            </pre>
          </section>
          <section className="min-w-0 border p-4">
            <h2 className="mb-3 font-heading font-semibold tracking-tight">{t("Data Usage")}</h2>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">{formatJson(usageInfo)}</pre>
          </section>
        </div>
      )}
    </Page>
  )
}
