"use client"

import { useTranslation } from "react-i18next"
import { RiArrowLeftLine } from "@remixicon/react"
import { getBasePath } from "@/lib/routes"

export default function NotFoundPage() {
  const { t } = useTranslation()

  return (
    <main id="main-content" className="console-page mx-auto grid min-h-dvh max-w-4xl content-center gap-5 px-4 py-8">
      <p
        className="font-heading text-5xl font-semibold tracking-tight text-muted-foreground/40 sm:text-7xl"
        aria-hidden="true"
      >
        404
      </p>
      <div className="min-w-0 space-y-5">
        <h1 className="font-heading text-3xl font-semibold tracking-tight">{t("Page not found")}</h1>
        <a
          href={`${getBasePath()}/auth/login/`}
          className="inline-flex min-h-11 max-w-full items-center gap-2 border px-4 py-2 text-sm whitespace-normal [overflow-wrap:anywhere] hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <RiArrowLeftLine className="size-4 rtl:rotate-180" aria-hidden />
          {t("Back to Login")}
        </a>
      </div>
    </main>
  )
}
