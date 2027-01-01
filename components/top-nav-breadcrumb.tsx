"use client"

import * as React from "react"
import Link from "next/link"
import { usePathname, useSearchParams } from "next/navigation"
import { useTranslation } from "react-i18next"
import {
  Breadcrumb,
  BreadcrumbEllipsis,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import navs, { footerNavs } from "@/config/navs"
import { useIsMobile } from "@/hooks/use-mobile"
import { usePermissions } from "@/hooks/use-permissions"
import { getNavigationBreadcrumbs, type NavigationBreadcrumb } from "@/lib/navigation-breadcrumbs"

function BreadcrumbOverflow({ items, label }: { items: NavigationBreadcrumb[]; label: string }) {
  return (
    <BreadcrumbItem className="shrink-0">
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger
          type="button"
          aria-label={label}
          className="flex size-7 items-center justify-center hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset focus-visible:outline-none"
        >
          <BreadcrumbEllipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent aria-label={label} className="w-max max-w-[min(18rem,var(--available-width))]">
          {items.map((item, i) => (
            <DropdownMenuItem
              key={i}
              className="block truncate"
              disabled={!item.href}
              render={item.href ? <Link href={item.href} /> : undefined}
              title={item.label}
            >
              {item.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </BreadcrumbItem>
  )
}

export function TopNavBreadcrumb() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { t } = useTranslation()
  const { canAccessPath } = usePermissions()
  const isMobile = useIsMobile()
  const items = getNavigationBreadcrumbs({
    pathname,
    searchParams,
    navs: [...navs, ...footerNavs],
    t,
    canAccessPath,
  })

  const middle = items.slice(1, -1)
  const collapse = isMobile && middle.length > 1 && middle.some((item) => item.href)
  const last = items.length - 1
  const separator = <BreadcrumbSeparator className="max-md:shrink-0 max-md:[&>svg]:size-3" />

  return (
    <Breadcrumb className="min-w-0 overflow-hidden max-md:flex-1">
      <BreadcrumbList className="min-w-0 flex-nowrap overflow-hidden max-md:gap-0.5">
        {items.map((item, i) => {
          if (collapse && i > 0 && i < last) {
            return i === 1 ? (
              <React.Fragment key={i}>
                {separator}
                <BreadcrumbOverflow items={middle} label={t("Path")} />
              </React.Fragment>
            ) : null
          }

          const current = i === last
          return (
            <React.Fragment key={i}>
              {i > 0 && separator}
              <BreadcrumbItem className={current ? "min-w-0 max-md:flex-1" : "min-w-0 max-md:max-w-1/4"}>
                {current ? (
                  <BreadcrumbPage className="min-w-0 truncate max-md:flex-1" title={item.label}>
                    {item.label}
                  </BreadcrumbPage>
                ) : item.href ? (
                  <BreadcrumbLink className="truncate" render={<Link href={item.href}>{item.label}</Link>} />
                ) : (
                  <span className="truncate font-normal text-foreground">{item.label}</span>
                )}
              </BreadcrumbItem>
            </React.Fragment>
          )
        })}
      </BreadcrumbList>
    </Breadcrumb>
  )
}
