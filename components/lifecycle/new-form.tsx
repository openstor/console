"use client"

import { useState, useEffect, useEffectEvent, useCallback } from "react"
import { useTranslation } from "react-i18next"
import { RiAddLine, RiDeleteBinLine } from "@remixicon/react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { useBucket } from "@/hooks/use-bucket"
import { usePermissions } from "@/hooks/use-permissions"
import { useMessage } from "@/lib/feedback/message"
import { randomUUID } from "@/lib/functions"
import { isMissingBucketConfiguration } from "@/lib/bucket-configuration"
import {
  buildCurrentVersionExpirationRules,
  buildLifecycleFilter,
  buildNoncurrentVersionExpirationRule,
  findIncompleteLifecycleTag,
  getBucketVersioningMode,
  hasCompleteLifecycleTags,
  MAX_LIFECYCLE_RULES,
  type BucketVersioningMode,
} from "@/lib/bucket-lifecycle"

interface LifecycleNewFormProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  bucketName: string | null
  standardAvailable: boolean
  onSuccess?: () => void
}

interface Tag {
  key: string
  value: string
}

export function LifecycleNewForm({
  open,
  onOpenChange,
  bucketName,
  standardAvailable,
  onSuccess,
}: LifecycleNewFormProps) {
  const { t } = useTranslation()
  const message = useMessage()
  const { putBucketLifecycleConfiguration, getBucketVersioning, getBucketLifecycleConfiguration } = useBucket()
  const { checkCapability } = usePermissions()

  const [versionType, setVersionType] = useState("current")
  const [days, setDays] = useState(1)
  const [prefix, setPrefix] = useState("")
  const [expiredDeleteMark, setExpiredDeleteMark] = useState(false)
  const [tags, setTags] = useState<Tag[]>([{ key: "", value: "" }])
  const [versioningMode, setVersioningMode] = useState<BucketVersioningMode>("unversioned")
  const [versioningLoading, setVersioningLoading] = useState(false)
  const [versioningError, setVersioningError] = useState("")
  const [versioningReloadVersion, setVersioningReloadVersion] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [saveError, setSaveError] = useState("")
  const [fieldErrors, setFieldErrors] = useState<{
    days?: string
    tags?: string
    deleteMarker?: string
  }>({})

  const hasVersionHistory = versioningMode !== "unversioned"
  const waitingForVersioning = versioningLoading || Boolean(versioningError)

  const versionOptions = [
    { label: t("Current Version"), value: "current" },
    { label: t("Non-current Version"), value: "non-current" },
  ]

  const loadVersioningStatus = useCallback(async () => {
    if (!bucketName) {
      setVersioningMode("unversioned")
      return
    }
    setVersioningLoading(true)
    setVersioningError("")
    try {
      const resp = await getBucketVersioning(bucketName)
      setVersioningMode(getBucketVersioningMode(resp.Status))
    } catch {
      setVersioningMode("unversioned")
      setVersioningError(t("Unable to load versioning status."))
    } finally {
      setVersioningLoading(false)
    }
  }, [bucketName, getBucketVersioning, t])

  useEffect(() => {
    if (open && standardAvailable) void loadVersioningStatus()
  }, [open, standardAvailable, loadVersioningStatus, versioningReloadVersion])

  useEffect(() => {
    if (!hasVersionHistory) {
      setVersionType("current")
      setExpiredDeleteMark(false)
    }
  }, [hasVersionHistory])

  const resetForm = useEffectEvent(() => {
    setVersionType("current")
    setDays(1)
    setPrefix("")
    setExpiredDeleteMark(false)
    setTags([{ key: "", value: "" }])
    setSaveError("")
    setFieldErrors({})
  })

  useEffect(() => {
    if (open) resetForm()
  }, [open])

  const addTag = () => setTags((prev) => [...prev, { key: "", value: "" }])
  const removeTag = (index: number) => {
    if (tags.length === 1) return
    setTags((prev) => prev.filter((_, i) => i !== index))
    setFieldErrors((current) => ({ ...current, tags: undefined, deleteMarker: undefined }))
  }
  const updateTag = (index: number, field: "key" | "value", value: string) => {
    setTags((prev) => prev.map((tag, i) => (i === index ? { ...tag, [field]: value } : tag)))
    setFieldErrors((current) => ({ ...current, tags: undefined, deleteMarker: undefined }))
  }

  const validate = () => {
    const errors: typeof fieldErrors = {}
    if (!Number.isInteger(days) || days < 1) errors.days = t("Please enter valid days")
    const incompleteTagIndex = findIncompleteLifecycleTag(tags)
    if (incompleteTagIndex >= 0) {
      errors.tags = tags[incompleteTagIndex].key.trim() ? t("Please enter tag value") : t("Please enter key name")
    }
    if (expiredDeleteMark && hasCompleteLifecycleTags(tags)) {
      errors.deleteMarker = `${t("Delete Marker Handling")}: ${t("Tags")} ${t("Unsupported")}`
    }
    setFieldErrors(errors)
    return !errors.days && !errors.tags && !errors.deleteMarker
  }

  const handleSave = async () => {
    if (submitting || !standardAvailable) return
    if (waitingForVersioning) return
    if (!validate()) return
    if (!bucketName) {
      message.error(t("Bucket name is required"))
      return
    }
    setSubmitting(true)
    setSaveError("")
    try {
      let currentConfig: { Rules?: unknown[] } | null = null
      try {
        currentConfig = (await getBucketLifecycleConfiguration(bucketName)) as { Rules?: unknown[] }
      } catch (error) {
        if (!isMissingBucketConfiguration(error, "lifecycle")) throw error
      }
      const filter = buildLifecycleFilter(prefix, tags)
      const baseId = randomUUID()
      const newRules =
        versionType === "non-current"
          ? [buildNoncurrentVersionExpirationRule(baseId, Number(days), filter, expiredDeleteMark)]
          : buildCurrentVersionExpirationRules(baseId, Number(days), filter, expiredDeleteMark)
      if ((currentConfig?.Rules?.length ?? 0) + newRules.length > MAX_LIFECYCLE_RULES) {
        throw new Error(t("Lifecycle configuration cannot contain more than 1000 rules."))
      }
      if (!(await checkCapability("bucket.lifecycle.edit", { bucket: bucketName }))) {
        throw new Error(t("Permission required"))
      }
      await putBucketLifecycleConfiguration(bucketName, { Rules: [...(currentConfig?.Rules ?? []), ...newRules] })
      message.success(t("Create Success"))
      onSuccess?.()
      onOpenChange(false)
    } catch (error) {
      const errorMessage = (error as Error).message || t("Failed to create rule")
      setSaveError(errorMessage)
      message.error(errorMessage)
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (!next && submitting ? undefined : onOpenChange(next))}
      disablePointerDismissal
    >
      <DialogContent className="max-h-[min(90dvh,52rem)] grid-rows-[auto_minmax(0,1fr)_auto] gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Add Lifecycle Rule")}</DialogTitle>
          <DialogDescription className="font-mono break-all">{bucketName}</DialogDescription>
        </DialogHeader>
        <form
          className="contents"
          noValidate
          aria-busy={submitting}
          onSubmit={(event) => {
            event.preventDefault()
            void handleSave()
          }}
        >
          <DialogBody className="min-h-0 space-y-6 overflow-y-auto overscroll-contain">
            {saveError ? (
              <div role="alert" className="border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
                {saveError}
              </div>
            ) : null}
            {versioningError ? (
              <Alert variant="destructive">
                <AlertTitle>{t("Unable to load versioning status.")}</AlertTitle>
                <AlertDescription>{t("Refresh to try again.")}</AlertDescription>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="mt-2"
                  onClick={() => setVersioningReloadVersion((value) => value + 1)}
                >
                  {t("Refresh")}
                </Button>
              </Alert>
            ) : null}
            {versioningLoading ? (
              <p className="text-sm text-muted-foreground" role="status">
                {t("Versioning")}: {t("Loading")}
              </p>
            ) : null}
            <fieldset disabled={submitting} className="min-w-0 space-y-6">
              {hasVersionHistory && (
                <Field>
                  <FieldLabel>{t("Object Version")}</FieldLabel>
                  <FieldContent>
                    <Select value={versionType} onValueChange={(value) => setVersionType(value ?? "")}>
                      <SelectTrigger className="w-full" aria-label={t("Object Version")}>
                        <SelectValue>
                          {versionOptions.find((opt) => opt.value === versionType)?.label ?? null}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {versionOptions.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </FieldContent>
                </Field>
              )}
              <Field>
                <FieldLabel>{t("Time Cycle")}</FieldLabel>
                <FieldDescription>{t("Set the time cycle for the rule")}</FieldDescription>
                <FieldContent>
                  <div className="flex flex-wrap items-center gap-3">
                    <Input
                      id="lifecycle-expire-days"
                      name="lifecycle-expire-days"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      aria-label={t("Days")}
                      aria-invalid={Boolean(fieldErrors.days)}
                      value={days}
                      onChange={(e) => {
                        setDays(Number(e.target.value))
                        setFieldErrors((current) => ({ ...current, days: undefined }))
                      }}
                      className="w-32"
                      placeholder={t("Days")}
                    />
                    <span className="text-sm text-muted-foreground">{t("Days After")}</span>
                  </div>
                </FieldContent>
                <FieldError>{fieldErrors.days}</FieldError>
              </Field>
              <Field>
                <FieldLabel htmlFor="lifecycle-expire-prefix">{t("Prefix")}</FieldLabel>
                <FieldContent>
                  <Input
                    id="lifecycle-expire-prefix"
                    value={prefix}
                    onChange={(e) => setPrefix(e.target.value)}
                    autoComplete="off"
                    placeholder={t("Please enter prefix")}
                    spellCheck={false}
                  />
                </FieldContent>
              </Field>
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <FieldLabel className="text-sm font-medium">{t("Tags")}</FieldLabel>
                  <Button type="button" variant="outline" size="sm" onClick={addTag} disabled={submitting}>
                    <RiAddLine className="size-4" aria-hidden />
                    {t("Add Tag")}
                  </Button>
                </div>
                <div className="space-y-3">
                  {tags.map((tag, index) => (
                    <div key={index} className="grid gap-2 sm:grid-cols-2 sm:items-center sm:gap-4">
                      <Input
                        value={tag.key}
                        onChange={(e) => updateTag(index, "key", e.target.value)}
                        aria-label={`${t("Tag Name")} ${index + 1}`}
                        autoComplete="off"
                        placeholder={t("Tag Name")}
                        spellCheck={false}
                      />
                      <div className="flex items-center gap-2">
                        <Input
                          value={tag.value}
                          onChange={(e) => updateTag(index, "value", e.target.value)}
                          aria-label={`${t("Tag Value")} ${index + 1}`}
                          autoComplete="off"
                          placeholder={t("Tag Value")}
                          className="flex-1"
                          spellCheck={false}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-destructive"
                          disabled={tags.length === 1 || submitting}
                          aria-label={`${t("Delete")} ${t("Tag Name")} ${index + 1}`}
                          onClick={() => removeTag(index)}
                        >
                          <RiDeleteBinLine className="size-4" aria-hidden />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
                <FieldError>{fieldErrors.tags}</FieldError>
              </div>
              {hasVersionHistory && (
                <Field>
                  <label htmlFor="lifecycle-expired-delete-marker" className="flex cursor-pointer items-start gap-3">
                    <Checkbox
                      id="lifecycle-expired-delete-marker"
                      checked={expiredDeleteMark}
                      onCheckedChange={(checked) => {
                        setExpiredDeleteMark(checked === true)
                        setFieldErrors((current) => ({ ...current, deleteMarker: undefined }))
                      }}
                      className="mt-1"
                    />
                    <span>
                      <span className="block text-sm font-medium">{t("Delete Marker Handling")}</span>
                      <span className="block text-xs text-muted-foreground">{t("Expiration Delete Mark")}</span>
                    </span>
                  </label>
                  <FieldError>{fieldErrors.deleteMarker}</FieldError>
                </Field>
              )}
            </fieldset>
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={submitting}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={submitting || waitingForVersioning || !standardAvailable}>
              {submitting ? t("Saving…") : t("Submit")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
