export function localizeIdentityStatus(status: string, translate: (key: string) => string): string {
  const normalized = status.toLowerCase()
  if (normalized === "enabled") return translate("Enabled")
  if (normalized === "disabled") return translate("Disabled")
  return status
}

export function resolveIdentityEmptyState(
  search: string,
  copy: { emptyTitle: string; emptyDescription: string; noDataTitle: string },
): { title: string; description: string } {
  if (search) return { title: copy.noDataTitle, description: "" }
  return { title: copy.emptyTitle, description: copy.emptyDescription }
}
