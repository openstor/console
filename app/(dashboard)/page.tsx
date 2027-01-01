"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { useTranslation } from "react-i18next"
import { Spinner } from "@/components/ui/spinner"
import { useFirstAccessibleDashboardRoute } from "@/hooks/use-first-accessible-dashboard-route"

export default function HomePage() {
  const router = useRouter()
  const { t } = useTranslation()
  const { route, isReady } = useFirstAccessibleDashboardRoute()

  useEffect(() => {
    if (!isReady || !route) return
    router.replace(route)
  }, [isReady, route, router])

  return (
    <div role="status" className="flex min-h-56 items-center justify-center gap-2 text-sm text-muted-foreground">
      <Spinner aria-hidden="true" className="size-4 motion-reduce:animate-none" />
      {t("Loading…")}
    </div>
  )
}
