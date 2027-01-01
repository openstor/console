"use client"

import * as React from "react"
import { useTranslation } from "react-i18next"
import { RiAddLine, RiRefreshLine, RiDeleteBin5Line } from "@remixicon/react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { DataTable } from "@/components/data-table/data-table"
import { useDataTable } from "@/hooks/use-data-table"
import { useBucket } from "@/hooks/use-bucket"
import { usePermissions } from "@/hooks/use-permissions"
import { LifecycleNewForm } from "@/components/lifecycle/new-form"
import { useDialog } from "@/lib/feedback/dialog"
import { useMessage } from "@/lib/feedback/message"
import { isMissingBucketConfiguration, removeMatchingBucketRule } from "@/lib/bucket-configuration"
import { getLifecycleActions, lifecycleRowKey, type LifecycleRule, type LifecycleAction } from "@/lib/lifecycle-display"
import type { ColumnDef } from "@tanstack/react-table"

interface BucketLifecycleTabProps {
  bucketName: string
  hideTitle?: boolean
  renderHeader?: (actions: React.ReactNode) => React.ReactNode
}

export function BucketLifecycleTab({ bucketName, hideTitle = false, renderHeader }: BucketLifecycleTabProps) {
  const { t } = useTranslation()
  const message = useMessage()
  const dialog = useDialog()
  const { canCapability, checkCapability } = usePermissions()
  const { getBucketLifecycleConfiguration, deleteBucketLifecycle, putBucketLifecycleConfiguration } = useBucket()
  const lifecycleContext = React.useMemo(() => ({ bucket: bucketName }), [bucketName])
  const canEditLifecycle = canCapability("bucket.lifecycle.edit", lifecycleContext)

  const [rules, setRules] = React.useState<LifecycleRule[]>([])
  const [loading, setLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState("")
  const [mutatingRuleId, setMutatingRuleId] = React.useState<string | null>(null)
  const [newFormOpen, setNewFormOpen] = React.useState(false)
  const requestVersionRef = React.useRef(0)

  const loadData = React.useCallback(async () => {
    const requestVersion = ++requestVersionRef.current
    const isCurrent = () => requestVersion === requestVersionRef.current
    setLoading(true)
    try {
      const response = await getBucketLifecycleConfiguration(bucketName)
      if (!isCurrent()) return
      setRules(response?.Rules ?? [])
      setLoadError("")
    } catch (error) {
      if (!isCurrent()) return
      if (isMissingBucketConfiguration(error, "lifecycle")) {
        setRules([])
        setLoadError("")
      } else {
        setLoadError(t("Unable to load lifecycle rules. Refresh before making changes."))
      }
    } finally {
      if (isCurrent()) setLoading(false)
    }
  }, [bucketName, getBucketLifecycleConfiguration, t])

  React.useEffect(() => {
    void loadData()
    return () => {
      requestVersionRef.current += 1
    }
  }, [loadData])

  const canDeleteRule = React.useCallback(
    (row: LifecycleRule) => {
      void row
      return canEditLifecycle && mutatingRuleId === null && !loading && !loadError
    },
    [canEditLifecycle, loading, loadError, mutatingRuleId],
  )

  const handleRowDelete = React.useCallback(
    async (row: LifecycleRule) => {
      if (!canDeleteRule(row)) return
      setMutatingRuleId(lifecycleRowKey(row))
      try {
        if (!(await checkCapability("bucket.lifecycle.edit", { bucket: bucketName }))) {
          throw new Error(t("Permission required"))
        }
        const current = await getBucketLifecycleConfiguration(bucketName)
        const remaining = removeMatchingBucketRule<LifecycleRule>(current?.Rules ?? [], row)
        if (!remaining) throw new Error(t("Configuration changed. Refresh and try again."))
        if (remaining.length === 0) await deleteBucketLifecycle(bucketName)
        else await putBucketLifecycleConfiguration(bucketName, { Rules: remaining })
        message.success(t("Delete Success"))
        await loadData()
      } catch (error) {
        message.error((error as Error).message || t("Delete Failed"))
      } finally {
        setMutatingRuleId(null)
      }
    },
    [
      bucketName,
      canDeleteRule,
      checkCapability,
      deleteBucketLifecycle,
      getBucketLifecycleConfiguration,
      loadData,
      message,
      putBucketLifecycleConfiguration,
      t,
    ],
  )

  const confirmDelete = React.useCallback(
    (row: LifecycleRule) => {
      dialog.error({
        title: t("Warning"),
        content: `${t("Are you sure you want to delete this rule?")} ${row.ID ?? t("Unnamed rule")} · ${bucketName}`,
        positiveText: t("Delete Rule"),
        negativeText: t("Cancel"),
        onPositiveClick: () => handleRowDelete(row),
      })
    },
    [bucketName, dialog, t, handleRowDelete],
  )

  const actionValue = React.useCallback(
    (action: LifecycleAction, field: "type" | "version" | "deleteMarker" | "timeCycle") => {
      switch (field) {
        case "type":
          return t(action.type)
        case "version":
          return t(action.version)
        case "deleteMarker":
          return action.deleteMarker ? t("On") : t("Off")
        default:
          if (action.hours != null) return `${action.hours} ${t("Hours")}`
          return action.days != null
            ? `${action.days} ${t("Days")}`
            : ((action.date instanceof Date ? action.date.toISOString() : action.date) ?? "--")
      }
    },
    [t],
  )

  const columns: ColumnDef<LifecycleRule>[] = React.useMemo(
    () => [
      {
        accessorKey: "ID",
        header: () => t("Rule ID"),
        cell: ({ row }) => (
          <span className="block min-w-28 max-w-52 font-medium whitespace-normal [overflow-wrap:anywhere]">
            {row.original.ID || t("Unnamed rule")}
          </span>
        ),
      },
      {
        id: "prefix",
        header: () => t("Prefix"),
        accessorFn: (row) => row.Filter?.Prefix || row.Filter?.And?.Prefix || "",
        cell: ({ row }) => {
          const { Filter } = row.original
          const tags = row.original.Filter?.And?.Tags ?? (Filter?.Tag ? [Filter.Tag] : [])
          return (
            <div className="min-w-28 max-w-52 space-y-2 whitespace-normal [overflow-wrap:anywhere]">
              <bdi className="font-mono text-xs">{Filter?.Prefix || Filter?.And?.Prefix || "--"}</bdi>
              {tags.length > 0 ? (
                <div>
                  <p className="text-xs text-muted-foreground">{t("Tags")}</p>
                  <ul className="space-y-1 font-mono text-xs">
                    {tags.map(({ Key, Value }, index) => (
                      <li key={index}>
                        <bdi>
                          {Key}: {Value}
                        </bdi>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          )
        },
      },
      {
        id: "lifecycle-actions",
        header: () => t("Lifecycle"),
        enableSorting: false,
        cell: ({ row }) => (
          <div className="min-w-56 max-w-md divide-y whitespace-normal [overflow-wrap:anywhere]">
            {getLifecycleActions(row.original).map((action, index) => (
              <div
                key={index}
                className="grid gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_minmax(0,auto)] sm:gap-4"
              >
                <div className="space-y-1">
                  <p className="font-medium">
                    {actionValue(action, "type")}
                    {action.tier && (
                      <>
                        {" "}
                        · <bdi>{action.tier}</bdi>
                      </>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("Version")}: {actionValue(action, "version")}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {t("Expiration Delete Mark")}: {actionValue(action, "deleteMarker")}
                  </p>
                </div>
                <div className="sm:text-end">
                  <p className="text-xs text-muted-foreground">{t("Time Cycle")}</p>
                  <p className="mt-1 tabular-nums">{actionValue(action, "timeCycle")}</p>
                </div>
              </div>
            ))}
          </div>
        ),
      },
      {
        id: "status",
        header: () => t("Status"),
        cell: ({ row }) => (
          <Badge variant={row.original.Status === "Enabled" ? "secondary" : "outline"}>
            {row.original.Status === "Enabled"
              ? t("Enabled")
              : row.original.Status === "Disabled"
                ? t("Disabled")
                : (row.original.Status ?? "-")}
          </Badge>
        ),
      },
      {
        id: "actions",
        header: () => t("Actions"),
        enableSorting: false,
        cell: ({ row }) => (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => confirmDelete(row.original)}
            disabled={!canDeleteRule(row.original)}
          >
            <RiDeleteBin5Line className="size-4" aria-hidden />
            <span>{t("Delete")}</span>
          </Button>
        ),
      },
    ],
    [actionValue, canDeleteRule, confirmDelete, t],
  )

  const { table } = useDataTable<LifecycleRule>({
    data: rules,
    columns,
    getRowId: (row) => lifecycleRowKey(row),
  })

  const actions = (
    <>
      <Button variant="outline" onClick={() => void loadData()} disabled={loading}>
        <RiRefreshLine className="size-4" aria-hidden />
        <span>{t("Refresh")}</span>
      </Button>
      <Button
        onClick={() => setNewFormOpen(true)}
        disabled={!canEditLifecycle || loading || Boolean(loadError) || mutatingRuleId !== null}
      >
        <RiAddLine className="size-4" aria-hidden />
        <span>{t("Add Rule")}</span>
      </Button>
    </>
  )

  return (
    <div className="space-y-4">
      {!hideTitle ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-heading text-xl font-semibold tracking-tight">{t("Lifecycle")}</h2>
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        </div>
      ) : renderHeader ? (
        renderHeader(actions)
      ) : null}
      {loadError ? (
        <Alert variant="destructive">
          <AlertTitle>{t("Unable to load lifecycle rules. Refresh before making changes.")}</AlertTitle>
          <AlertDescription className="[overflow-wrap:anywhere]">{bucketName}</AlertDescription>
        </Alert>
      ) : (
        <DataTable
          table={table}
          isLoading={loading}
          caption={t("Lifecycle")}
          emptyDescription={t("No lifecycle rules configured.")}
        />
      )}
      <LifecycleNewForm
        open={newFormOpen}
        onOpenChange={setNewFormOpen}
        bucketName={bucketName}
        standardAvailable={!loading && !loadError}
        onSuccess={loadData}
      />
    </div>
  )
}
