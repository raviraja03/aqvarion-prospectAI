// Starts a throwaway PostgreSQL (embedded binaries, no install or password needed) for local development
// when you don't have a database handy. Data lives in backend/.devdb and survives restarts.
//   npm run dev:db -w backend      then set DATABASE_URL=postgres://postgres:postgres@localhost:54320/prospectai
import EmbeddedPostgres from 'embedded-postgres'
import fs from 'node:fs'
import path from 'node:path'

const dir = path.resolve(import.meta.dirname, '../.devdb')
const fresh = !fs.existsSync(path.join(dir, 'PG_VERSION'))
const pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: 54320, persistent: true, initdbFlags: ['--encoding=UTF8', '--locale=C'] })
if (fresh) await pg.initialise()
await pg.start()
if (fresh) await pg.createDatabase('prospectai')
console.log('Dev Postgres ready: postgres://postgres:postgres@localhost:54320/prospectai  (Ctrl+C to stop)')
const stop = async () => { await pg.stop(); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
