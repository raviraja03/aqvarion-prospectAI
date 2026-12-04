import type { PublishedDemo } from '@/types'
import { seedDemos } from './seed'

// Mock database for features whose backend ships in later phases (Published Demos -> Phase 5).
const KEY = 'prospectai.mock.demos.v1'

interface DB { demos: PublishedDemo[] }

function seed(): DB {
  return structuredClone({ demos: seedDemos })
}

function load(): DB {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as DB
  } catch { /* fall through to seed */ }
  return seed()
}

let db: DB = load()

export function getDb(): DB { return db }
export function save() { localStorage.setItem(KEY, JSON.stringify(db)) }
export function resetDb() { db = seed(); save() }

export const delay = <T,>(value: T, ms = 350) => new Promise<T>((r) => setTimeout(() => r(structuredClone(value)), ms))
