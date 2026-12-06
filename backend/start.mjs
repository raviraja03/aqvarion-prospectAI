// Production entry point (used by PM2): runs the TypeScript sources in THIS process through tsx.
// Equivalent to `npm run start` (tsx src/server.ts) but a plain .mjs file, so a process manager does not try to
// compile TypeScript itself, and signals (SIGINT/SIGTERM) reach server.ts directly for a graceful shutdown.
import { fileURLToPath } from 'node:url'
import { register } from 'tsx/esm/api'

// Locate tsconfig.json from THIS file's real path, not from the working directory. With a release layout where
// `current` is a symlink to releases/<timestamp>, the two can differ, and without the tsconfig the decorators
// used by the Sequelize models do not compile.
process.env.TSX_TSCONFIG_PATH ??= fileURLToPath(new URL('./tsconfig.json', import.meta.url))

register()
await import('./src/server.ts')
