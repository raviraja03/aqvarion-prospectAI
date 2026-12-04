import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { env } from '../config/env'

/**
 * Local-disk asset storage behind a small interface so a Cloudinary driver can replace it
 * without touching callers. Keys are generated server-side; user-supplied names never reach the filesystem.
 */
const KEY_RE = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp)$/

export interface SniffedImage { mime: 'image/jpeg' | 'image/png' | 'image/webp'; ext: 'jpg' | 'png' | 'webp' }

/** Detects the real image type from magic bytes; the client-declared MIME type is never trusted. */
export function sniffImage(buf: Buffer): SniffedImage | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' }
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return { mime: 'image/webp', ext: 'webp' }
  return null
}

const root = () => path.resolve(env().UPLOAD_DIR)

function resolveKey(key: string): string {
  if (!KEY_RE.test(key)) throw new Error('Invalid storage key')
  const full = path.resolve(root(), key)
  if (!full.startsWith(root() + path.sep)) throw new Error('Invalid storage key')
  return full
}

export async function saveAsset(prospectId: string, buf: Buffer, ext: SniffedImage['ext']): Promise<string> {
  const key = `${prospectId}/${crypto.randomUUID()}.${ext}`
  const full = resolveKey(key)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, buf, { flag: 'wx' })
  return key
}
export const readAsset = (key: string) => fs.readFile(resolveKey(key))
export const removeAsset = (key: string) => fs.rm(resolveKey(key), { force: true })
