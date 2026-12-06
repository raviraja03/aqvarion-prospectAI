// PM2 process file for the AQVARION ProspectAI API (it also serves every published demo).
//
//   pm2 start deploy/pm2/ecosystem.config.cjs --env production
//   pm2 save && pm2 startup        # restart after reboot
//
// ONE process on purpose. Analysis/generation jobs run in an in-process queue and the rate limiters keep their
// counters in memory; a second instance would double-run recovery at start-up and halve every limit's accuracy.
// One Node process handles many demos (a demo is a database row, not a process). If you ever need more capacity,
// move the job queue and rate limiter to Redis first.
//
// Layout expected on the server (APP_ROOT defaults to /var/www/prospectai):
//   $APP_ROOT/current  -> symlink to releases/<timestamp>   (switched on deploy, switched back on rollback)
//   $APP_ROOT/shared/backend.env                             (secrets, chmod 600; symlinked as backend/.env in each release)
const path = require('node:path')

const root = process.env.APP_ROOT || '/var/www/prospectai'
const logs = process.env.LOG_DIR || '/var/log/prospectai'

module.exports = {
  apps: [
    {
      name: 'prospectai-api',
      cwd: path.join(root, 'current', 'backend'), // dotenv reads ./.env from here
      script: 'start.mjs', // loads src/server.ts through tsx (a plain .mjs so PM2 does not try to compile TypeScript itself)
      interpreter: 'node',
      exec_mode: 'fork',
      instances: 1,

      autorestart: true,
      exp_backoff_restart_delay: 200, // back off if it crash-loops instead of hammering the database
      max_restarts: 20,
      min_uptime: '20s',
      max_memory_restart: '700M',
      kill_timeout: 20000, // server.ts drains running jobs for up to 15 s on SIGINT/SIGTERM
      listen_timeout: 15000,

      time: true,
      merge_logs: true,
      out_file: path.join(logs, 'api.out.log'),
      error_file: path.join(logs, 'api.err.log'),

      env: { NODE_ENV: 'development' },
      env_production: { NODE_ENV: 'production' },
    },
  ],
}
