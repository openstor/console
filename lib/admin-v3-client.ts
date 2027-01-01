import { sha256 } from "@noble/hashes/sha2.js"
import type { ApiClient } from "./api-client"
import { adminDecryptData, adminEncryptData, bytesToHex, bytesToText, textToBytes } from "./admin-crypto"

type RequestOptions = {
  headers?: Record<string, string>
  params?: Record<string, string>
  suppress403Redirect?: boolean
  suppressBodyLogging?: boolean
  signal?: AbortSignal
}

function sha256Hex(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes))
}

function utf8Json(value: unknown): Uint8Array {
  return textToBytes(JSON.stringify(value))
}

export class AdminV3Client {
  private readonly api: ApiClient
  private readonly secretKey: string

  constructor(api: ApiClient, secretKey: string) {
    this.api = api
    this.secretKey = secretKey
  }

  private payloadHeaders(body: Uint8Array, contentType = "application/octet-stream"): Record<string, string> {
    return {
      "Content-Type": contentType,
      "X-Amz-Content-Sha256": sha256Hex(body),
    }
  }

  async getJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const digest = sha256Hex(new Uint8Array(0))
    return this.api.get(path, {
      ...options,
      headers: { ...options.headers, "X-Amz-Content-Sha256": digest },
      dedupe: false,
    }) as Promise<T>
  }

  async putJson<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
    const payload = utf8Json(body)
    return this.api.put(path, payload, {
      ...options,
      headers: { ...options.headers, ...this.payloadHeaders(payload, "application/json") },
      suppressBodyLogging: true,
    }) as Promise<T>
  }

  async postJson<T>(path: string, body: unknown, options: RequestOptions = {}): Promise<T> {
    const payload = utf8Json(body)
    return this.api.post(path, payload, {
      ...options,
      headers: { ...options.headers, ...this.payloadHeaders(payload, "application/json") },
      suppressBodyLogging: true,
    }) as Promise<T>
  }

  async deleteJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const digest = sha256Hex(new Uint8Array(0))
    return this.api.delete(path, {
      ...options,
      headers: { ...options.headers, "X-Amz-Content-Sha256": digest },
      dedupe: false,
    }) as Promise<T>
  }

  /** GET an endpoint whose body is pkg/admin.EncryptData ciphertext. */
  async getEncryptedJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const digest = sha256Hex(new Uint8Array(0))
    const response = (await this.api.request(
      path,
      {
        method: "GET",
        headers: { ...options.headers, "X-Amz-Content-Sha256": digest },
        params: options.params,
        suppress403Redirect: options.suppress403Redirect,
        signal: options.signal,
        dedupe: false,
      },
      false,
    )) as unknown
    if (!(response instanceof Response)) {
      throw new Error("Expected encrypted admin response")
    }
    const encrypted = new Uint8Array(await response.arrayBuffer())
    const plaintext = await adminDecryptData(this.secretKey, encrypted)
    return JSON.parse(bytesToText(plaintext)) as T
  }

  /** PUT an encrypted JSON request body; optionally decrypt an encrypted JSON response. */
  async putEncryptedJson<T = void>(
    path: string,
    body: unknown,
    options: RequestOptions & { response?: "none" | "encrypted-json" } = {},
  ): Promise<T | null> {
    const encrypted = await adminEncryptData(this.secretKey, utf8Json(body))
    const response = (await this.api.request(
      path,
      {
        method: "PUT",
        body: encrypted,
        headers: {
          ...options.headers,
          ...this.payloadHeaders(encrypted),
        },
        params: options.params,
        suppress403Redirect: options.suppress403Redirect,
        suppressBodyLogging: options.suppressBodyLogging ?? true,
        signal: options.signal,
      },
      false,
    )) as unknown
    if (options.response !== "encrypted-json") return null
    if (!(response instanceof Response)) throw new Error("Expected encrypted admin response")
    const encryptedResponse = new Uint8Array(await response.arrayBuffer())
    const plaintext = await adminDecryptData(this.secretKey, encryptedResponse)
    return JSON.parse(bytesToText(plaintext)) as T
  }

  /** POST an encrypted JSON request body. */
  async postEncryptedJson<T = void>(
    path: string,
    body: unknown,
    options: RequestOptions & { response?: "none" | "encrypted-json" } = {},
  ): Promise<T | null> {
    const encrypted = await adminEncryptData(this.secretKey, utf8Json(body))
    const response = (await this.api.request(
      path,
      {
        method: "POST",
        body: encrypted,
        headers: {
          ...options.headers,
          ...this.payloadHeaders(encrypted),
        },
        params: options.params,
        suppress403Redirect: options.suppress403Redirect,
        suppressBodyLogging: options.suppressBodyLogging ?? true,
        signal: options.signal,
      },
      false,
    )) as unknown
    if (options.response !== "encrypted-json") return null
    if (!(response instanceof Response)) throw new Error("Expected encrypted admin response")
    const encryptedResponse = new Uint8Array(await response.arrayBuffer())
    const plaintext = await adminDecryptData(this.secretKey, encryptedResponse)
    return JSON.parse(bytesToText(plaintext)) as T
  }

  /** Encrypt a raw string payload (used by config KV text APIs). */
  async putEncryptedText(path: string, text: string, options: RequestOptions = {}): Promise<void> {
    const encrypted = await adminEncryptData(this.secretKey, textToBytes(text))
    await this.api.request(
      path,
      {
        method: "PUT",
        body: encrypted,
        headers: { ...options.headers, ...this.payloadHeaders(encrypted) },
        params: options.params,
        suppress403Redirect: options.suppress403Redirect,
        suppressBodyLogging: true,
        signal: options.signal,
      },
      false,
    )
  }

  async getEncryptedText(path: string, options: RequestOptions = {}): Promise<string> {
    const digest = sha256Hex(new Uint8Array(0))
    const response = (await this.api.request(
      path,
      {
        method: "GET",
        headers: { ...options.headers, "X-Amz-Content-Sha256": digest },
        params: options.params,
        suppress403Redirect: options.suppress403Redirect,
        signal: options.signal,
        dedupe: false,
      },
      false,
    )) as unknown
    if (!(response instanceof Response)) throw new Error("Expected encrypted admin response")
    const encrypted = new Uint8Array(await response.arrayBuffer())
    return bytesToText(await adminDecryptData(this.secretKey, encrypted))
  }
}

export const ADMIN_V3_ENDPOINTS = {
  service: "/service",
  info: "/info",
  storageinfo: "/storageinfo",
  datausageinfo: "/datausageinfo",
  healthinfo: "/healthinfo",
  trace: "/trace",
  log: "/log",
  bandwidth: "/bandwidth",
  heal: "/heal/",
  backgroundHealStatus: "/background-heal/status",
  config: "/config",
  getConfigKV: "/get-config-kv",
  setConfigKV: "/set-config-kv",
  delConfigKV: "/del-config-kv",
  helpConfigKV: "/help-config-kv",
  listConfigHistory: "/list-config-history-kv",
  clearConfigHistory: "/clear-config-history-kv",
  restoreConfigHistory: "/restore-config-history-kv",
  accountInfo: "/accountinfo",
  selfCredentials: "/self-credentials",
  listUsers: "/list-users",
  addUser: "/add-user",
  userInfo: "/user-info",
  setUserStatus: "/set-user-status",
  removeUser: "/remove-user",
  updateGroupMembers: "/update-group-members",
  groups: "/groups",
  group: "/group",
  setGroupStatus: "/set-group-status",
  addCannedPolicy: "/add-canned-policy",
  listCannedPolicies: "/list-canned-policies",
  infoCannedPolicy: "/info-canned-policy",
  removeCannedPolicy: "/remove-canned-policy",
  setUserOrGroupPolicy: "/set-user-or-group-policy",
  addServiceAccount: "/add-service-account",
  updateServiceAccount: "/update-service-account",
  infoServiceAccount: "/info-service-account",
  listServiceAccounts: "/list-service-accounts",
  deleteServiceAccount: "/delete-service-account",
  iamRelationships: "/iam-relationships",
  iamRelationshipUsers: "/iam-relationship-users",
  iamRelationshipGroups: "/iam-relationship-groups",
  iamRelationshipServiceAccounts: "/iam-relationship-service-accounts",
  iamRelationshipUserSecret: "/iam-relationship-user-secret",
  iamRelationshipBindings: "/iam-relationship-bindings",
  iamPolicyBindings: "/iam-policy-bindings",
  iamCreate: "/iam-create",
  iamUserSecret: "/iam-user-secret",
  getBucketQuota: "/get-bucket-quota",
  setBucketQuota: "/set-bucket-quota",
  revokeTokensSelf: "/revoke-tokens/self",
} as const
