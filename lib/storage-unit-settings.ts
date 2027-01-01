import { DEFAULT_STORAGE_UNIT_SYSTEM, type StorageUnitSystem } from "@/lib/storage-units"

export const STORAGE_UNIT_PREFERENCE_KEY = "openstor.console.storage-units"

export interface StorageUnitSnapshot {
  mode: StorageUnitSystem
  canUpdate: boolean
  status: "loading" | "ready" | "unavailable"
  saving: boolean
}

const initialSnapshot: StorageUnitSnapshot = {
  mode: DEFAULT_STORAGE_UNIT_SYSTEM,
  canUpdate: true,
  status: "ready",
  saving: false,
}

function readPreference(): StorageUnitSystem {
  if (typeof localStorage === "undefined") return DEFAULT_STORAGE_UNIT_SYSTEM
  try {
    const raw = localStorage.getItem(STORAGE_UNIT_PREFERENCE_KEY)
    if (raw === "binary" || raw === "decimal") return raw
  } catch {
    // Ignore unavailable storage and use the default UI preference.
  }
  return DEFAULT_STORAGE_UNIT_SYSTEM
}

export function createStorageUnitStore() {
  let snapshot: StorageUnitSnapshot = { ...initialSnapshot, mode: readPreference() }
  const listeners = new Set<() => void>()
  const publish = (value: StorageUnitSnapshot) => {
    snapshot = value
    for (const listener of listeners) listener()
  }
  return {
    getSnapshot: () => snapshot,
    getServerSnapshot: () => initialSnapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async refresh() {
      publish({ ...snapshot, mode: readPreference(), status: "ready", canUpdate: true })
    },
    async save(mode: StorageUnitSystem) {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(STORAGE_UNIT_PREFERENCE_KEY, mode)
      }
      publish({ ...snapshot, mode, status: "ready", canUpdate: true, saving: false })
    },
  }
}

export function resetStorageUnitPreferenceForTests(): void {
  if (typeof localStorage !== "undefined") localStorage.removeItem(STORAGE_UNIT_PREFERENCE_KEY)
}
