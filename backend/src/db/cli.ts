import { env } from '../config/env'
import { db } from './sequelize'
import { migrator } from './migrate'
import { seedAdmin } from './seed'

const cmd = process.argv[2]
const sequelize = db()
try {
  if (cmd === 'up') {
    const done = await migrator(sequelize).up()
    console.log(done.length ? `Applied: ${done.map((m) => m.name).join(', ')}` : 'Database is up to date')
  } else if (cmd === 'down') {
    const done = await migrator(sequelize).down()
    console.log(`Reverted: ${done.map((m) => m.name).join(', ') || 'nothing'}`)
  } else if (cmd === 'seed') {
    console.log('Admin seed:', await seedAdmin(env().SEED_ADMIN_EMAIL, env().SEED_ADMIN_PASSWORD))
  } else {
    console.error('Usage: tsx src/db/cli.ts up|down|seed')
    process.exitCode = 1
  }
} finally {
  await sequelize.close()
}
