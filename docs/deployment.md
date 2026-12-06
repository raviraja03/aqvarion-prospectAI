# Deployment (Hostinger VPS, Nginx, PM2)

Hosts: `demo.aqvarion.com` (public demos) and `app.aqvarion.com` (admin). Both point at the VPS. `APP_ROOT=/var/www/prospectai`.

## 0. Prerequisites
Node 20+, PostgreSQL, Nginx >= 1.25.1 (configs use `http2 on`), certbot, PM2 (`npm i -g pm2`). DNS A records for both hosts. Ports 80/443 open.

## 1. Release layout
```
$APP_ROOT/releases/<timestamp>/   one directory per deploy
$APP_ROOT/current -> releases/<timestamp>
$APP_ROOT/shared/backend.env      secrets (chmod 600), see deploy/backend.env.production.example
```
```bash
TS=$(date +%Y%m%d%H%M%S); R=$APP_ROOT/releases/$TS
git clone <repo> $R && cd $R && git checkout <tag-or-branch>
npm ci && npm run build            # builds frontend/dist (admin app + demo.html bundle)
ln -sfn $APP_ROOT/shared/backend.env $R/backend/.env
```

## 2. Database
Back up first: `pg_dump -Fc prospectai > ~/pre-$TS.dump`. Then `npm run migrate -w backend` (applies migrations 001-005; see `docs/database-schema-as-built.md`).

**First admin (production does not auto-seed).** Once, with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` set in the environment of this one command (use a long random password and do not keep it in `.env`): `SEED_ADMIN_EMAIL=you@company.com SEED_ADMIN_PASSWORD=... npm run seed -w backend`. It creates the account only if that email does not already exist (safe to re-run). There is no in-app user management or password change yet; the same command with another email adds another **admin**; member and viewer accounts must be inserted or changed directly in the `users` table (see Known limitations in `docs/milestone1-release.md`).

## 3. Nginx (inspect first, never overwrite)
`deploy/scripts/nginx-install.sh` reads `nginx -T`, prints existing server names and listeners, and **stops without changing anything** if the hostname is served by a file that is not ours, the target file is foreign, or a `limit_req_zone` name collides. It backs up its own files, runs `nginx -t`, rolls back on failure and reloads only after a pass.
```bash
sudo deploy/scripts/nginx-install.sh demo demo.aqvarion.com http     # port-80 bootstrap
sudo certbot certonly --webroot -w /var/www/certbot -d demo.aqvarion.com
sudo deploy/scripts/nginx-install.sh demo demo.aqvarion.com full     # HTTPS site
# same three steps for the admin host with "app app.aqvarion.com"
```
Review the printed inventory before answering the reload prompt. Certificates renew with certbot's timer; check `certbot renew --dry-run`.

## 4. PM2
```bash
ln -sfn $R $APP_ROOT/current
pm2 start $APP_ROOT/current/deploy/pm2/ecosystem.config.cjs --env production
pm2 save && pm2 startup            # run the command it prints
```
Single instance on purpose (see the comments in the ecosystem file). Logs: `/var/log/prospectai/`. Create it first: `sudo mkdir -p /var/log/prospectai && sudo chown $USER /var/log/prospectai`.

## 5. Verify
```bash
curl -s http://127.0.0.1:4000/health/ready
deploy/scripts/smoke-test.sh https://demo.aqvarion.com <live-slug> --nginx --health-path /healthz
BASE=https://demo.aqvarion.com node deploy/scripts/browser-check.mjs <live-slug>   # needs playwright-core
```
Then publish two or three demos from the admin app, open each on a phone, refresh a nested URL, unpublish one (expect the 410 page), request a missing slug (404), and extend/expire one.

## 6. Day-to-day deploys
Repeat section 1, 2, then `ln -sfn $R $APP_ROOT/current && pm2 reload prospectai-api`. Keep the last 3-5 releases.

## Rollback
1. **Code**: `ln -sfn $APP_ROOT/releases/<previous> $APP_ROOT/current && pm2 reload prospectai-api`, then re-run the smoke test.
2. **Database** (only if the release added a migration): `npm run migrate:down -w backend` rolls back the latest one (004 drops the published-demo tables and **all published demos**; restore from the dump instead if you need to keep them: `pg_restore -c -d prospectai ~/pre-<ts>.dump`).
3. **Nginx**: the installer left `<file>.bak.<timestamp>` beside our file. Restore it, `sudo nginx -t`, `sudo systemctl reload nginx`. To remove the demo host entirely, delete our `demo.aqvarion.com.conf` (and its symlink in `sites-enabled`) and reload. Foreign files are never touched.
4. **Emergency take-down of one demo**: unpublish it in the admin app (instant, no deploy).

## Troubleshooting
`/health/ready` 503: database down or `frontend/dist/demo.html` missing (run the build, check `DEMO_DIST_DIR`). Demo shows 503: same bundle cause. 502 from Nginx: PM2 process down (`pm2 logs prospectai-api`). API refuses to start in production: `PUBLIC_DEMO_BASE_URL` must be https and `AI_PROVIDER` must not be `mock`.

## PM2 command reference
| Task | Command |
|---|---|
| Start | `pm2 start $APP_ROOT/current/deploy/pm2/ecosystem.config.cjs --env production` |
| Status / live monitor | `pm2 status` · `pm2 monit` |
| Logs | `pm2 logs prospectai-api --lines 200` (`--err` for errors only) |
| Zero-downtime deploy | `pm2 reload prospectai-api` |
| Restart (after env changes) | `pm2 restart prospectai-api --update-env` |
| Stop / remove | `pm2 stop prospectai-api` · `pm2 delete prospectai-api` |
| Survive reboots | `pm2 save` then `pm2 startup` (run the line it prints) |
| Rotate logs | `pm2 install pm2-logrotate` |
