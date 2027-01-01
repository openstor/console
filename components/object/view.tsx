"use client"

import { useFormatBytes } from "@/contexts/storage-unit-context"
import * as React from "react"
import { useTranslation } from "react-i18next"
import { RiDownloadLine } from "@remixicon/react"
import { Button } from "@/components/ui/button"
import { Item, ItemContent, ItemHeader, ItemTitle } from "@/components/ui/item"
import { useObject } from "@/hooks/use-object"
import { useCapabilityChecks, usePermissions } from "@/hooks/use-permissions"
import { useMessage } from "@/lib/feedback/message"
import { downloadUrl } from "@/lib/export-file"
import { getAttachmentContentDisposition } from "@/lib/content-disposition"
import { normalizeDateToIso } from "@/lib/safe-date"
import { formatDateTimeWithOffset } from "@/lib/functions"

interface ObjectViewProps {
  bucketName: string
  objectKey: string
}

export function ObjectView({ bucketName, objectKey }: ObjectViewProps) {
  const { t } = useTranslation()
  const formatBytes = useFormatBytes()
  const message = useMessage()
  const { getObjectInfo, getSignedUrl } = useObject(bucketName)
  const { canCapability, checkCapability } = usePermissions()
  const context = { bucket: bucketName, objectKey }
  const canDownload = canCapability("objects.download", context)
  useCapabilityChecks(objectKey ? [{ capability: "objects.download", context }] : [])
  const [attempt, setAttempt] = React.useState(0)
  const request = React.useMemo(() => ({ bucketName, objectKey, attempt }), [bucketName, objectKey, attempt])
  const [result, setResult] = React.useState<{
    request: typeof request
    object: Record<string, unknown> | null
  } | null>(null)
  const current = result?.request === request ? result : null
  const object = current?.object

  React.useEffect(() => {
    if (!request.objectKey) return
    let active = true
    getObjectInfo(request.objectKey).then(
      (info) => {
        if (active) setResult({ request, object: info })
      },
      () => {
        if (active) setResult({ request, object: null })
      },
    )
    return () => {
      active = false
    }
  }, [request, getObjectInfo])

  const download = async () => {
    if (!canDownload || !objectKey) return
    try {
      if (!(await checkCapability("objects.download", context))) {
        message.error(t("Access Denied"))
        return
      }
      const filename = objectKey.split("/").pop() ?? ""
      const url = await getSignedUrl(objectKey, 3600, getAttachmentContentDisposition(filename))
      downloadUrl(url, filename)
      message.success(t("Download ready"))
    } catch (err) {
      message.error((err as Error)?.message ?? t("Download Failed"))
    }
  }

  const objectSize = typeof object?.ContentLength === "number" ? object.ContentLength : undefined
  const lastModified = normalizeDateToIso((object?.LastModified as string | Date | undefined) ?? undefined)

  const metadata = [
    [t("Object Name"), <bdi key="name">{String(object?.Key ?? objectKey)}</bdi>],
    [
      t("Object Size"),
      <span key="size" title={objectSize?.toString()}>
        {formatBytes(objectSize, "-")}
      </span>,
    ],
    [t("Object Type"), <bdi key="type">{String(object?.ContentType ?? "-")}</bdi>],
    ["ETag", <bdi key="etag">{String(object?.ETag ?? "-")}</bdi>],
    [
      t("Last Modified Time"),
      <time key="modified" dateTime={lastModified || undefined} title={lastModified || undefined} dir="ltr">
        {formatDateTimeWithOffset(lastModified, "-")}
      </time>,
    ],
  ] as const

  return (
    <div className="min-w-0 space-y-4">
      {canDownload ? (
        <Button variant="outline" size="sm" onClick={download}>
          <RiDownloadLine className="size-4" aria-hidden />
          {t("Download")}
        </Button>
      ) : null}

      <Item variant="outline" className="min-w-0 flex-col items-stretch gap-4">
        <ItemHeader className="items-center">
          <ItemTitle>{t("Info")}</ItemTitle>
        </ItemHeader>
        <ItemContent className="min-w-0 text-sm">
          {objectKey && !current ? (
            <p className="text-muted-foreground" role="status">
              {t("Loading")}
            </p>
          ) : current && !object ? (
            <div role="alert" className="flex flex-wrap items-center gap-3">
              <p className="text-destructive">{t("Failed to fetch object info")}</p>
              <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
                {t("Retry")}
              </Button>
            </div>
          ) : object ? (
            <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
              {metadata.map(([label, value]) => (
                <React.Fragment key={label}>
                  <dt className="font-medium text-muted-foreground">{label}</dt>
                  <dd className="[overflow-wrap:anywhere] sm:text-end">{value}</dd>
                </React.Fragment>
              ))}
            </dl>
          ) : null}
        </ItemContent>
      </Item>
    </div>
  )
}
