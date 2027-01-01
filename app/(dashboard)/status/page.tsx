"use client"

import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { RiRefreshLine } from "@remixicon/react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { useSystem } from "@/hooks/use-system"

type DiagnosticResult = PromiseSettledResult<Record<string, unknown> | null>

function DiagnosticCard({ title, result }: { title: string; result: DiagnosticResult }) {
  const { t } = useTranslation()
  return (
    <section className="min-w-0 border p-4">
      <h2 className="mb-3 font-heading font-semibold tracking-tight">{title}</h2>
      {result.status === "rejected" ? (
        <p className="text-sm text-destructive">{t("Unavailable")}</p>
      ) : result.value == null || Object.keys(result.value).length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("No data to display")}</p>
      ) : (
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-all text-xs">
          {JSON.stringify(result.value, null, 2)}
        </pre>
      )}
    </section>
  )
}

export default function RunningStatusPage() {
  const { t } = useTranslation()
  const { getSystemInfo, getStorageInfo, getDataUsageInfo } = useSystem()
  const [request, setRequest] = useState(0)
  const [results, setResults] = useState<[DiagnosticResult, DiagnosticResult, DiagnosticResult] | null>(null)
  const loading = results === null

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setResults(null)
    void Promise.allSettled([
      getSystemInfo(signal, { suppress403Redirect: true }),
      getStorageInfo(signal),
      getDataUsageInfo(signal),
    ]).then((current) => {
      if (!signal.aborted) setResults(current)
    })
    return () => controller.abort()
  }, [getDataUsageInfo, getStorageInfo, getSystemInfo, request])

  return (
    <Page>
      <PageHeader
        title={t("Running Status")}
        description={t("Diagnostics from the OpenStor Admin v3 info, storageinfo and datausageinfo endpoints.")}
        actions={
          <Button
            variant="outline"
            className="min-h-11 sm:min-h-0"
            onClick={() => {
              setResults(null)
              setRequest((current) => current + 1)
            }}
            disabled={loading}
          >
            <RiRefreshLine className="size-4" aria-hidden />
            <span>{t("Refresh")}</span>
          </Button>
        }
      />
      {results ? (
        <>
          {results.every((result) => result.status === "rejected") && (
            <Alert variant="destructive">
              <AlertDescription>{t("Failed to fetch data")}</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-4 xl:grid-cols-3">
            <DiagnosticCard title={t("Server Info")} result={results[0]} />
            <DiagnosticCard title={t("Storage Info")} result={results[1]} />
            <DiagnosticCard title={t("Data Usage")} result={results[2]} />
          </div>
        </>
      ) : (
        <div className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground" role="status">
          <Spinner aria-hidden="true" className="size-4 motion-reduce:animate-none" />
          {t("Loading…")}
        </div>
      )}
    </Page>
  )
}
