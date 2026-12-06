#!/usr/bin/env bash
# Post-deploy smoke test for the demo host. Read-only: it only sends GET/HEAD/POST-405 probes.
#
#   deploy/scripts/smoke-test.sh <base-url> [slug] [--nginx] [--health-path /healthz]
#
#   base-url        https://demo.aqvarion.com   (or http://localhost:4000 straight against the API)
#   slug            a PUBLISHED, LIVE demo to probe (omit to run only the checks that need no demo)
#   --nginx         also assert what only Nginx does: HTTP->HTTPS redirect, HSTS, 405 on writes, /api/v1 blocked
#   --health-path   default /health/ready (use /healthz behind the supplied Nginx config)
#
# Exit status is the number of failed checks (0 = all passed), so it can gate a deploy or a rollback.
set -u

BASE=${1:-}; [ -n "$BASE" ] || { sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 64; }
shift
SLUG=""; NGINX=0; HEALTH=/health/ready
if [ $# -gt 0 ] && [[ $1 != --* ]]; then SLUG=$1; shift; fi
while [ $# -gt 0 ]; do
  case $1 in
    --nginx) NGINX=1 ;;
    --health-path) HEALTH=$2; shift ;;
    *) echo "unknown option $1"; exit 64 ;;
  esac
  shift
done
BASE=${BASE%/}
command -v curl >/dev/null || { echo "curl is required"; exit 64; }

PASS=0; FAIL=0
ok()  { PASS=$((PASS+1)); printf 'PASS  %s\n' "$1"; }
bad() { FAIL=$((FAIL+1)); printf 'FAIL  %s\n' "$1"; }
check() { if [ "$1" = 0 ]; then ok "$2"; else bad "$2${3:+  ($3)}"; fi; }
C="curl -sS --max-time 20"

# headers + body of a GET in two variables
fetch() { # url -> sets H (headers, lower-cased) B (body) S (status)
  local out; out=$($C -D - -o /tmp/aqv_smoke_body.$$ -w 'HTTPSTATUS:%{http_code}' "$1" 2>&1) || { S=000; H=""; B=""; return; }
  S=${out##*HTTPSTATUS:}; H=$(printf '%s' "${out%HTTPSTATUS:*}" | tr -d '\r' | tr 'A-Z' 'a-z')
  if printf '%s' "$H" | grep -q '^content-type: image/'; then B=""; else B=$(cat /tmp/aqv_smoke_body.$$ 2>/dev/null); fi # never load binary bodies into a variable
}
trap 'rm -f /tmp/aqv_smoke_body.$$' EXIT
has() { printf '%s' "$H" | grep -qiE "$1"; }

echo "Smoke test: $BASE ${SLUG:+(demo: $SLUG)}"

# ---- health ----
fetch "$BASE$HEALTH"
[ "$S" = 200 ] && printf '%s' "$B" | grep -q '"status":"ok"'; check $? "health $HEALTH is ok" "status $S"

# ---- HTTPS (only when the base URL is https) ----
if [[ $BASE == https://* ]]; then
  HOSTNAME_ONLY=${BASE#https://}; HOSTNAME_ONLY=${HOSTNAME_ONLY%%/*}
  fetch "$BASE/"
  [ "$S" != 000 ]; check $? "TLS handshake succeeds with a valid certificate"
  has '^strict-transport-security: max-age=[0-9]{6,}'; check $? "HSTS header present"
  [ "$(printf '%s' "$H" | grep -ci '^strict-transport-security:')" -le 1 ]; check $? "exactly one HSTS header"
  R=$($C -o /dev/null -w '%{http_code} %{redirect_url}' "http://$HOSTNAME_ONLY/" 2>&1 || true)
  [[ $R == 301\ https://* ]]; check $? "http:// redirects to https:// (301)" "$R"
  if command -v openssl >/dev/null; then
    END=$(echo | openssl s_client -servername "$HOSTNAME_ONLY" -connect "$HOSTNAME_ONLY:443" 2>/dev/null | openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)
    if [ -n "$END" ]; then
      LEFT=$(( ( $(date -d "$END" +%s 2>/dev/null || echo 0) - $(date +%s) ) / 86400 ))
      [ "$LEFT" -ge 14 ]; check $? "certificate valid for at least 14 more days" "$LEFT days left, expires $END"
    fi
  fi
fi

# ---- missing and malformed slugs ----
fetch "$BASE/this-demo-does-not-exist-$$"
[ "$S" = 404 ] && printf '%s' "$B" | grep -q 'Demo not found'; check $? "unknown slug -> 404 page" "status $S"
has '^x-robots-tag:.*noindex'; check $? "404 page is noindex"
for bad in '/..%2f..%2fetc%2fpasswd' '/Bad_Slug' '/%00' '/assets/..%2f..%2fbackend%2f.env'; do
  fetch "$BASE$bad"
  [ "$S" = 404 ] || [ "$S" = 400 ] || [ "$S" = 403 ]; check $? "malformed path $bad is refused" "status $S"
  printf '%s' "$B" | grep -qE 'root:|JWT_SECRET|DATABASE_URL'; [ $? != 0 ]; check $? "no file contents leaked for $bad"
done

# ---- Nginx-only behaviour ----
if [ "$NGINX" = 1 ]; then
  fetch "$BASE/api/v1/auth/me"
  [ "$S" = 404 ]; check $? "admin API is not reachable on the demo host" "status $S"
  S2=$($C -o /dev/null -w '%{http_code}' -X POST "$BASE/${SLUG:-x-demo}" 2>&1 || true)
  [ "$S2" = 405 ]; check $? "writes are refused (POST -> 405)" "status $S2"
fi

# ---- a live demo ----
if [ -n "$SLUG" ]; then
  fetch "$BASE/$SLUG"
  MAIN=$B
  [ "$S" = 200 ]; check $? "GET /$SLUG -> 200" "status $S"
  has '^content-type: text/html'; check $? "served as HTML"
  has '^x-robots-tag:.*noindex'; check $? "X-Robots-Tag noindex header"
  printf '%s' "$B" | grep -q '<meta name="robots" content="noindex'; check $? "robots noindex meta tag"
  printf '%s' "$B" | grep -qE '<title>[^<]+</title>'; check $? "page has a title"
  printf '%s' "$B" | grep -qE '<meta name="description" content="[^"]+"'; check $? "page has a description"
  printf '%s' "$B" | grep -q '<meta property="og:title"'; check $? "social preview tags present"
  has "^content-security-policy:.*script-src 'self'"; check $? "CSP restricts scripts to the site itself"
  has '^x-frame-options: deny'; check $? "cannot be framed"
  has '^cache-control: .*no-(cache|store)'; check $? "page revalidates on every load (so expiry is enforced)"
  printf '%s' "$B" | grep -q 'id="demo-data"'; check $? "site data block present"
  [ "$(printf '%s' "$B" | grep -c '</script><script>alert')" = 0 ]; check $? "no unescaped script breakout in the page"

  for nested in "/$SLUG/" "/$SLUG/menu" "/$SLUG/a/b/c"; do
    fetch "$BASE$nested"
    [ "$S" = 200 ] && [ "$B" = "$MAIN" ]; check $? "refresh of nested route $nested serves the same demo" "status $S"
  done

  JS=$(printf '%s' "$MAIN" | grep -oE '/assets/[A-Za-z0-9._-]+\.js' | head -1)
  if [ -n "$JS" ]; then
    fetch "$BASE$JS"
    [ "$S" = 200 ] && has '^content-type: .*javascript'; check $? "site bundle $JS loads" "status $S"
    has '^cache-control: .*immutable'; check $? "bundle is cached as immutable"
  else bad "could not find the site bundle in the page"; fi

  IMG=$(printf '%s' "$MAIN" | grep -oE '/api/public/demos/[a-z0-9-]+/assets/[0-9a-f-]{36}' | head -1)
  if [ -n "$IMG" ]; then
    fetch "$BASE$IMG"
    [ "$S" = 200 ] && has '^content-type: image/webp'; check $? "demo image loads as optimised WebP" "status $S"
    has '^etag:'; check $? "image has an ETag"
    has '^cache-control: public'; check $? "image is cacheable"
  else printf 'INFO  this demo has no images, image checks skipped\n'; fi

  H2=$($C -I "$BASE/$SLUG" 2>&1 | head -1)
  printf '%s' "$H2" | grep -q ' 200'; check $? "HEAD /$SLUG works" "$H2"
fi

echo
echo "$PASS passed, $FAIL failed"
exit "$FAIL"
