import type { SiteConfig } from "@/types/config"
import { createSiteConfig } from "./config-helpers"
import { loadRuntimeConfig, resetRuntimeConfigForTests, type RuntimeConfig } from "./runtime-config"

let configCache: SiteConfig | null = null
let configPromise: Promise<SiteConfig> | null = null

export const configManager = {
  /** Await /openstor/console/runtime-config.json before any client is constructed. */
  async loadConfig(): Promise<SiteConfig> {
    if (configCache) return configCache
    if (configPromise) return configPromise
    configPromise = (async () => {
      const runtime = await loadRuntimeConfig()
      const config = createSiteConfig(runtime)
      configCache = config
      return config
    })()
    try {
      return await configPromise
    } finally {
      configPromise = null
    }
  },

  async loadRuntime(): Promise<RuntimeConfig> {
    return loadRuntimeConfig()
  },

  clearCache() {
    configCache = null
    configPromise = null
  },

  resetForTests() {
    configCache = null
    configPromise = null
    resetRuntimeConfigForTests()
  },

  async hasValidConfig(): Promise<boolean> {
    const config = await this.loadConfig()
    return !!(config?.api?.baseURL && config?.s3?.endpoint && config?.stsEndpoint)
  },
}
