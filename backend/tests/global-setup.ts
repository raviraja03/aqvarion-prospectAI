import EmbeddedPostgres from 'embedded-postgres'
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import path from 'node:path'

// Real PostgreSQL (embedded binaries) for the whole run: no mocks of the database layer.
let pg: EmbeddedPostgres | null = null
const dir = path.join(os.tmpdir(), `prospectai-test-pg-${process.pid}`)
const freePort = () => new Promise<number>((resolve, reject) => {
  const srv = net.createServer()
  srv.listen(0, '127.0.0.1', () => { const p = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(p)) })
  srv.on('error', reject)
})

export async function setup() {
  const PORT = await freePort()
  fs.rmSync(dir, { recursive: true, force: true })
  pg = new EmbeddedPostgres({ databaseDir: dir, user: 'postgres', password: 'postgres', port: PORT, persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'] })
  await pg.initialise()
  await pg.start()
  await pg.createDatabase('prospectai_test')
  process.env.DATABASE_URL = `postgres://postgres:postgres@localhost:${PORT}/prospectai_test`
}

export async function teardown() {
  await pg?.stop()
  fs.rmSync(dir, { recursive: true, force: true })
}
