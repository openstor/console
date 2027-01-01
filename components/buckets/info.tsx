"use client"

import { useFormatBytes } from "@/contexts/storage-unit-context"
import { SectionNavigation } from "@/components/section-navigation"
import * as React from "react"
import Link from "next/link"
import { useTranslation } from "react-i18next"
import { RiAddLine, RiArrowRightSLine, RiCloseLine, RiEdit2Line } from "@remixicon/react"
import { useBucket } from "@/hooks/use-bucket"
import { usePermissions } from "@/hooks/use-permissions"
import { BucketSettingRow, BucketSettingsSection } from "@/components/buckets/settings-layout"
import { Button } from "@/components/ui/button"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Switch } from "@/components/ui/switch"
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/dialog"
import { useMessage } from "@/lib/feedback/message"
import { getAccountBucketDisplayUsage } from "@/lib/account-bucket-usage"
import {
  buildBucketQuotaPayload,
  resolveBucketQuotaUsage,
  type BucketQuotaInfo,
  formatQuotaFormFields,
  parseQuotaBytes,
} from "@/lib/bucket-quota"
import { detectBucketPolicy, setBucketPolicy, type BucketPolicyType } from "@/lib/bucket-policy"
import { isMissingBucketConfiguration, type BucketConfigurationKind } from "@/lib/bucket-configuration"
import { cn } from "@/lib/utils"
import { loadRuntimeConfig } from "@/lib/runtime-config"

interface BucketInfoProps {
  bucketName: string
}

interface Tag {
  Key: string
  Value: string
}

type BucketSettingKey = "policy" | "tagging" | "objectLock" | "versioning" | "quota"
type BucketMutation = "policy" | "tagging" | "versioning" | "quota" | "retention"

const UNAVAILABLE = Symbol("unavailable")

export function BucketInfo({ bucketName }: BucketInfoProps) {
  const { t } = useTranslation()
  const formatBytes = useFormatBytes()
  const message = useMessage()
  const bucketApi = useBucket()
  const { getBucketPolicy, getBucketTagging, getObjectLockConfiguration, getBucketVersioning, getBucketQuota } =
    bucketApi
  const { canAccessPath, canCapability, checkCapability, fetchUserPolicy, userInfo } = usePermissions()
  const lifecycleHref = `/lifecycle?bucket=${encodeURIComponent(bucketName)}`
  const bucketContext = React.useMemo(() => ({ bucket: bucketName }), [bucketName])
  const canPutBucketPolicy = canCapability("bucket.policy.put", bucketContext)
  const canDeleteBucketPolicy = canCapability("bucket.policy.delete", bucketContext)
  const canEditBucketPolicy = canPutBucketPolicy || canDeleteBucketPolicy
  const canEditTags = canCapability("bucket.tag.edit", bucketContext)
  const canEditVersioning = canCapability("bucket.versioning.edit", bucketContext)
  const canEditQuota = canCapability("bucket.quota.edit", bucketContext)
  const canEditObjectLock = canCapability("bucket.objectLock.edit", bucketContext)

  const [policy, setPolicy] = React.useState<string | null>(null)
  const [policyType, setPolicyType] = React.useState<BucketPolicyType | "custom">("private")
  const [tags, setTags] = React.useState<Tag[]>([])
  const [objectLock, setObjectLock] = React.useState<boolean | null>(null)
  const [versioning, setVersioning] = React.useState<string | null>(null)
  const [quotaInfo, setQuotaInfo] = React.useState<BucketQuotaInfo | null>(null)
  const [quotaSupported, setQuotaSupported] = React.useState<boolean | null>(null)
  const [retentionMode, setRetentionMode] = React.useState<string | null>(null)
  const [retentionPeriod, setRetentionPeriod] = React.useState<number | null>(null)
  const [retentionUnit, setRetentionUnit] = React.useState<string | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [loadedBucket, setLoadedBucket] = React.useState<string | null>(null)
  const [readErrors, setReadErrors] = React.useState<Partial<Record<BucketSettingKey, string>>>({})
  const [pendingVersioning, setPendingVersioning] = React.useState<boolean | null>(null)
  const [versioningError, setVersioningError] = React.useState("")
  const versioningSwitchRef = React.useRef<HTMLButtonElement | null>(null)
  const [mutation, setMutation] = React.useState<BucketMutation | null>(null)
  const requestVersionRef = React.useRef(0)
  const mutationRef = React.useRef<BucketMutation | null>(null)

  const beginMutation = React.useCallback((next: BucketMutation) => {
    if (mutationRef.current) return false
    mutationRef.current = next
    setMutation(next)
    return true
  }, [])

  const finishMutation = React.useCallback(() => {
    mutationRef.current = null
    setMutation(null)
  }, [])

  const [showPolicyModal, setShowPolicyModal] = React.useState(false)
  const [policyFormPolicy, setPolicyFormPolicy] = React.useState<BucketPolicyType | "custom">("private")
  const [policyFormContent, setPolicyFormContent] = React.useState("{}")
  const [policyFormError, setPolicyFormError] = React.useState("")

  const [showTagModal, setShowTagModal] = React.useState(false)
  const [tagFormKey, setTagFormKey] = React.useState("")
  const [tagFormValue, setTagFormValue] = React.useState("")
  const [editingTagIndex, setEditingTagIndex] = React.useState(-1)

  const [showQuotaModal, setShowQuotaModal] = React.useState(false)
  const [quotaFormEnabled, setQuotaFormEnabled] = React.useState(false)
  const [quotaFormSize, setQuotaFormSize] = React.useState("1")
  const [quotaFormUnit, setQuotaFormUnit] = React.useState("GiB")
  const [quotaFormError, setQuotaFormError] = React.useState("")

  const [showRetentionModal, setShowRetentionModal] = React.useState(false)
  const [retentionFormMode, setRetentionFormMode] = React.useState("GOVERNANCE")
  const [retentionFormUnit, setRetentionFormUnit] = React.useState("Days")
  const [retentionPeriodInput, setRetentionPeriodInput] = React.useState("")
  const [retentionFormError, setRetentionFormError] = React.useState("")
  const [deleteTagIndex, setDeleteTagIndex] = React.useState<number | null>(null)

  React.useEffect(() => {
    let cancelled = false
    loadRuntimeConfig()
      .then((cfg) => {
        if (!cancelled)
          setQuotaSupported(cfg.capabilities.erasure === true || cfg.capabilities.distributedErasure === true)
      })
      .catch(() => {
        if (!cancelled) setQuotaSupported(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const fetchData = React.useCallback(async () => {
    if (!bucketName || quotaSupported === null) return
    const requestVersion = ++requestVersionRef.current
    setLoading(true)
    try {
      const results = await Promise.allSettled([
        getBucketPolicy(bucketName),
        getBucketTagging(bucketName),
        getObjectLockConfiguration(bucketName),
        getBucketVersioning(bucketName),
        quotaSupported ? getBucketQuota(bucketName) : Promise.resolve(null),
      ])
      if (requestVersion !== requestVersionRef.current) return

      const nextErrors: Partial<Record<BucketSettingKey, string>> = {}
      const readSetting = <T,>(
        result: PromiseSettledResult<unknown>,
        key: BucketSettingKey,
        kind: BucketConfigurationKind | null,
        missingValue: T,
      ): T | typeof UNAVAILABLE => {
        if (result.status === "fulfilled" && result.value !== undefined) return result.value as T
        if (result.status === "rejected" && kind && isMissingBucketConfiguration(result.reason, kind)) {
          return missingValue
        }
        nextErrors[key] = t("Unable to load this setting. Refresh before making changes.")
        return UNAVAILABLE
      }

      const p = readSetting<Record<string, unknown> | null>(results[0], "policy", "policy", null)
      const tagResp = readSetting<{ TagSet?: Array<{ Key?: string; Value?: string }> } | null>(
        results[1],
        "tagging",
        "tagging",
        null,
      )
      const lockResp = readSetting<Record<string, unknown> | null>(results[2], "objectLock", "objectLock", null)
      const verResp = readSetting<{ Status?: string } | null>(results[3], "versioning", null, null)
      const quotaResp = quotaSupported ? readSetting<BucketQuotaInfo | null>(results[4], "quota", "quota", null) : null

      if (p !== UNAVAILABLE) {
        const policyStr = (p as { Policy?: string } | null)?.Policy ?? null
        setPolicy(policyStr)

        if (policyStr) {
          try {
            const parsed = JSON.parse(policyStr) as { Statement?: unknown[] }
            const detected = detectBucketPolicy(
              (parsed.Statement ?? []) as Parameters<typeof detectBucketPolicy>[0],
              bucketName,
              "",
            )
            setPolicyType(detected === "none" ? "custom" : detected)
          } catch {
            setPolicyType("custom")
          }
        } else {
          setPolicyType("private")
        }
      }

      if (tagResp !== UNAVAILABLE) {
        setTags(
          tagResp?.TagSet?.map((x) => ({
            Key: x.Key ?? "",
            Value: x.Value ?? "",
          })) ?? [],
        )
      }

      if (lockResp !== UNAVAILABLE) {
        const lockCfg = lockResp as {
          ObjectLockConfiguration?: {
            ObjectLockEnabled?: string
            Rule?: { DefaultRetention?: { Mode?: string; Days?: number; Years?: number } }
          }
        }
        const lockEnabled = lockCfg?.ObjectLockConfiguration?.ObjectLockEnabled === "Enabled"
        setObjectLock(lockEnabled)

        if (lockEnabled) {
          const rule = lockCfg?.ObjectLockConfiguration?.Rule?.DefaultRetention
          if (rule) {
            setRetentionMode(rule.Mode ?? null)
            setRetentionPeriod(rule.Days ?? rule.Years ?? null)
            setRetentionUnit(rule.Years ? "Years" : rule.Days ? "Days" : null)
          } else {
            setRetentionMode(null)
            setRetentionPeriod(null)
            setRetentionUnit(null)
          }
        } else {
          setRetentionMode(null)
          setRetentionPeriod(null)
          setRetentionUnit(null)
        }
      }

      if (verResp !== UNAVAILABLE) setVersioning(verResp?.Status ?? null)
      if (quotaResp !== UNAVAILABLE) setQuotaInfo(quotaResp)
      setReadErrors(nextErrors)
      setLoadedBucket(bucketName)
    } finally {
      if (requestVersion === requestVersionRef.current) setLoading(false)
    }
  }, [
    bucketName,
    getBucketPolicy,
    getBucketQuota,
    getBucketTagging,
    getBucketVersioning,
    getObjectLockConfiguration,
    t,
    quotaSupported,
  ])

  React.useEffect(() => {
    setShowPolicyModal(false)
    setShowTagModal(false)
    setShowQuotaModal(false)
    setShowRetentionModal(false)
    setDeleteTagIndex(null)
    setPendingVersioning(null)
    setVersioningError("")
    mutationRef.current = null
    setMutation(null)
    fetchData()
    return () => {
      requestVersionRef.current += 1
    }
  }, [fetchData])

  const openPolicyModal = () => {
    if (!canEditBucketPolicy || readErrors.policy || loading || mutation) return
    setPolicyFormPolicy(policyType)
    setPolicyFormContent(policy ?? "{}")
    setPolicyFormError("")
    setShowPolicyModal(true)
  }

  const submitPolicy = async () => {
    if (policyFormPolicy === "custom") {
      try {
        const parsed = JSON.parse(policyFormContent) as unknown
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error()
      } catch {
        setPolicyFormError(t("Policy format is invalid. Please check the JSON syntax."))
        document.getElementById("bucket-policy-content")?.focus()
        return
      }
    }
    setPolicyFormError("")
    if (!beginMutation("policy")) return
    try {
      if (
        !(await checkCapability(policyFormPolicy === "private" ? "bucket.policy.delete" : "bucket.policy.put", {
          bucket: bucketName,
        }))
      )
        throw new Error(t("Permission required"))
      if (policyFormPolicy === "private" && !canDeleteBucketPolicy) {
        message.error(t("Edit Failed"))
        return
      }
      if (policyFormPolicy !== "private" && !canPutBucketPolicy) {
        message.error(t("Edit Failed"))
        return
      }

      if (policyFormPolicy === "private") {
        await bucketApi.deleteBucketPolicy(bucketName)
      } else if (policyFormPolicy === "custom") {
        JSON.parse(policyFormContent)
        await bucketApi.putBucketPolicy(bucketName, policyFormContent)
      } else {
        const statements = setBucketPolicy([], policyFormPolicy as BucketPolicyType, bucketName, "")
        await bucketApi.putBucketPolicy(bucketName, JSON.stringify({ Version: "2012-10-17", Statement: statements }))
      }
      message.success(t("Edit Success"))
      setShowPolicyModal(false)
      await fetchUserPolicy()
      await fetchData()
    } catch (err) {
      message.error(`${t("Edit Failed")}: ${(err as Error).message}`)
    } finally {
      finishMutation()
    }
  }

  const openTagModal = (index = -1) => {
    if (!canEditTags || readErrors.tagging || loading || mutation) return
    setEditingTagIndex(index)
    if (index >= 0 && tags[index]) {
      setTagFormKey(tags[index].Key)
      setTagFormValue(tags[index].Value)
    } else {
      setTagFormKey("")
      setTagFormValue("")
    }
    setShowTagModal(true)
  }

  const submitTag = async () => {
    if (!canEditTags) return
    if (!tagFormKey.trim() || !tagFormValue.trim()) {
      message.error(t("Please fill in complete tag information"))
      return
    }
    if (!beginMutation("tagging")) return
    try {
      if (!(await checkCapability("bucket.tag.edit", { bucket: bucketName }))) throw new Error(t("Permission required"))
      const latestResponse = await getBucketTagging(bucketName).catch((error: unknown) => {
        if (isMissingBucketConfiguration(error, "tagging")) return null
        throw error
      })
      const latest = latestResponse?.TagSet?.map((item) => ({ Key: item.Key ?? "", Value: item.Value ?? "" })) ?? []
      const nextKey = tagFormKey.trim()
      const nextValue = tagFormValue.trim()
      const editingTag = editingTagIndex >= 0 ? tags[editingTagIndex] : null

      if (editingTag) {
        const matches = latest.filter((item) => item.Key === editingTag.Key)
        if (matches.length !== 1) throw new Error(t("Configuration changed. Refresh and try again."))
        if (nextKey !== editingTag.Key && latest.some((item) => item.Key === nextKey)) {
          throw new Error(t("Tag key already exists"))
        }
      } else if (latest.some((item) => item.Key === nextKey)) {
        throw new Error(t("Tag key already exists"))
      }

      const next = editingTag
        ? latest.map((item) => (item.Key === editingTag.Key ? { Key: nextKey, Value: nextValue } : item))
        : [...latest, { Key: nextKey, Value: nextValue }]
      await bucketApi.putBucketTagging(bucketName, { TagSet: next })
      message.success(t("Tag Update Success"))
      setShowTagModal(false)
      await fetchData()
    } catch (err) {
      message.error(`${t("Tag Update Failed")}: ${(err as Error).message}`)
    } finally {
      finishMutation()
    }
  }

  const confirmDeleteTag = async () => {
    if (!canEditTags) return
    if (deleteTagIndex === null) return
    if (!beginMutation("tagging")) return
    try {
      if (!(await checkCapability("bucket.tag.edit", { bucket: bucketName }))) throw new Error(t("Permission required"))
      const target = tags[deleteTagIndex]
      if (!target) throw new Error(t("Configuration changed. Refresh and try again."))
      const latestResponse = await getBucketTagging(bucketName)
      const latest = latestResponse?.TagSet?.map((item) => ({ Key: item.Key ?? "", Value: item.Value ?? "" })) ?? []
      const matches = latest.filter((item) => item.Key === target.Key)
      if (matches.length !== 1) throw new Error(t("Configuration changed. Refresh and try again."))
      const next = latest.filter((item) => item.Key !== target.Key)
      if (next.length === 0) {
        await bucketApi.deleteBucketTagging(bucketName)
      } else {
        await bucketApi.putBucketTagging(bucketName, { TagSet: next })
      }
      message.success(t("Tag Update Success"))
      setDeleteTagIndex(null)
      await fetchData()
    } catch (err) {
      message.error(t("Tag Delete Failed", { error: (err as Error).message }))
    } finally {
      finishMutation()
    }
  }

  const versioningDisabled =
    !canEditVersioning ||
    Boolean(readErrors.versioning || readErrors.objectLock) ||
    Boolean(objectLock) ||
    loading ||
    mutation !== null

  const handleVersionToggle = (enabled: boolean) => {
    if (versioningDisabled || enabled === (versioning === "Enabled")) return
    setVersioningError("")
    setPendingVersioning(enabled)
  }

  const confirmVersioning = async () => {
    if (pendingVersioning === null || versioningDisabled) return
    if (!beginMutation("versioning")) return
    const requestVersion = requestVersionRef.current
    const next = pendingVersioning ? "Enabled" : "Suspended"
    setVersioningError("")
    try {
      if (!(await checkCapability("bucket.versioning.edit", { bucket: bucketName })))
        throw new Error(t("Permission required"))
      await bucketApi.putBucketVersioning(bucketName, next)
      if (requestVersion !== requestVersionRef.current) return
      setVersioning(next)
      setPendingVersioning(null)
      message.success(t("Edit Success"))
    } catch (err) {
      if (requestVersion !== requestVersionRef.current) return
      setVersioningError(`${t("Edit Failed")}: ${(err as Error).message}`)
    } finally {
      if (requestVersion === requestVersionRef.current) finishMutation()
    }
  }

  const openQuotaModal = () => {
    if (quotaSupported !== true || !canEditQuota || readErrors.quota || loading || mutation) return
    setQuotaFormError("")
    if (quotaInfo?.quota && quotaInfo.quota > 0) {
      const formatted = formatQuotaFormFields(quotaInfo.quota)
      setQuotaFormEnabled(true)
      setQuotaFormSize(formatted.size)
      setQuotaFormUnit(formatted.unit)
    } else {
      setQuotaFormEnabled(false)
      setQuotaFormSize("1")
      setQuotaFormUnit("GiB")
    }
    setShowQuotaModal(true)
  }

  const submitQuota = async () => {
    if (quotaSupported !== true || !canEditQuota) return
    const parsedQuota = parseQuotaBytes(quotaFormSize, quotaFormUnit)
    if (quotaFormEnabled && parsedQuota === null) {
      setQuotaFormError(t("Enter a valid positive quota."))
      document.getElementById("bucket-quota-size")?.focus()
      return
    }
    setQuotaFormError("")
    if (!beginMutation("quota")) return
    try {
      if (!(await checkCapability("bucket.quota.edit", { bucket: bucketName })))
        throw new Error(t("Permission required"))
      if (!quotaFormEnabled) {
        await bucketApi.deleteBucketQuota(bucketName)
      } else {
        if (parsedQuota === null) {
          setQuotaFormError(t("Enter a valid positive quota."))
          return
        }
        await bucketApi.putBucketQuota(bucketName, buildBucketQuotaPayload(parsedQuota, "hard"))
      }
      message.success(t("Edit Success"))
      setShowQuotaModal(false)
      await fetchData()
    } catch (err) {
      message.error(`${t("Edit Failed")}: ${(err as Error).message}`)
    } finally {
      finishMutation()
    }
  }

  const openRetentionModal = () => {
    if (!canEditObjectLock || readErrors.objectLock || loading || mutation) return
    if (!objectLock) {
      message.error(t("Object lock is not enabled, cannot set retention"))
      return
    }
    setRetentionFormMode(retentionMode ?? "GOVERNANCE")
    setRetentionFormUnit(retentionUnit ?? "Days")
    setRetentionPeriodInput(retentionPeriod != null ? String(retentionPeriod) : "")
    setRetentionFormError("")
    setShowRetentionModal(true)
  }

  const submitRetention = async () => {
    if (!canEditObjectLock) return
    const mode = retentionFormMode
    const unit = retentionFormUnit
    const period = Number(retentionPeriodInput)
    if (!Number.isSafeInteger(period) || period <= 0) {
      setRetentionFormError(t("Please fill in complete retention information"))
      document.getElementById("bucket-retention-period")?.focus()
      return
    }
    setRetentionFormError("")
    if (!beginMutation("retention")) return
    try {
      if (!(await checkCapability("bucket.objectLock.edit", { bucket: bucketName })))
        throw new Error(t("Permission required"))
      await bucketApi.putObjectLockConfiguration(bucketName, {
        ObjectLockEnabled: "Enabled",
        Rule: {
          DefaultRetention: {
            Mode: mode,
            Days: unit === "Days" ? period : undefined,
            Years: unit === "Years" ? period : undefined,
          },
        },
      })
      message.success(t("Edit Success"))
      setShowRetentionModal(false)
      await fetchData()
    } catch (err) {
      message.error(`${t("Edit Failed")}: ${(err as Error).message}`)
    } finally {
      finishMutation()
    }
  }

  const bucketSizeBytes = React.useMemo(
    () => getAccountBucketDisplayUsage(userInfo).get(bucketName)?.sizeBytes,
    [bucketName, userInfo],
  )
  const quotaUsage = React.useMemo(
    () => resolveBucketQuotaUsage(quotaInfo, bucketSizeBytes),
    [bucketSizeBytes, quotaInfo],
  )

  const policyLabel =
    policyType === "custom"
      ? t("Custom")
      : policyType === "public"
        ? t("Public")
        : policyType === "private"
          ? t("Private")
          : policyType

  const initialLoading = loading && loadedBucket !== bucketName
  const readErrorProps = (key: BucketSettingKey) =>
    readErrors[key]
      ? {
          error: readErrors[key],
          errorTitle: t("Configuration unavailable"),
          retryLabel: t("Refresh"),
          onRetry: loading ? undefined : fetchData,
        }
      : {}
  const settingsNav = [
    { href: "#access-sharing", label: t("Access & Sharing") },
    { href: "#data-protection", label: t("Data Protection") },
    { href: "#capacity-metadata", label: t("Capacity & Metadata") },
    { href: "#automation", label: t("Automation") },
  ]

  const policyLabels: Partial<Record<BucketPolicyType | "custom", string>> = {
    public: t("Public"),
    private: t("Private"),
    custom: t("Custom"),
  }

  if (initialLoading) {
    return (
      <div className="flex items-center justify-center py-16" role="status" aria-live="polite">
        <Spinner className="size-8 text-muted-foreground" aria-label={t("Loading")} />
      </div>
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-8">
      <SectionNavigation items={settingsNav} />

      <div className="min-w-0 max-w-5xl space-y-8" aria-busy={loading || mutation !== null}>
        <BucketSettingsSection
          id="access-sharing"
          title={t("Access & Sharing")}
          description={t("Controls anonymous and authenticated access to objects in this bucket.")}
        >
          <BucketSettingRow
            title={t("Access Policy")}
            description={t("Controls anonymous and authenticated access to objects in this bucket.")}
            status={readErrors.policy ? t("Unavailable") : policyLabel}
            statusVariant={readErrors.policy ? "destructive" : policyType === "public" ? "destructive" : "outline"}
            action={
              canEditBucketPolicy ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openPolicyModal}
                  disabled={Boolean(readErrors.policy) || loading || mutation !== null}
                  aria-label={`${t("Edit")} ${t("Access Policy")}`}
                >
                  <RiEdit2Line className="size-4" aria-hidden />
                  {t("Edit")}
                </Button>
              ) : null
            }
            {...readErrorProps("policy")}
          />
        </BucketSettingsSection>

        <BucketSettingsSection
          id="data-protection"
          title={t("Data Protection")}
          description={t("Manage versioning, object lock, and default retention.")}
        >
          <BucketSettingRow
            title={t("Versioning")}
            description={
              (objectLock ?? false)
                ? t("Versioning stays enabled while Object Lock is active.")
                : t("Keep previous object versions and recover from overwrites or deletes.")
            }
            status={
              readErrors.versioning
                ? t("Unavailable")
                : versioning === "Enabled"
                  ? t("Enabled")
                  : versioning === "Suspended"
                    ? t("Suspended")
                    : t("Not Configured")
            }
            statusVariant={readErrors.versioning ? "destructive" : versioning === "Enabled" ? "secondary" : "outline"}
            action={
              canEditVersioning ? (
                <div className="flex min-h-9 items-center gap-2">
                  <Switch
                    id="bucket-info-versioning"
                    ref={versioningSwitchRef}
                    checked={versioning === "Enabled"}
                    disabled={versioningDisabled}
                    onCheckedChange={handleVersionToggle}
                    aria-label={t("Versioning")}
                    aria-describedby="bucket-info-versioning-description"
                  />
                  {mutation === "versioning" ? (
                    <Spinner className="size-4 text-muted-foreground" aria-label={t("Loading")} />
                  ) : null}
                </div>
              ) : null
            }
            {...readErrorProps("versioning")}
          >
            <span id="bucket-info-versioning-description" className="sr-only">
              {(objectLock ?? false)
                ? t("Versioning stays enabled while Object Lock is active.")
                : t("Versioning can be suspended but existing versions are preserved.")}
            </span>
          </BucketSettingRow>
          <BucketSettingRow
            title={t("Object Lock")}
            description={t("Protects object versions from deletion during a retention period.")}
            status={readErrors.objectLock ? t("Unavailable") : objectLock ? t("Enabled") : t("Disabled")}
            statusVariant={readErrors.objectLock ? "destructive" : objectLock ? "secondary" : "outline"}
            {...readErrorProps("objectLock")}
          />
          <BucketSettingRow
            title={t("Retention")}
            description={
              !objectLock && !readErrors.objectLock
                ? t("Requires Object Lock")
                : t("Sets the default retention mode and period for new object versions.")
            }
            status={readErrors.objectLock ? t("Unavailable") : retentionMode ? t("Enabled") : t("Not configured")}
            statusVariant={readErrors.objectLock ? "destructive" : retentionMode ? "secondary" : "outline"}
            action={
              canEditObjectLock ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={openRetentionModal}
                  disabled={Boolean(readErrors.objectLock) || !objectLock || loading || mutation !== null}
                  aria-label={`${t("Edit")} ${t("Retention")}`}
                >
                  <RiEdit2Line className="size-4" aria-hidden />
                  {t("Edit")}
                </Button>
              ) : null
            }
          >
            {!readErrors.objectLock && retentionMode ? (
              <dl className="grid gap-x-6 gap-y-2 pt-1 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">{t("Retention Mode")}</dt>
                  <dd>{t(retentionMode)}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("Retention Period")}</dt>
                  <dd className="tabular-nums">{retentionPeriod ?? "-"}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">{t("Retention Unit")}</dt>
                  <dd>
                    {retentionUnit
                      ? t(retentionUnit === "Years" ? "YEARS" : retentionUnit === "Days" ? "DAYS" : retentionUnit)
                      : "-"}
                  </dd>
                </div>
              </dl>
            ) : null}
          </BucketSettingRow>
        </BucketSettingsSection>

        <BucketSettingsSection
          id="capacity-metadata"
          title={t("Capacity & Metadata")}
          description={t("Set a storage limit and organize this bucket with tags.")}
        >
          {quotaSupported !== false && (
            <BucketSettingRow
              title={t("Bucket Quota")}
              description={t("Limits the total data stored in this bucket.")}
              status={readErrors.quota ? t("Unavailable") : quotaInfo?.quota ? t("Enabled") : t("Disabled")}
              statusVariant={readErrors.quota ? "destructive" : quotaInfo?.quota ? "secondary" : "outline"}
              action={
                canEditQuota ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={openQuotaModal}
                    disabled={Boolean(readErrors.quota) || loading || mutation !== null}
                    aria-label={`${t("Edit")} ${t("Bucket Quota")}`}
                  >
                    <RiEdit2Line className="size-4" aria-hidden />
                    {t("Edit")}
                  </Button>
                ) : null
              }
              {...readErrorProps("quota")}
            >
              {!readErrors.quota && quotaInfo?.quota ? (
                <dl className="grid gap-x-6 gap-y-2 pt-1 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">{t("Quota Size")}</dt>
                    <dd className="tabular-nums">{formatBytes(quotaInfo.quota)}</dd>
                  </div>
                  {quotaUsage ? (
                    <div>
                      <dt className="text-muted-foreground">{t("Usage")}</dt>
                      <dd className="tabular-nums">
                        {formatBytes(quotaUsage.sizeBytes)} ({quotaUsage.percent.toFixed(1)}%)
                      </dd>
                    </div>
                  ) : null}
                </dl>
              ) : null}
            </BucketSettingRow>
          )}
          <BucketSettingRow
            title={t("Tags")}
            description={t("Add key-value metadata for organization and automation.")}
            status={readErrors.tagging ? t("Unavailable") : tags.length > 0 ? t("Configured") : t("Not configured")}
            statusVariant={readErrors.tagging ? "destructive" : tags.length > 0 ? "secondary" : "outline"}
            action={
              canEditTags ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => openTagModal()}
                  disabled={Boolean(readErrors.tagging) || loading || mutation !== null}
                >
                  <RiAddLine className="size-4" aria-hidden />
                  {t("Add Tag")}
                </Button>
              ) : null
            }
            {...readErrorProps("tagging")}
          >
            {!readErrors.tagging && tags.length > 0 ? (
              <ul className="flex flex-wrap gap-2 pt-1" aria-label={t("Tags")}>
                {tags.map((tag, index) => (
                  <li key={`${tag.Key}-${index}`} className="flex max-w-full items-center border bg-muted/40 text-xs">
                    <button
                      type="button"
                      className="min-h-10 min-w-0 break-all px-3 text-start text-sm max-sm:min-h-11 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:no-underline"
                      onClick={() => openTagModal(index)}
                      disabled={!canEditTags || mutation !== null}
                      aria-label={`${t("Edit")} ${t("Tag")}: ${tag.Key}:${tag.Value}`}
                    >
                      {tag.Key}:{tag.Value}
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setDeleteTagIndex(index)}
                      disabled={!canEditTags || mutation !== null}
                      aria-label={`${t("Delete Tag")}: ${tag.Key}:${tag.Value}`}
                    >
                      <RiCloseLine className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            ) : !readErrors.tagging ? (
              <p className="text-sm text-muted-foreground">{t("No tags")}</p>
            ) : null}
          </BucketSettingRow>
        </BucketSettingsSection>

        <BucketSettingsSection
          id="automation"
          title={t("Automation")}
          description={t("Configure object lifecycle rules.")}
        >
          <BucketSettingRow
            title={t("Lifecycle")}
            description={t("Transition or expire objects automatically.")}
            action={
              canAccessPath(lifecycleHref) ? (
                <Button variant="outline" size="sm" nativeButton={false} render={<Link href={lifecycleHref} />}>
                  <span>{`${t("Open")} ${t("Lifecycle")}`}</span>
                  <RiArrowRightSLine className="size-4 rtl:rotate-180" aria-hidden />
                </Button>
              ) : null
            }
          />
        </BucketSettingsSection>
      </div>

      {/* Policy Modal */}
      <Dialog open={showPolicyModal} onOpenChange={(open) => !mutation && setShowPolicyModal(open)}>
        <DialogContent
          className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-0 sm:max-w-xl"
          showCloseButton={!mutation}
        >
          <DialogHeader>
            <DialogTitle>{t("Set Policy")}</DialogTitle>
          </DialogHeader>
          <DialogBody className="min-h-0 space-y-4 overflow-y-auto">
            <Field>
              <FieldLabel htmlFor="bucket-policy-type">{t("Policy")}</FieldLabel>
              <FieldContent>
                <Select
                  value={policyFormPolicy}
                  onValueChange={(v) => {
                    setPolicyFormPolicy(v as BucketPolicyType | "custom")
                    setPolicyFormError("")
                  }}
                >
                  <SelectTrigger id="bucket-policy-type" className="w-full" aria-label={t("Policy")}>
                    <SelectValue placeholder={t("Please select policy")}>
                      {policyLabels[policyFormPolicy] ?? policyFormPolicy}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="public">{t("Public")}</SelectItem>
                    <SelectItem value="private">{t("Private")}</SelectItem>
                    <SelectItem value="custom">{t("Custom")}</SelectItem>
                  </SelectContent>
                </Select>
              </FieldContent>
              <FieldDescription>
                {policyFormPolicy === "public"
                  ? t("Public access can expose objects to anyone allowed by the policy. Review it before saving.")
                  : policyFormPolicy === "private"
                    ? t("Removes the bucket policy. IAM and credential-based access still apply.")
                    : t("Uses the JSON policy below. Invalid statements can block access.")}
              </FieldDescription>
            </Field>
            {policyFormPolicy === "public" ? (
              <Alert variant="destructive">
                <AlertTitle>{t("Public")}</AlertTitle>
                <AlertDescription>
                  {t("Public access can expose objects to anyone allowed by the policy. Review it before saving.")}
                </AlertDescription>
              </Alert>
            ) : null}
            {policyFormPolicy === "custom" && (
              <Field>
                <FieldLabel htmlFor="bucket-policy-content">{t("Policy Content")}</FieldLabel>
                <FieldContent>
                  <div className="max-h-[60vh] overflow-y-auto border p-2">
                    <Textarea
                      id="bucket-policy-content"
                      name="bucket-policy-content"
                      value={policyFormContent}
                      onChange={(e) => {
                        setPolicyFormContent(e.target.value)
                        setPolicyFormError("")
                      }}
                      className="min-h-[200px] font-mono text-xs"
                      spellCheck={false}
                      aria-invalid={Boolean(policyFormError)}
                      aria-describedby={policyFormError ? "bucket-policy-error" : undefined}
                    />
                  </div>
                </FieldContent>
                <FieldError id="bucket-policy-error">{policyFormError || undefined}</FieldError>
              </Field>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowPolicyModal(false)} disabled={mutation === "policy"}>
              {t("Cancel")}
            </Button>
            <Button onClick={submitPolicy} disabled={mutation !== null}>
              {mutation === "policy" ? <Spinner className="size-4" aria-label={t("Loading")} /> : null}
              {t("Save Policy")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Tag Modal */}
      <Dialog open={showTagModal} onOpenChange={(open) => !mutation && setShowTagModal(open)}>
        <DialogContent
          className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-0 sm:max-w-md"
          showCloseButton={!mutation}
        >
          <DialogHeader>
            <DialogTitle>{t("Set Tag")}</DialogTitle>
          </DialogHeader>
          <DialogBody className="min-h-0 space-y-4 overflow-y-auto">
            <Field>
              <FieldLabel htmlFor="bucket-tag-key">{t("Tag Key")}</FieldLabel>
              <FieldContent>
                <Input
                  id="bucket-tag-key"
                  name="bucket-tag-key"
                  value={tagFormKey}
                  onChange={(e) => setTagFormKey(e.target.value)}
                  autoComplete="off"
                  placeholder={t("Tag Key Placeholder")}
                  spellCheck={false}
                />
              </FieldContent>
            </Field>
            <Field>
              <FieldLabel htmlFor="bucket-tag-value">{t("Tag Value")}</FieldLabel>
              <FieldContent>
                <Input
                  id="bucket-tag-value"
                  name="bucket-tag-value"
                  value={tagFormValue}
                  onChange={(e) => setTagFormValue(e.target.value)}
                  autoComplete="off"
                  placeholder={t("Please enter tag value")}
                  spellCheck={false}
                />
              </FieldContent>
            </Field>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowTagModal(false)} disabled={mutation === "tagging"}>
              {t("Cancel")}
            </Button>
            <Button onClick={submitTag} disabled={mutation !== null || !tagFormKey.trim() || !tagFormValue.trim()}>
              {mutation === "tagging" ? <Spinner className="size-4" aria-label={t("Loading")} /> : null}
              {editingTagIndex >= 0 ? t("Save Tag") : t("Add Tag")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Quota Modal */}
      <Dialog open={showQuotaModal} onOpenChange={(open) => !mutation && setShowQuotaModal(open)}>
        <DialogContent
          className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-0 sm:max-w-md"
          showCloseButton={!mutation}
        >
          <DialogHeader>
            <DialogTitle>{t("Set Bucket Quota")}</DialogTitle>
          </DialogHeader>
          <DialogBody className="min-h-0 space-y-4 overflow-y-auto">
            <Field className="flex items-center justify-between">
              <FieldLabel htmlFor="bucket-info-quota-enabled">{t("Bucket Quota")}</FieldLabel>
              <FieldContent className="flex justify-end">
                <Switch
                  id="bucket-info-quota-enabled"
                  checked={quotaFormEnabled}
                  onCheckedChange={setQuotaFormEnabled}
                />
              </FieldContent>
            </Field>
            {quotaFormEnabled && (
              <div className="space-y-4 border-t pt-4">
                <Field>
                  <FieldLabel htmlFor="bucket-quota-size">{t("Quota Size")}</FieldLabel>
                  <FieldContent>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        id="bucket-quota-size"
                        name="bucket-quota-size"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        step={1}
                        aria-invalid={Boolean(quotaFormError)}
                        aria-describedby={quotaFormError ? "bucket-quota-error" : undefined}
                        value={quotaFormSize}
                        onChange={(e) => {
                          setQuotaFormSize(e.target.value)
                          setQuotaFormError("")
                        }}
                        className="sm:w-32"
                      />
                      <RadioGroup
                        value={quotaFormUnit}
                        onValueChange={setQuotaFormUnit}
                        className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                        aria-label={t("Quota Unit")}
                      >
                        {["MiB", "GiB", "TiB", "PiB"].map((u) => (
                          <label
                            key={u}
                            htmlFor={`bucket-info-quota-unit-${u.toLowerCase()}`}
                            className={cn("flex items-start gap-3 border border-border/50 p-3 cursor-pointer")}
                          >
                            <RadioGroupItem
                              id={`bucket-info-quota-unit-${u.toLowerCase()}`}
                              value={u}
                              className="mt-0.5"
                            />
                            <span className="text-sm font-medium">{u}</span>
                          </label>
                        ))}
                      </RadioGroup>
                    </div>
                  </FieldContent>
                  <FieldError id="bucket-quota-error">{quotaFormError || undefined}</FieldError>
                </Field>
              </div>
            )}
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowQuotaModal(false)} disabled={mutation === "quota"}>
              {t("Cancel")}
            </Button>
            <Button onClick={submitQuota} disabled={mutation !== null}>
              {mutation === "quota" ? <Spinner className="size-4" aria-label={t("Loading")} /> : null}
              {t("Save Quota")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Retention Modal */}
      <Dialog open={showRetentionModal} onOpenChange={(open) => !mutation && setShowRetentionModal(open)}>
        <DialogContent
          className="grid max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden p-0 sm:max-w-md"
          showCloseButton={!mutation}
        >
          <DialogHeader>
            <DialogTitle>{t("Set Retention")}</DialogTitle>
          </DialogHeader>
          <DialogBody className="min-h-0 space-y-4 overflow-y-auto">
            <Field>
              <FieldLabel>{t("Retention Mode")}</FieldLabel>
              <FieldContent>
                <RadioGroup
                  value={retentionFormMode}
                  onValueChange={setRetentionFormMode}
                  className="grid gap-2 sm:grid-cols-2"
                  aria-label={t("Retention Mode")}
                >
                  {[
                    {
                      value: "COMPLIANCE",
                      label: t("COMPLIANCE"),
                      description: t("Retention cannot be shortened or bypassed until it expires."),
                    },
                    {
                      value: "GOVERNANCE",
                      label: t("GOVERNANCE"),
                      description: t("Authorized users can bypass or shorten retention when necessary."),
                    },
                  ].map((opt) => (
                    <label
                      key={opt.value}
                      htmlFor={`bucket-info-retention-mode-${opt.value.toLowerCase()}`}
                      className="flex items-start gap-3 border border-border/50 p-3 cursor-pointer"
                    >
                      <RadioGroupItem
                        id={`bucket-info-retention-mode-${opt.value.toLowerCase()}`}
                        value={opt.value}
                        className="mt-0.5"
                      />
                      <span className="min-w-0">
                        <span className="block text-sm font-medium">{opt.label}</span>
                        <span className="mt-1 block text-xs leading-4 text-muted-foreground">{opt.description}</span>
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </FieldContent>
            </Field>
            <Field>
              <FieldLabel>{t("Retention Unit")}</FieldLabel>
              <FieldContent>
                <RadioGroup
                  value={retentionFormUnit}
                  onValueChange={setRetentionFormUnit}
                  className="grid gap-2 sm:grid-cols-2"
                  aria-label={t("Retention Unit")}
                >
                  {[
                    { value: "Days", label: t("DAYS") },
                    { value: "Years", label: t("YEARS") },
                  ].map((opt) => (
                    <label
                      key={opt.value}
                      htmlFor={`bucket-info-retention-unit-${opt.value.toLowerCase()}`}
                      className="flex items-start gap-3 border border-border/50 p-3 cursor-pointer"
                    >
                      <RadioGroupItem
                        id={`bucket-info-retention-unit-${opt.value.toLowerCase()}`}
                        value={opt.value}
                        className="mt-0.5"
                      />
                      <span className="text-sm font-medium">{opt.label}</span>
                    </label>
                  ))}
                </RadioGroup>
              </FieldContent>
            </Field>
            <Field>
              <FieldLabel htmlFor="bucket-retention-period">{t("Retention Period")}</FieldLabel>
              <FieldContent>
                <Input
                  id="bucket-retention-period"
                  name="bucket-retention-period"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  step={1}
                  aria-invalid={Boolean(retentionFormError)}
                  aria-describedby={retentionFormError ? "bucket-retention-error" : undefined}
                  value={retentionPeriodInput}
                  onChange={(e) => {
                    setRetentionPeriodInput(e.target.value)
                    setRetentionFormError("")
                  }}
                />
              </FieldContent>
              <FieldError id="bucket-retention-error">{retentionFormError || undefined}</FieldError>
            </Field>
            <Alert>
              <AlertTitle>{t("Warning")}</AlertTitle>
              <AlertDescription>
                <p>
                  {t(
                    "Retention protects object versions from deletion during the configured period. It does not automatically delete them when the period ends, and lifecycle expiration cannot delete protected versions early. Use a lifecycle expiration rule to remove object versions after retention expires.",
                  )}
                </p>
                <Link className="inline-block" href={`/lifecycle?bucket=${encodeURIComponent(bucketName)}`}>
                  {`${t("Open")} ${t("Lifecycle")}`}
                </Link>
              </AlertDescription>
            </Alert>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowRetentionModal(false)} disabled={mutation === "retention"}>
              {t("Cancel")}
            </Button>
            <Button onClick={submitRetention} disabled={mutation !== null || !retentionPeriodInput}>
              {mutation === "retention" ? <Spinner className="size-4" aria-label={t("Loading")} /> : null}
              {t("Save Retention")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={pendingVersioning !== null}
        onOpenChange={(open) => {
          if (!open && !mutationRef.current) setPendingVersioning(null)
        }}
      >
        <AlertDialogContent finalFocus={versioningSwitchRef} className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
          <AlertDialogHeader>
            <AlertDialogTitle>{pendingVersioning ? t("Enable Versioning") : t("Suspend Versioning")}</AlertDialogTitle>
            <AlertDialogDescription className="space-y-3" render={<div />}>
              <p className="font-medium text-foreground [overflow-wrap:anywhere]">
                {pendingVersioning
                  ? t("Enable versioning for bucket {bucket}?", { bucket: bucketName })
                  : t("Suspend versioning for bucket {bucket}?", { bucket: bucketName })}
              </p>
              <p>
                {pendingVersioning
                  ? t(
                      "Once enabled, versioning cannot be disabled or reset to an unconfigured state. It can only be suspended. Existing versions are preserved.",
                    )
                  : t(
                      "Suspending versioning stops creating new versions for future writes. Existing version IDs are preserved, but future writes can overwrite objects with a null version ID.",
                    )}
              </p>
            </AlertDialogDescription>
          </AlertDialogHeader>
          {versioningError ? (
            <p role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">
              {versioningError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation === "versioning"} className="min-h-11 sm:min-h-10">
              {t("Cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmVersioning}
              disabled={versioningDisabled}
              className="min-h-11 sm:min-h-10"
            >
              {mutation === "versioning" ? <Spinner className="size-4" aria-label={t("Loading")} /> : null}
              {pendingVersioning ? t("Enable Versioning") : t("Suspend Versioning")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Tag Confirm */}
      <AlertDialog
        open={deleteTagIndex !== null}
        onOpenChange={(open) => !open && !mutation && setDeleteTagIndex(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Warning")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("Delete Tag Confirm")}
              {deleteTagIndex !== null && tags[deleteTagIndex]
                ? ` ${tags[deleteTagIndex].Key}:${tags[deleteTagIndex].Value}`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={mutation === "tagging"}>{t("Cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={async (e) => {
                e.preventDefault()
                await confirmDeleteTag()
              }}
              disabled={mutation !== null}
            >
              {mutation === "tagging" ? <Spinner className="size-4" aria-label={t("Loading")} /> : null}
              {t("Delete Tag")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
