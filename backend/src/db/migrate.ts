import { Umzug, SequelizeStorage } from 'umzug'
import type { Sequelize } from 'sequelize'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import fs from 'node:fs'

const dir = path.join(import.meta.dirname, 'migrations')

export function migrator(sequelize: Sequelize) {
  const files = fs.readdirSync(dir).filter((f) => /^\d+_.*\.ts$/.test(f)).sort()
  return new Umzug({
    migrations: files.map((f) => ({
      name: f.replace(/\.ts$/, ''),
      up: async () => (await import(pathToFileURL(path.join(dir, f)).href)).up(sequelize.getQueryInterface()),
      down: async () => (await import(pathToFileURL(path.join(dir, f)).href)).down(sequelize.getQueryInterface()),
    })),
    context: sequelize.getQueryInterface(),
    storage: new SequelizeStorage({ sequelize, tableName: 'schema_migrations' }),
    logger: undefined,
  })
}
