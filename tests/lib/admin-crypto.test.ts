import test from "node:test"
import assert from "node:assert/strict"
import { adminDecryptData, adminEncryptData } from "../../lib/admin-crypto"

function hexBytes(value: string): Uint8Array {
  return new Uint8Array(value.match(/../g)?.map((pair) => Number.parseInt(pair, 16)) ?? [])
}

test("admin encryption decrypts the server-compatible streaming envelope", async () => {
  const password = `xPl.8/rhR"Q_1xLt`
  const ciphertext = hexBytes(
    "b5c016e93b84b473fc8a37af94936563630c36d6df1841d23a86ee51ca161f9e00ac19116b32f643ff6a56a212b265d8c56195bb0d12ce199e13dfdc5272f80c1564da2c6fc2fa18da91d8062de02af5cdafea491c6f3cae1f",
  )
  const plaintext = await adminDecryptData(password, ciphertext)
  assert.equal(plaintext.length, 32)
  assert.equal(
    plaintext.every((byte) => byte === 0),
    true,
  )
})

test("admin encryption round-trips multi-chunk payloads", async () => {
  const plaintext = new TextEncoder().encode("openstor-admin-payload-".repeat(2500))
  const encrypted = await adminEncryptData("test-secret", plaintext)
  const decrypted = await adminDecryptData("test-secret", encrypted)
  assert.deepEqual(Buffer.from(decrypted), Buffer.from(plaintext))
  await assert.rejects(() => adminDecryptData("wrong-secret", encrypted))
})
