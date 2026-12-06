#!/usr/bin/env bash
# Installs one of the AQVARION Nginx site files WITHOUT overwriting anything you already have.
#
#   sudo ./nginx-install.sh <demo|app> <hostname> <http|full> [--app-root /var/www/prospectai] [--port 4000] [--yes]
#
# Stages: "http" installs the port-80-only file used to obtain a certificate; "full" installs the HTTPS site.
# What it does, in order:
#   1. READS the live configuration (nginx -T) and prints every server_name / listen already in use.
#   2. REFUSES (exit 2) if <hostname> is already served by a file that is not ours, or if the target file
#      exists and is not marked "managed-by: aqvarion-prospectai". It never edits or deletes foreign files.
#   3. Writes the new file, enables it, runs `nginx -t`. If the test fails it removes what it added (rollback),
#      restores the previous version of OUR file if we replaced one, and exits 1. Nginx is never reloaded on a failed test.
#   4. Reloads Nginx only after `nginx -t` passes (asks first unless --yes).
set -euo pipefail

usage() { sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-1}"; }
[ $# -ge 3 ] || usage 1
KIND=$1; HOST=$2; STAGE=$3; shift 3
APP_ROOT=/var/www/prospectai; PORT=4000; YES=0
while [ $# -gt 0 ]; do
  case $1 in
    --app-root) APP_ROOT=$2; shift 2 ;;
    --port) PORT=$2; shift 2 ;;
    --yes) YES=1; shift ;;
    -h|--help) usage 0 ;;
    *) echo "unknown option: $1"; usage 1 ;;
  esac
done
case $KIND in demo|app) ;; *) echo "kind must be demo or app"; exit 1 ;; esac
case $STAGE in http|full) ;; *) echo "stage must be http or full"; exit 1 ;; esac
[[ $HOST =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ]] || { echo "invalid hostname: $HOST"; exit 1; }
[[ $PORT =~ ^[0-9]{1,5}$ ]] || { echo "invalid port: $PORT"; exit 1; }

HERE=$(cd "$(dirname "$0")" && pwd)
SRC_DIR="$HERE/../nginx"
if [ "$KIND" = demo ]; then SRC="$SRC_DIR/$([ "$STAGE" = http ] && echo demo-http.conf || echo demo.conf)"; DEFAULT_HOST=demo.aqvarion.com
else SRC="$SRC_DIR/app.conf"; DEFAULT_HOST=app.aqvarion.com; [ "$STAGE" = http ] && SRC="$SRC_DIR/demo-http.conf"; fi
[ -f "$SRC" ] || { echo "template not found: $SRC"; exit 1; }
MARK="managed-by: aqvarion-prospectai"
CERTBOT_WEBROOT=${CERTBOT_WEBROOT:-/var/www/certbot}

command -v nginx >/dev/null || { echo "nginx is not installed or not in PATH"; exit 1; }
[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo) - it writes to /etc/nginx"; exit 1; }
NGX=${NGINX_DIR:-/etc/nginx}; AVAIL=$NGX/sites-available; ENABLED=$NGX/sites-enabled
if [ -d "$AVAIL" ] && [ -d "$ENABLED" ]; then MODE=debian; TARGET=$AVAIL/$HOST.conf; LINK=$ENABLED/$HOST.conf
else MODE=confd; TARGET=$NGX/conf.d/$HOST.conf; LINK=""; fi

echo "== 1. Existing Nginx configuration (read only) =="
nginx -v 2>&1 || true
DUMP=$(mktemp); trap 'rm -f "$DUMP"' EXIT
nginx -T >"$DUMP" 2>/dev/null || { echo "nginx -T failed: your CURRENT configuration is already invalid. Fix that first; nothing was changed."; exit 1; }
# (informational only: a grep that finds nothing must not abort the script)
echo "Configuration files loaded:"; { grep -E '^# configuration file ' "$DUMP" || true; } | sed 's/^# configuration file /  /; s/:$//'
echo "Server names and listeners in use:"
{ grep -E '^[[:space:]]*(server_name|listen)[[:space:]]' "$DUMP" || true; } | sed 's/^[[:space:]]*/  /' | sort | uniq -c | sort -rn | head -40

echo "== 2. Conflict checks =="
# Which file currently declares this server_name?
OWNER=$(awk -v host="$HOST" '
  /^# configuration file / { f=$4; sub(/:$/,"",f) }
  /^[ \t]*server_name[ \t]/ { for (i=2;i<=NF;i++) { n=$i; sub(/;$/,"",n); if (n==host) print f } }' "$DUMP" | sort -u)
if [ -n "$OWNER" ]; then
  for f in $OWNER; do
    if [ "$f" = "$TARGET" ] && grep -q "$MARK" "$TARGET"; then continue; fi
    echo "STOP: $HOST is already served by $f (not managed by this installer). Nothing was changed."
    echo "      Review it, then merge by hand, or choose another hostname."; exit 2
  done
fi
if [ -e "$TARGET" ] && ! grep -q "$MARK" "$TARGET"; then
  echo "STOP: $TARGET already exists and is not ours. Nothing was changed."; diff -u "$TARGET" "$SRC" | head -40 || true; exit 2
fi
if [ -e "$LINK" ] && [ ! -L "$LINK" ]; then echo "STOP: $LINK exists and is not a symlink. Nothing was changed."; exit 2; fi
for z in aqv_demo aqv_login; do
  if grep -q "^[ \t]*limit_req_zone .*zone=$z:" "$DUMP" && ! { [ -e "$TARGET" ] && grep -q "zone=$z:" "$TARGET"; }; then
    if grep -q "zone=$z:" "$SRC"; then echo "STOP: a limit_req_zone named $z is already defined elsewhere (it would make nginx -t fail)."; exit 2; fi
  fi
done
echo "No conflicts."

echo "== 3. Installing $TARGET ($STAGE stage) =="
TMP=$(mktemp)
sed -e "s#demo\.aqvarion\.com#$([ "$KIND" = demo ] && echo "$HOST" || echo demo.aqvarion.com)#g" \
    -e "s#app\.aqvarion\.com#$([ "$KIND" = app ] && echo "$HOST" || echo app.aqvarion.com)#g" \
    -e "s#/var/www/prospectai#$APP_ROOT#g" -e "s#/var/www/certbot#$CERTBOT_WEBROOT#g" \
    -e "s#127\.0\.0\.1:4000#127.0.0.1:$PORT#g" "$SRC" >"$TMP"
# In the http stage of an app host the template is the demo bootstrap file: point it at the right name.
[ "$KIND" = app ] && [ "$STAGE" = http ] && sed -i "s#server_name demo\.aqvarion\.com;#server_name $HOST;#" "$TMP"

BACKUP=""; ADDED_PARAMS=0
if [ -e "$TARGET" ]; then BACKUP="$TARGET.bak.$(date +%Y%m%d%H%M%S)"; cp -p "$TARGET" "$BACKUP"; echo "Backed up our previous file to $BACKUP"; fi
mkdir -p "$CERTBOT_WEBROOT"
if [ "$KIND" = app ] && [ "$STAGE" = full ] && [ ! -e $NGX/aqv_proxy_params.conf ]; then install -m 644 "$SRC_DIR/aqv_proxy_params.conf" $NGX/aqv_proxy_params.conf; ADDED_PARAMS=1; fi
install -m 644 "$TMP" "$TARGET"; rm -f "$TMP"
[ "$MODE" = debian ] && ln -sfn "$TARGET" "$LINK"

rollback() {
  echo "nginx -t FAILED: rolling back."
  if [ -n "$BACKUP" ]; then cp -p "$BACKUP" "$TARGET"; else rm -f "$TARGET"; [ -n "$LINK" ] && rm -f "$LINK"; fi
  [ "$ADDED_PARAMS" = 1 ] && rm -f $NGX/aqv_proxy_params.conf
  echo "Previous state restored. Nginx was not reloaded."; exit 1
}
echo "== 4. Testing =="
nginx -t || rollback
if [ "$YES" -eq 1 ]; then ans=y; else read -r -p "Configuration OK. Reload Nginx now? [y/N] " ans; fi
if [[ ${ans:-n} =~ ^[Yy]$ ]]; then systemctl reload nginx 2>/dev/null || nginx -s reload; echo "Nginx reloaded."; else echo "Not reloaded. Run: sudo systemctl reload nginx"; fi
if [ "$STAGE" = http ]; then
  echo "Next: sudo certbot certonly --webroot -w /var/www/certbot -d $HOST   then re-run this script with the 'full' stage."
fi
