import test from "node:test"
import assert from "node:assert/strict"
import {
  DEFAULT_SESSION_DURATION_SECONDS,
  RUNTIME_CONFIG_PATH,
  loadRuntimeConfig,
  parseRuntimeConfig,
  resetRuntimeConfigForTests,
  validateRuntimeEndpoints,
} from "../../lib/runtime-config"
import { configManager } from "../../lib/config"

const validBootstrap = {
  adminUrl: "https://console.example.com:9001",
  s3Url: "https://s3.example.com:9000",
  stsUrl: "https://s3.example.com:9000",
  sessionDurationSeconds: 5400,
  deploymentId: "deployment-a",
  region: "us-east-1",
  version: "test-version",
  capabilities: {
    oidcProviders: [{ provider_id: "default", display_name: "Default IdP" }],
  },
}

test("missing or malformed endpoint origins fail closed by throwing (never invent STS/S3 endpoints)", () => {
  for (const raw of [
    null,
    undefined,
    "text",
    [],
    {},
    { ...validBootstrap, adminUrl: "not-a-url" },
    { ...validBootstrap, s3Url: "https://s3.example.com:9000/path" },
    { ...validBootstrap, stsUrl: undefined },
  ]) {
    assert.throws(() => parseRuntimeConfig(raw))
  }
  assert.equal(DEFAULT_SESSION_DURATION_SECONDS, 3600)
})

test("runtime bootstrap accepts only bounded session durations and defaults malformed values to 3600", () => {
  assert.equal(parseRuntimeConfig({ ...validBootstrap, sessionDurationSeconds: 900 }).sessionDurationSeconds, 900)
  assert.equal(parseRuntimeConfig({ ...validBootstrap, sessionDurationSeconds: 43200 }).sessionDurationSeconds, 43200)
  for (const duration of [899, 43201, 604800, "3600", null, Number.NaN, 0, -1]) {
    assert.equal(
      parseRuntimeConfig({ ...validBootstrap, sessionDurationSeconds: duration }).sessionDurationSeconds,
      3600,
      `duration ${String(duration)}`,
    )
  }
})

test("valid runtime bootstrap preserves endpoints, identity, version and non-secret capabilities", () => {
  const config = parseRuntimeConfig(validBootstrap)
  assert.deepEqual(config, {
    ...validBootstrap,
    capabilities: { oidcProviders: [{ provider_id: "default", display_name: "Default IdP" }] },
  })
})

test("runtime bootstrap is fetched from the fixed public path and awaited before config is returned", async () => {
  resetRuntimeConfigForTests()
  configManager.resetForTests()
  let resolveFetch!: (response: Response) => void
  const calls: Array<{ input: string; init?: RequestInit }> = []
  const fetchMock = (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ input: String(input), init })
    return new Promise<Response>((resolve) => {
      resolveFetch = resolve
    })
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = fetchMock as typeof fetch
  try {
    const loading = configManager.loadConfig()
    assert.equal(calls.length, 1)
    assert.equal(calls[0].input, RUNTIME_CONFIG_PATH)
    assert.equal(calls[0].input, "/openstor/console/runtime-config.json")
    assert.equal(calls[0].init?.cache, "no-store")
    assert.equal(calls[0].init?.credentials, "omit")
    resolveFetch(Response.json(validBootstrap))
    const config = await loading
    assert.equal(config.api.baseURL, "https://console.example.com:9001/openstor/admin/v3")
    assert.equal(config.s3.endpoint, "https://s3.example.com:9000")
    assert.equal(config.stsEndpoint, "https://s3.example.com:9000")
    assert.equal(config.session.durationSeconds, 5400)
    assert.equal(config.deploymentId, "deployment-a")
  } finally {
    globalThis.fetch = originalFetch
    resetRuntimeConfigForTests()
    configManager.resetForTests()
  }
})

test("failed runtime bootstrap fetch rejects (fails closed) and is not cached so retry succeeds", async () => {
  resetRuntimeConfigForTests()
  try {
    await assert.rejects(() => loadRuntimeConfig(async () => new Response("missing", { status: 503 })), /503/)
    // Retry without manual reset: failed promise was not cached as working config.
    const recovered = await loadRuntimeConfig(async () => Response.json(validBootstrap))
    assert.equal(recovered.s3Url, validBootstrap.s3Url)
    assert.equal(recovered.stsUrl, validBootstrap.stsUrl)
    assert.equal(recovered.sessionDurationSeconds, 5400)
  } finally {
    resetRuntimeConfigForTests()
  }
})

test("HTTP is allowed only when Console and all public endpoints are literal loopback URLs", () => {
  const httpsConfig = {
    adminUrl: "https://console.example.com",
    s3Url: "https://s3.example.com",
    stsUrl: "https://s3.example.com",
  }
  assert.equal(validateRuntimeEndpoints(httpsConfig, "https://console.example.com").valid, true)

  const loopbackHttp = {
    adminUrl: "http://127.0.0.1:9001",
    s3Url: "http://127.0.0.1:9000",
    stsUrl: "http://127.0.0.1:9000",
  }
  assert.equal(validateRuntimeEndpoints(loopbackHttp, "http://127.0.0.1:9001").valid, true)
  assert.equal(
    validateRuntimeEndpoints(
      { ...loopbackHttp, adminUrl: "http://[::1]:9001", s3Url: "http://[::1]:9000", stsUrl: "http://[::1]:9000" },
      "http://[::1]:9001",
    ).valid,
    true,
  )
  assert.equal(
    validateRuntimeEndpoints(
      { ...loopbackHttp, s3Url: "http://127.0.0.2:9000", stsUrl: "http://127.0.0.2:9000" },
      "http://127.0.0.1:9001",
    ).valid,
    true,
  )

  for (const [config, origin] of [
    [{ ...httpsConfig, adminUrl: "https://admin.example.com" }, "https://console.example.com"],
    [{ ...httpsConfig, adminUrl: "https://console.example.com:444" }, "https://console.example.com"],
    [loopbackHttp, "http://127.0.0.2:9001"],
    [loopbackHttp, "http://localhost:9001"],
    [{ ...loopbackHttp, s3Url: "http://localhost:9000" }, "http://127.0.0.1:9000"],
    [{ ...loopbackHttp, s3Url: "http://192.168.1.10:9000" }, "http://127.0.0.1:9001"],
    [{ ...loopbackHttp, stsUrl: "http://storage.example.com:9000" }, "http://127.0.0.1:9001"],
    [
      { adminUrl: "https://console.example.com", s3Url: "http://127.0.0.1:9000", stsUrl: "http://127.0.0.1:9000" },
      "https://console.example.com",
    ],
    [
      { adminUrl: "https://console.example.com", s3Url: "https://s3.example.com", stsUrl: "https://s3.example.com" },
      "http://localhost:9001",
    ],
  ] as const) {
    assert.equal(validateRuntimeEndpoints(config, origin).valid, false)
  }
})
