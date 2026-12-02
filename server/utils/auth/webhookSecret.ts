import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { useSqlite } from '../db'

const META_KEY = 'webhook_enc_key'

function getEncryptionKey(): Buffer {
  const envKey = (process.env.PULSE_WEBHOOK_ENC_KEY || '').trim()
  if (envKey)
    return createHash('sha256').update(envKey, 'utf8').digest()

  const sqlite = useSqlite()
  let row = sqlite.prepare('SELECT value FROM system_meta WHERE key = ?').get(META_KEY) as { value: string } | undefined
  if (!row) {
    const generated = randomBytes(32).toString('hex')
    sqlite.prepare('INSERT OR IGNORE INTO system_meta (key, value, updated_at) VALUES (?, ?, ?)').run(
      META_KEY,
      generated,
      Date.now(),
    )
    row = sqlite.prepare('SELECT value FROM system_meta WHERE key = ?').get(META_KEY) as { value: string } | undefined
  }
  if (!row?.value || !/^[0-9a-f]{64}$/i.test(row.value))
    return createHash('sha256').update(row?.value || '', 'utf8').digest()
  return Buffer.from(row.value, 'hex')
}

export function hashWebhookSecret(secret: string): string {
  return createHash('sha256').update(secret, 'utf8').digest('hex')
}

export function encryptWebhookSecret(secret: string): string {
  const key = getEncryptionKey()
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${ct.toString('hex')}`
}

export function decryptWebhookSecret(encoded: string): string {
  const parts = encoded.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1')
    throw new Error('Invalid encrypted webhook secret format')
  const [, ivHex, tagHex, ctHex] = parts as [string, string, string, string]
  const key = getEncryptionKey()
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex, 'hex'))
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'))
  const pt = Buffer.concat([decipher.update(Buffer.from(ctHex, 'hex')), decipher.final()])
  return pt.toString('utf8')
}
