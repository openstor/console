"use client"

import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type PropsWithChildren } from "react"
import { useTranslation } from "react-i18next"
import { createStorageUnitStore, type StorageUnitSnapshot } from "@/lib/storage-unit-settings"
import { createByteFormatter, type StorageUnitSystem } from "@/lib/storage-units"

const StorageUnitContext = createContext<
  | (StorageUnitSnapshot & {
      refresh: () => Promise<void>
      save: (system: StorageUnitSystem) => Promise<void>
    })
  | null
>(null)

export function StorageUnitProvider({ children }: PropsWithChildren) {
  const store = useMemo(() => createStorageUnitStore(), [])
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot)
  useEffect(() => {
    void store.refresh()
    const handleStorage = (event: StorageEvent) => {
      if (event.key === "openstor.console.storage-units" || event.key === null) void store.refresh()
    }
    window.addEventListener("storage", handleStorage)
    return () => window.removeEventListener("storage", handleStorage)
  }, [store])
  const value = useMemo(() => ({ ...snapshot, refresh: store.refresh, save: store.save }), [snapshot, store])
  return <StorageUnitContext.Provider value={value}>{children}</StorageUnitContext.Provider>
}

export function useStorageUnitSystem() {
  const settings = useContext(StorageUnitContext)
  if (!settings) throw new Error("StorageUnitProvider is missing")
  return settings
}

export function useFormatBytes() {
  const { mode } = useStorageUnitSystem()
  const { i18n } = useTranslation()
  const locale = i18n.resolvedLanguage
  return useMemo(() => createByteFormatter(mode, locale), [mode, locale])
}
