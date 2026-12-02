import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'

const SCRYPT_N = 16384
const SCRYPT_R = 8
const SCRYPT_P = 1
const KEYLEN = 64
const SALT_BYTES = 16
const MAXMEM = 32 * 1024 * 1024

function scryptAsync(
  password: string,
  salt: Buffer,
  keylen: number,
  options: { N: number, r: number, p: number, maxmem: number },
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, options, (err, derivedKey) => {
      if (err)
        reject(err)
      else
        resolve(derivedKey)
    })
  })
}

export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES)
  const derived = await scryptAsync(plain, salt, KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
    maxmem: MAXMEM,
  })
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64url')}$${derived.toString('base64url')}`
}

export async function verifyPassword(plain: string, stored: string): Promise<boolean> {
  if (!stored || typeof stored !== 'string')
    return false
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt')
    return false

  const N = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  const saltB64 = parts[4]
  const hashB64 = parts[5]

  if (
    !Number.isInteger(N) || N < 1024 || N > 65536 || (N & (N - 1)) !== 0
    || !Number.isInteger(r) || r < 1 || r > 16
    || !Number.isInteger(p) || p < 1 || p > 4
    || !saltB64 || !hashB64
  ) {
    return false
  }

  try {
    const salt = Buffer.from(saltB64, 'base64url')
    const expected = Buffer.from(hashB64, 'base64url')
    if (!salt.length || expected.length !== KEYLEN)
      return false
    const derived = await scryptAsync(plain, salt, expected.length, { N, r, p, maxmem: MAXMEM })
    return derived.length === expected.length && timingSafeEqual(derived, expected)
  }
  catch {
    return false
  }
}

let _dummyHashPromise: Promise<string> | null = null

export function getDummyPasswordHash(): Promise<string> {
  if (!_dummyHashPromise)
    _dummyHashPromise = hashPassword('pulse-dummy-timing-constant-guard-value')
  return _dummyHashPromise
}
