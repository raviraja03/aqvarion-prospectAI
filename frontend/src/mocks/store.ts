import type { ActivityItem, Project, PublishedDemo } from '@/types'
import { seedActivity, seedDemos, seedProjects } from './seed'

// In-memory + localStorage backed mock database. Swap services/* for real API calls later.
const KEY = 'prospectai.mock.v1'

interface DB { projects: Project[]; demos: PublishedDemo[]; activity: ActivityItem[] }

function seed(): DB {
  return structuredClone({ projects: seedProjects, demos: seedDemos, activity: seedActivity })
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

export function uid(prefix: string) {
  return `${prefix}${Math.random().toString(36).slice(2, 10)}`
}

export function addActivity(kind: ActivityItem['kind'], message: string) {
  db.activity.unshift({ id: uid('a'), kind, message, at: new Date().toISOString(), read: false })
  db.activity = db.activity.slice(0, 50)
}

export const delay = <T,>(value: T, ms = 350) => new Promise<T>((r) => setTimeout(() => r(structuredClone(value)), ms))
