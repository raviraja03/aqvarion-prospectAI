import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { env } from '../config/env'

/**
 * Asset storage behind a small interface: local disk (default) or Cloudinary (STORAGE_DRIVER=cloudinary).
 * Keys are generated server-side; user-supplied names never reach the filesystem or a remote public id.
 * The driver is chosen at save time; reads/deletes dispatch on the key prefix ("cld:" = Cloudinary), so
 * assets saved before a driver switch keep working.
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

const CLD_RE = /^cld:[A-Za-z0-9_/-]{1,200}\.(jpg|png|webp)$/
const root = () => path.resolve(env().UPLOAD_DIR)

function resolveKey(key: string): string {
  if (!KEY_RE.test(key)) throw new Error('Invalid storage key')
  const full = path.resolve(root(), key)
  if (!full.startsWith(root() + path.sep)) throw new Error('Invalid storage key')
  return full
}

export async function saveAsset(prospectId: string, buf: Buffer, ext: SniffedImage['ext']): Promise<string> {
  if (env().STORAGE_DRIVER === 'cloudinary') return cloudinarySave(prospectId, buf, ext)
  const key = `${prospectId}/${crypto.randomUUID()}.${ext}`
  const full = resolveKey(key)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, buf, { flag: 'wx' })
  return key
}
export const readAsset = (key: string): Promise<Buffer> => (key.startsWith('cld:') ? cloudinaryRead(key) : fs.readFile(resolveKey(key)))
export const removeAsset = (key: string): Promise<void> => (key.startsWith('cld:') ? cloudinaryRemove(key) : fs.rm(resolveKey(key), { force: true }))

// ---------------- Cloudinary driver (REST, signed uploads) ----------------

const MAX_READ_BYTES = 12 * 1024 * 1024

const trimSlash = (u: string) => (u.endsWith('/') ? u.slice(0, -1) : u)

function cldCfg() {
  const e = env()
  return { cloud: e.CLOUDINARY_CLOUD_NAME!, key: e.CLOUDINARY_API_KEY!, secret: e.CLOUDINARY_API_SECRET!, folder: e.CLOUDINARY_FOLDER, api: trimSlash(e.CLOUDINARY_API_BASE), cdn: trimSlash(e.CLOUDINARY_DELIVERY_BASE) }
}

/** Cloudinary signature: SHA-1 of the sorted "k=v&k=v" params of the request followed by the API secret. */
export function cloudinarySign(params: Record<string, string | number>, secret: string): string {
  const str = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&')
  return crypto.createHash('sha1').update(str + secret).digest('hex')
}

async function cloudinarySave(prospectId: string, buf: Buffer, ext: SniffedImage['ext']): Promise<string> {
  const c = cldCfg()
  const publicId = `${c.folder}/${prospectId}/${crypto.randomUUID()}`
  const timestamp = Math.floor(Date.now() / 1000)
  const signature = cloudinarySign({ public_id: publicId, timestamp }, c.secret)
  const form = new FormData()
  form.set('file', new Blob([new Uint8Array(buf)], { type: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` }), `upload.${ext}`)
  form.set('api_key', c.key)
  form.set('timestamp', String(timestamp))
  form.set('public_id', publicId)
  form.set('signature', signature)
  const res = await fetch(`${c.api}/v1_1/${c.cloud}/image/upload`, { method: 'POST', body: form, signal: AbortSignal.timeout(30_000) })
  if (!res.ok) throw new Error(`Cloudinary upload failed (HTTP ${res.status})`)
  const json = (await res.json()) as { public_id?: string; format?: string }
  if (!json.public_id || !json.format || !/^(jpg|png|webp)$/.test(json.format === 'jpeg' ? 'jpg' : json.format)) throw new Error('Cloudinary returned an unexpected response')
  const key = `cld:${json.public_id}.${json.format === 'jpeg' ? 'jpg' : json.format}`
  if (!CLD_RE.test(key)) throw new Error('Cloudinary returned an unexpected public id')
  return key
}

function cldParts(key: string) {
  if (!CLD_RE.test(key)) throw new Error('Invalid storage key')
  const body = key.slice(4)
  const dot = body.lastIndexOf('.')
  return { publicId: body.slice(0, dot), ext: body.slice(dot + 1) }
}

async function cloudinaryRead(key: string): Promise<Buffer> {
  const c = cldCfg()
  const { publicId, ext } = cldParts(key)
  const res = await fetch(`${c.cdn}/${c.cloud}/image/upload/${publicId}.${ext}`, { signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`Cloudinary read failed (HTTP ${res.status})`)
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_READ_BYTES) throw new Error('Remote image is too large')
  if (!sniffImage(buf)) throw new Error('Remote object is not a supported image')
  return buf
}

async function cloudinaryRemove(key: string): Promise<void> {
  const c = cldCfg()
  const { publicId } = cldParts(key)
  const timestamp = Math.floor(Date.now() / 1000)
  const body = new URLSearchParams({ public_id: publicId, timestamp: String(timestamp), api_key: c.key, signature: cloudinarySign({ public_id: publicId, timestamp }, c.secret) })
  const res = await fetch(`${c.api}/v1_1/${c.cloud}/image/destroy`, { method: 'POST', body, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`Cloudinary delete failed (HTTP ${res.status})`)
}
