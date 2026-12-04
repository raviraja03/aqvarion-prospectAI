import { Sequelize } from 'sequelize-typescript'
import { env } from '../config/env'
import { logger } from '../config/logger'
import { models } from '../models'

export function createSequelize(url = env().DATABASE_URL, ssl = env().DB_SSL): Sequelize {
  return new Sequelize(url, {
    dialect: 'postgres',
    models,
    logging: false,
    dialectOptions: ssl ? { ssl: { rejectUnauthorized: false } } : {},
    define: { underscored: true, timestamps: true },
    pool: { max: 10, min: 0, idle: 10_000 },
  })
}

let instance: Sequelize | null = null
export function db(): Sequelize {
  if (!instance) {
    instance = createSequelize()
    logger.debug('Sequelize initialised')
  }
  return instance
}
export function setDb(s: Sequelize | null) {
  instance = s
}
