import os from 'node:os'
import path from 'node:path'

// Runs in every test worker before any module is imported.
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_SECRET: 'x'.repeat(40),
  AI_PROVIDER: 'mock',
  LOG_LEVEL: 'silent',
  UPLOAD_DIR: path.join(os.tmpdir(), `prospectai-uploads-${process.pid}`),
})
