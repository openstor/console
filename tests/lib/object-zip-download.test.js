import test from "node:test"
import assert from "node:assert/strict"
import { unzipSync } from "fflate"
import {
  buildObjectZipArchive,
  buildObjectZipDownloadPayload,
  getObjectZipDownloadFilename,
} from "../../lib/object-zip-download.ts"

test("buildObjectZipDownloadPayload separates object keys and prefixes", () => {
  const payload = buildObjectZipDownloadPayload({
    bucket: "photos",
    basePrefix: "2026/events/",
    rows: [
      { Key: "2026/events/a.txt", type: "object" },
      { Key: "2026/events/raw/", type: "prefix" },
    ],
  })
  assert.deepEqual(payload, {
    bucket: "photos",
    prefix: "2026/events/",
    objects: ["2026/events/a.txt"],
    prefixes: ["2026/events/raw/"],
    filename: "events.zip",
  })
})

test("getObjectZipDownloadFilename falls back to bucket name at root", () => {
  assert.equal(getObjectZipDownloadFilename("photos", ""), "photos.zip")
})

test("getObjectZipDownloadFilename uses the last prefix segment", () => {
  assert.equal(getObjectZipDownloadFilename("photos", "2026/events/"), "events.zip")
})

test("getObjectZipDownloadFilename sanitizes unsafe filename characters", () => {
  assert.equal(getObjectZipDownloadFilename("photos", '2026/bad:name*?"<>|/'), "bad-name.zip")
})

test("getObjectZipDownloadFilename falls back when sanitized names are empty", () => {
  assert.equal(getObjectZipDownloadFilename("...", ""), "download.zip")
})

test("browser ZIP download builds the archive directly from S3 objects without an Admin endpoint", async () => {
  const fetched = []
  const archive = await buildObjectZipArchive(
    {
      bucket: "photos",
      basePrefix: "2026/events/",
      rows: [
        { Key: "2026/events/a.txt", type: "object" },
        { Key: "2026/events/raw/", type: "prefix" },
      ],
    },
    {
      listPrefix: async (prefix) => {
        assert.equal(prefix, "2026/events/raw/")
        return ["2026/events/raw/b.txt"]
      },
      fetchObject: async (key) => {
        fetched.push(key)
        return new Blob([`content:${key}`])
      },
    },
  )
  assert.equal(archive.filename, "events.zip")
  assert.deepEqual(fetched.sort(), ["2026/events/a.txt", "2026/events/raw/b.txt"])
  const entries = unzipSync(new Uint8Array(await archive.blob.arrayBuffer()))
  assert.equal(new TextDecoder().decode(entries["a.txt"]), "content:2026/events/a.txt")
  assert.equal(new TextDecoder().decode(entries["raw/b.txt"]), "content:2026/events/raw/b.txt")
})

test("browser ZIP download rejects an empty selection", async () => {
  await assert.rejects(
    () =>
      buildObjectZipArchive(
        { bucket: "photos", basePrefix: "", rows: [] },
        { listPrefix: async () => [], fetchObject: async () => new Blob([]) },
      ),
    /No objects/,
  )
})
