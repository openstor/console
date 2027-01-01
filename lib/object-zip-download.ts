import { zipSync } from "fflate"

export interface ObjectZipDownloadRow {
  Key: string
  type: "prefix" | "object"
}

export interface BuildObjectZipDownloadPayloadInput {
  bucket: string
  basePrefix: string
  rows: ObjectZipDownloadRow[]
}

export interface ObjectZipDownloadPayload {
  bucket: string
  prefix: string
  objects: string[]
  prefixes: string[]
  filename: string
}

function sanitizeZipFilename(value: string) {
  const cleaned = value
    .trim()
    .replace(/[\\/:*?"<>|]+/g, "-")
    .replace(/^\.+$/, "")
    .replace(/^-+|-+$/g, "")
  return cleaned || "download"
}

export function getObjectZipDownloadFilename(bucket: string, basePrefix: string) {
  const normalizedPrefix = basePrefix.replace(/\/+$/g, "")
  const name = normalizedPrefix ? normalizedPrefix.split("/").pop() : bucket
  return `${sanitizeZipFilename(name || bucket || "download")}.zip`
}

export function buildObjectZipDownloadPayload({
  bucket,
  basePrefix,
  rows,
}: BuildObjectZipDownloadPayloadInput): ObjectZipDownloadPayload {
  return {
    bucket,
    prefix: basePrefix,
    objects: rows.filter((row) => row.type === "object").map((row) => row.Key),
    prefixes: rows.filter((row) => row.type === "prefix").map((row) => row.Key),
    filename: getObjectZipDownloadFilename(bucket, basePrefix),
  }
}

export interface ClientZipDependencies {
  listPrefix(prefix: string): Promise<string[]>
  fetchObject(key: string): Promise<Blob>
}

/**
 * Build a ZIP archive directly from S3 objects with the active STS session.
 * OpenStor Admin v3 has no server-side ZIP job endpoint.
 */
export async function buildObjectZipArchive(
  input: BuildObjectZipDownloadPayloadInput,
  dependencies: ClientZipDependencies,
): Promise<{ filename: string; blob: Blob }> {
  const payload = buildObjectZipDownloadPayload(input)
  const keys = new Set(payload.objects)
  for (const prefix of payload.prefixes) {
    for (const key of await dependencies.listPrefix(prefix)) keys.add(key)
  }
  if (keys.size === 0) throw new Error("No objects to download")
  const entries: Record<string, Uint8Array> = {}
  const basePrefix = input.basePrefix
  for (const key of Array.from(keys).sort()) {
    const blob = await dependencies.fetchObject(key)
    const relative = basePrefix && key.startsWith(basePrefix) ? key.slice(basePrefix.length) : key
    const name = relative.replace(/^\/+/, "") || key.split("/").pop() || "object"
    entries[name] = new Uint8Array(await blob.arrayBuffer())
  }
  const zipped = zipSync(entries, { level: 0 })
  const blob = new Blob([zipped as BlobPart], { type: "application/zip" })
  return { filename: payload.filename, blob }
}

export function triggerBlobDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 0)
}
