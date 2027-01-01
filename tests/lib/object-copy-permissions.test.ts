import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  type S3Client,
} from "@aws-sdk/client-s3"
import ts from "typescript"
import { capabilityCheckGroups } from "../../lib/permission-capabilities"
import { ObjectTransferError } from "../../lib/object-transfer"
import { encodeObjectCopySource } from "../../lib/object-rename"
import type { useObject as ObjectHook } from "../../hooks/use-object"

const clientKey = Symbol.for("object-copy-permissions-client")
const source = ts.transpileModule(readFileSync(new URL("../../hooks/use-object.ts", import.meta.url), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext },
}).outputText
const moduleSource = source.replace(/from "([^"]+)"/g, (_statement, specifier: string) => {
  let target: string
  if (specifier === "react")
    target = `data:text/javascript,${encodeURIComponent("export const useCallback = callback => callback")}`
  else if (specifier === "@/contexts/s3-context")
    target = `data:text/javascript,${encodeURIComponent('export const useS3 = () => globalThis[Symbol.for("object-copy-permissions-client")]')}`
  else if (specifier.startsWith("@/lib/")) target = new URL(`../../${specifier.slice(2)}.ts`, import.meta.url).href
  else target = import.meta.resolve(specifier)
  return `from "${target}"`
})
const { useObject } = (await import(`data:text/javascript,${encodeURIComponent(moduleSource)}`)) as {
  useObject: typeof ObjectHook
}

for (const mode of ["rename", "restore"] as const) {
  test(`${mode} copy permission facts match the actual SDK request including absent conditional headers`, async (t) => {
    const commands: unknown[] = []
    Reflect.set(globalThis, clientKey, {
      send: async (command: unknown) => {
        commands.push(command)
        if (command instanceof HeadObjectCommand) return { ETag: '"src-stable-etag"', ContentLength: 10 }
        return {}
      },
    } as unknown as S3Client)
    t.after(() => Reflect.deleteProperty(globalThis, clientKey))
    const bucket = "alice-data"
    const objectKey = "源 文件%+/data.txt"
    const targetObjectKey = "/target.txt"
    const versionId = "00000000-0000-0000-0000-000000000000"
    const api = useObject(bucket)
    if (mode === "rename") await api.renameObject(objectKey, targetObjectKey)
    else await api.restoreObjectVersion(objectKey, versionId)
    const copy = commands.find((command) => command instanceof CopyObjectCommand)
    assert.ok(copy instanceof CopyObjectCommand)
    const check = capabilityCheckGroups(mode === "rename" ? "objects.rename" : "objects.version.restore", {
      bucket,
      objectKey,
      targetObjectKey,
      versionId,
    })
      .flatMap((group) => group.checks)
      .find((check) => check.action === "s3:PutObject")!
    const context = check.context!
    assert.equal(context.bucket, copy.input.Bucket)
    assert.equal(context.objectKey, copy.input.Key)
    assert.equal(context.authType, "REST-HEADER")
    assert.equal(context.operation, copy.constructor.name.replace(/Command$/, ""))
    assert.equal(context.ifMatch, copy.input.IfMatch ?? null)
    assert.equal(context.ifNoneMatch, copy.input.IfNoneMatch ?? null)
    assert.ok(context.copySource)
    assert.equal(
      encodeObjectCopySource(context.copySource.bucket, context.copySource.objectKey, context.copySource.versionId),
      copy.input.CopySource,
    )
    assert.equal(Object.hasOwn(context, "requestTags"), false)
    assert.equal(copy.input.TaggingDirective, "COPY")
    assert.equal(context.ifNoneMatch, mode === "rename" ? "*" : null)
  })
}

test("non-conditional rename refuses an existing destination without copying or deleting source", async (t) => {
  const commands: unknown[] = []
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof ListObjectsV2Command) return { Contents: [{ Key: "existing.txt" }] }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  await assert.rejects(
    () => api.renameObject("source.txt", "existing.txt", { conditionalWrites: false }),
    /destination object already exists/,
  )
  assert.equal(
    commands.some((c) => c instanceof ListObjectsV2Command),
    true,
  )
  assert.equal(
    commands.some((c) => c instanceof HeadObjectCommand && (c as HeadObjectCommand).input.Key === "existing.txt"),
    false,
  )
  assert.equal(
    commands.some((c) => c instanceof CopyObjectCommand),
    false,
  )
  assert.equal(
    commands.some((c) => c instanceof DeleteObjectCommand),
    false,
  )
})

test("non-conditional rename refuses existing leading-slash destination without CopyObject", async (t) => {
  const commands: unknown[] = []
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof ListObjectsV2Command) return { Contents: [{ Key: "target.txt" }] }
      if (command instanceof HeadObjectCommand) return { ETag: '"dest-etag"' }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  await assert.rejects(
    () => api.renameObject("/source.txt", "/target.txt", { conditionalWrites: false }),
    /destination object already exists/,
  )
  assert.equal(
    commands.some((c) => c instanceof CopyObjectCommand),
    false,
  )
  assert.equal(
    commands.some((c) => c instanceof DeleteObjectCommand),
    false,
  )
})

test("non-conditional rename fails closed when destination ListBucket is denied", async (t) => {
  const commands: unknown[] = []
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof ListObjectsV2Command) {
        throw Object.assign(new Error("AccessDenied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } })
      }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  await assert.rejects(
    () => api.renameObject("source.txt", "target.txt", { conditionalWrites: false }),
    /s3:ListBucket/,
  )
  assert.equal(
    commands.some((c) => c instanceof CopyObjectCommand),
    false,
  )
  assert.equal(
    commands.some((c) => c instanceof DeleteObjectCommand),
    false,
  )
})

test("non-conditional rename checks destination once then copies without If-None-Match and deletes source", async (t) => {
  const commands: unknown[] = []
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof ListObjectsV2Command) return { Contents: [] }
      if (command instanceof DeleteObjectCommand) return { $metadata: { httpStatusCode: 204 } }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  await api.renameObject("source.txt", "fresh.txt", { conditionalWrites: false })
  const lists = commands.filter((c) => c instanceof ListObjectsV2Command) as ListObjectsV2Command[]
  assert.equal(lists.length, 1)
  assert.equal(lists[0].input.Prefix, "fresh.txt")
  assert.equal(
    commands.some((c) => c instanceof HeadObjectCommand && (c as HeadObjectCommand).input.Key !== "source.txt"),
    false,
  )
  const copy = commands.find((c) => c instanceof CopyObjectCommand) as CopyObjectCommand
  assert.ok(copy)
  assert.equal("IfNoneMatch" in copy.input, false)
  assert.equal(
    commands.some((c) => c instanceof DeleteObjectCommand),
    true,
  )
})

test("renameObject refuses to delete source changed during copy", async (t) => {
  const commands: unknown[] = []
  let sourceHeads = 0
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof HeadObjectCommand) {
        sourceHeads += 1
        return { ETag: sourceHeads === 1 ? '"v1"' : '"v2"', ContentLength: 5 }
      }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  await assert.rejects(
    () => api.renameObject("source.txt", "renamed.txt", { conditionalWrites: true }),
    /Source object changed during rename/,
  )
  assert.equal(
    commands.some((c) => c instanceof CopyObjectCommand),
    true,
  )
  assert.equal(
    commands.some((c) => c instanceof DeleteObjectCommand),
    false,
  )
})

test("renameObject uses If-Match on conditional delete and omits it on non-conditional delete after unchanged re-check", async (t) => {
  const commands: unknown[] = []
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof ListObjectsV2Command) return { Contents: [] }
      if (command instanceof HeadObjectCommand) return { ETag: '"stable-etag"', ContentLength: 5 }
      if (command instanceof DeleteObjectCommand) return { $metadata: { httpStatusCode: 204 } }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  await api.renameObject("source.txt", "c-dest.txt", { conditionalWrites: true })
  const del1 = commands.filter((c) => c instanceof DeleteObjectCommand) as DeleteObjectCommand[]
  assert.equal(del1.length, 1)
  assert.equal(del1[0].input.IfMatch, '"stable-etag"')

  commands.length = 0
  await api.renameObject("source.txt", "n-dest.txt", { conditionalWrites: false })
  const del2 = commands.filter((c) => c instanceof DeleteObjectCommand) as DeleteObjectCommand[]
  assert.equal(del2.length, 1)
  assert.equal("IfMatch" in del2[0].input, false)
})

test("conditional rename refuses ETag-less source HeadObject before any copy or delete", async (t) => {
  const commands: unknown[] = []
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof HeadObjectCommand) return { ContentLength: 5, LastModified: new Date() }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  await assert.rejects(() => api.renameObject("source.txt", "dest.txt", { conditionalWrites: true }), /missing ETag/)
  assert.equal(
    commands.some((c) => c instanceof CopyObjectCommand),
    false,
  )
  assert.equal(
    commands.some((c) => c instanceof DeleteObjectCommand),
    false,
  )
})

test("rename on conditionalWrites never unconditionally deletes source after 501 and preserves concurrent replacement", async (t) => {
  const commands: unknown[] = []
  let unconditionalDeletes = 0
  Reflect.set(globalThis, clientKey, {
    send: async (command: unknown) => {
      commands.push(command)
      if (command instanceof HeadObjectCommand) return { ETag: '"src-etag"', ContentLength: 5 }
      if (command instanceof DeleteObjectCommand) {
        if (!("IfMatch" in (command as DeleteObjectCommand).input)) {
          unconditionalDeletes += 1
        }
        throw Object.assign(new Error("NotImplemented"), { name: "NotImplemented", $metadata: { httpStatusCode: 501 } })
      }
      return {}
    },
  } as unknown as S3Client)
  t.after(() => Reflect.deleteProperty(globalThis, clientKey))
  const api = useObject("alice-data")
  let caught: unknown
  try {
    await api.renameObject("source.txt", "renamed.txt", { conditionalWrites: true })
  } catch (e) {
    caught = e
  }
  assert.ok(caught instanceof ObjectTransferError)
  assert.equal(caught.copied, true)
  assert.equal(unconditionalDeletes, 0)
  const dels = commands.filter((c) => c instanceof DeleteObjectCommand) as DeleteObjectCommand[]
  assert.equal(dels.length, 1)
  assert.equal(dels[0].input.IfMatch, '"src-etag"')
  assert.equal(
    commands.some(
      (c) => c instanceof CopyObjectCommand && (c as CopyObjectCommand).input.CopySourceIfMatch === '"src-etag"',
    ),
    true,
  )
})
