"use client"

import { useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { StorageUnitsSetting } from "@/components/settings/storage-units-setting"
import { useStorageUnitSystem } from "@/contexts/storage-unit-context"
import { configManager } from "@/lib/config"
import { useMessage } from "@/lib/feedback/message"
import type { SiteConfig } from "@/types/config"

export default function SettingsPage() {
  const { t } = useTranslation()
  const message = useMessage()
  const { mode, status, saving, save, refresh } = useStorageUnitSystem()
  const [config, setConfig] = useState<SiteConfig | null>(null)

  useEffect(() => {
    let cancelled = false
    void configManager
      .loadConfig()
      .then((loaded) => {
        if (!cancelled) setConfig(loaded)
      })
      .catch(() => {
        if (!cancelled) setConfig(null)
      })
    void refresh()
    return () => {
      cancelled = true
    }
  }, [refresh])

  const changeUnits = (next: "binary" | "decimal") => {
    void save(next)
      .then(() => message.success(t("Save Success")))
      .catch(() => message.error(t("Save Failed")))
  }

  return (
    <Page>
      <PageHeader
        title={t("System Setting")}
        description={t(
          "Browser UI preferences and the runtime bootstrap supplied by the OpenStor management listener.",
        )}
      />
      <div className="divide-y border [&>section]:p-4">
        <StorageUnitsSetting selected={mode} status={status} editable disabled={saving} onChange={changeUnits} />
        <section aria-labelledby="runtime-bootstrap-label">
          <h2 id="runtime-bootstrap-label" className="mb-3 font-heading font-semibold tracking-tight">
            {t("Runtime bootstrap")}
          </h2>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t("Deployment")}</dt>
              <dd className="break-all font-mono text-xs">{config?.deploymentId ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("Version")}</dt>
              <dd className="break-all font-mono text-xs">{config?.version ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("Admin endpoint")}</dt>
              <dd className="break-all font-mono text-xs">{config?.adminUrl ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("S3 endpoint")}</dt>
              <dd className="break-all font-mono text-xs">{config?.s3Url ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("STS endpoint")}</dt>
              <dd className="break-all font-mono text-xs">{config?.stsEndpoint ?? "-"}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("Session duration")}</dt>
              <dd className="font-mono text-xs">{config?.session.durationSeconds ?? 3600}s</dd>
            </div>
          </dl>
        </section>
      </div>
    </Page>
  )
}
