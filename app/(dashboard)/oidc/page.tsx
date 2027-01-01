"use client"

import { useCallback, useEffect, useState } from "react"
import { useTranslation } from "react-i18next"
import { RiRefreshLine, RiSave3Line } from "@remixicon/react"
import { Alert, AlertDescription } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { Page } from "@/components/page"
import { PageHeader } from "@/components/page-header"
import { useOidcConfig } from "@/hooks/use-oidc-config"
import { useMessage } from "@/lib/feedback/message"

export default function OidcSettingsPage() {
  const { t } = useTranslation()
  const message = useMessage()
  const { getOidcConfig, saveOidcConfig } = useOidcConfig()
  const [configText, setConfigText] = useState("")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const load = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const config = await getOidcConfig()
      setConfigText(config.text)
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : t("Failed to get data"))
    } finally {
      setLoading(false)
    }
  }, [getOidcConfig, t])

  useEffect(() => {
    void load()
  }, [load])

  const save = async () => {
    if (saving) return
    setSaving(true)
    setError("")
    try {
      await saveOidcConfig({ config: configText })
      message.success(t("Save Success"))
    } catch (saveError) {
      const reason = saveError instanceof Error ? saveError.message : t("Save Failed")
      setError(reason)
      message.error(reason)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Page>
      <PageHeader
        title={t("OIDC Settings")}
        description={t(
          "Manage the OpenStor identity_openid configuration through the Admin v3 config KV API. Browser login providers are advertised by runtime-config capabilities.",
        )}
        actions={
          <>
            <Button variant="outline" onClick={() => void load()} disabled={loading || saving}>
              <RiRefreshLine className="size-4" aria-hidden />
              <span>{t("Refresh")}</span>
            </Button>
            <Button onClick={() => void save()} disabled={loading || saving}>
              {saving ? <Spinner className="size-4" /> : <RiSave3Line className="size-4" aria-hidden />}
              <span>{t("Save")}</span>
            </Button>
          </>
        }
      />
      <div className="space-y-4">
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
          <Textarea
            aria-label={t("OIDC config KV")}
            className="min-h-96 font-mono text-xs"
            value={configText}
            onChange={(event) => setConfigText(event.target.value)}
            spellCheck={false}
            disabled={saving}
          />
        )}
      </div>
    </Page>
  )
}
