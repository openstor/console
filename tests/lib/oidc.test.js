import test from "node:test"
import assert from "node:assert/strict"
import {
  buildOidcLoginUrl,
  consumeOidcCallbackFragment,
  getOidcProvidersFromConfig,
  parseOidcCallbackHash,
} from "../../lib/oidc"

test("OIDC login uses the OpenStor browser authorize route", () => {
  assert.equal(
    buildOidcLoginUrl("https://console.example.com/", "default", "/browser?bucket=a"),
    "https://console.example.com/openstor/console/api/oidc/authorize/default?redirect_after=%2Fbrowser%3Fbucket%3Da",
  )
})

test("OIDC callback fragment is cleared before credentials are returned", () => {
  const events = []
  const location = {
    hash: "#accessKey=ASIA&secretKey=secret&sessionToken=token&expiration=2030-01-01T00:00:00.000Z&redirect=%2Fbrowser%2F",
    pathname: "/openstor/console/auth/oidc-callback/",
    search: "?code=one",
    history: {
      replaceState(_data, _unused, url) {
        events.push(`clear:${url}`)
        location.hash = ""
      },
    },
  }
  const credentials = consumeOidcCallbackFragment(location)
  assert.deepEqual(events, ["clear:/openstor/console/auth/oidc-callback/?code=one"])
  assert.equal(location.hash, "")
  assert.deepEqual(credentials, {
    accessKey: "ASIA",
    secretKey: "secret",
    sessionToken: "token",
    expiration: "2030-01-01T00:00:00.000Z",
    redirect: "/browser/",
  })
})

test("malformed or incomplete OIDC fragments are still cleared and rejected", () => {
  const events = []
  const location = {
    hash: "#accessKey=only",
    pathname: "/openstor/console/auth/oidc-callback/",
    search: "",
    history: {
      replaceState() {
        events.push("cleared")
      },
    },
  }
  assert.equal(consumeOidcCallbackFragment(location), null)
  assert.deepEqual(events, ["cleared"])
  assert.equal(parseOidcCallbackHash("javascript:alert(1)"), null)
})

test("OIDC redirects reject external targets", () => {
  const credentials = parseOidcCallbackHash(
    "#accessKey=a&secretKey=b&sessionToken=c&expiration=2030-01-01T00:00:00.000Z&redirect=https%3A%2F%2Fevil.example",
  )
  assert.equal(credentials.redirect, "/")
})

test("OIDC providers come from non-secret runtime bootstrap capabilities", () => {
  assert.deepEqual(
    getOidcProvidersFromConfig({
      capabilities: {
        oidcProviders: [
          { provider_id: "default", display_name: "Default IdP" },
          { provider_id: "", display_name: "Ignored" },
        ],
      },
    }),
    [{ provider_id: "default", display_name: "Default IdP" }],
  )
})
