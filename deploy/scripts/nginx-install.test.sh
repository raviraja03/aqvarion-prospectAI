#!/usr/bin/env bash
# Tests nginx-install.sh against a fake nginx in a temp directory (no root, no real Nginx). Usage: nginx-install.test.sh <path-to-nginx-install.sh> [confd|debian]
set -u
SCRIPT="$1"; LAYOUT="${2:-confd}"
T=$(mktemp -d); SHIM=$T/bin; mkdir -p $SHIM $T/etc/conf.d
if [ "$LAYOUT" = debian ]; then mkdir -p $T/etc/sites-available $T/etc/sites-enabled; AV=$T/etc/sites-available; else AV=$T/etc/conf.d; fi
printf '#!/usr/bin/env bash\necho 0\n' >$SHIM/id
cat >$SHIM/nginx <<'X'
#!/usr/bin/env bash
case "$1" in
  -v) echo "nginx version: nginx/1.24.0 (fake)" >&2 ;;
  -T) cat "$FAKE_DUMP" ;;
  -t) echo "nginx: test (fake) rc=${FAKE_TEST_RC:-0}" >&2; exit "${FAKE_TEST_RC:-0}" ;;
  -s) echo "fake reload" ;;
esac
X
printf '#!/usr/bin/env bash\necho "fake systemctl $*"\n' >$SHIM/systemctl
chmod +x $SHIM/*
export PATH="$SHIM:$PATH" NGINX_DIR=$T/etc CERTBOT_WEBROOT=$T/certbot
pass=0; fail=0
ok() { if [ "$1" = 0 ]; then echo "PASS  [$LAYOUT] $2"; pass=$((pass+1)); else echo "FAIL  [$LAYOUT] $2"; fail=$((fail+1)); fi; }

cat >$T/dump-base.txt <<'X'
# configuration file /etc/nginx/nginx.conf:
http {
    include /etc/nginx/conf.d/*.conf;
}
# configuration file /etc/nginx/conf.d/existing.conf:
server {
    listen 80;
    server_name shop.example.com;
}
X
echo "unrelated" > $AV/existing.conf
export FAKE_DUMP=$T/dump-base.txt

out=$(bash "$SCRIPT" demo demo.test.example http --yes --app-root $T/app 2>&1); rc=$?
ok $rc "1 clean http install exits 0"
[ -f $AV/demo.test.example.conf ]; ok $? "1 file written"
if [ "$LAYOUT" = debian ]; then [ -L $T/etc/sites-enabled/demo.test.example.conf ]; ok $? "1 enabled via symlink"; fi
grep -q 'server_name demo.test.example;' $AV/demo.test.example.conf; ok $? "1 hostname substituted"
grep -q "fake reload\|fake systemctl reload" <<<"$out"; ok $? "1 reloaded after passing nginx -t"
[ "$(cat $AV/existing.conf)" = unrelated ]; ok $? "1 foreign file untouched"

out=$(bash "$SCRIPT" demo demo.test.example full --yes --app-root $T/app --port 4100 2>&1); rc=$?
ok $rc "2 full stage over our own file exits 0"
ls $AV/demo.test.example.conf.bak.* >/dev/null 2>&1; ok $? "2 backup of our previous file"
grep -q 'listen 443 ssl' $AV/demo.test.example.conf; ok $? "2 https config in place"
grep -q 'server 127.0.0.1:4100' $AV/demo.test.example.conf; ok $? "2 --port substituted"
grep -q "alias $T/app/current/frontend/dist/assets/" $AV/demo.test.example.conf; ok $? "2 --app-root substituted"
grep -q "root $T/certbot;" $AV/demo.test.example.conf; ok $? "2 certbot webroot substituted"
! grep -q 'demo.aqvarion.com' $AV/demo.test.example.conf; ok $? "2 no template hostname left behind"

cat >>$T/dump-base.txt <<'X'
# configuration file /etc/nginx/conf.d/other.conf:
server {
    listen 443 ssl;
    server_name taken.example.com www.taken.example.com;
}
X
out=$(bash "$SCRIPT" demo taken.example.com http --yes 2>&1); rc=$?
[ $rc = 2 ]; ok $? "3 conflict exits 2 (got $rc)"
grep -q "already served by /etc/nginx/conf.d/other.conf" <<<"$out"; ok $? "3 names the owning file"
[ ! -e $AV/taken.example.com.conf ]; ok $? "3 nothing written"
out=$(bash "$SCRIPT" demo www.taken.example.com http --yes 2>&1); rc=$?
[ $rc = 2 ]; ok $? "3b second alias on the same server block also refused (got $rc)"

echo "server { server_name mine.example.com; }" > $AV/mine.example.com.conf
out=$(bash "$SCRIPT" demo mine.example.com http --yes 2>&1); rc=$?
[ $rc = 2 ]; ok $? "4 foreign target exits 2 (got $rc)"
[ "$(cat $AV/mine.example.com.conf)" = "server { server_name mine.example.com; }" ]; ok $? "4 foreign file unchanged"

export FAKE_TEST_RC=1
out=$(bash "$SCRIPT" demo bad.example.com http --yes 2>&1); rc=$?
[ $rc = 1 ]; ok $? "5 failing nginx -t exits 1 (got $rc)"
[ ! -e $AV/bad.example.com.conf ]; ok $? "5 new file removed"
if [ "$LAYOUT" = debian ]; then [ ! -e $T/etc/sites-enabled/bad.example.com.conf ]; ok $? "5 symlink removed"; fi
! grep -q "fake reload\|fake systemctl" <<<"$out"; ok $? "5 not reloaded"
export FAKE_TEST_RC=0
bash "$SCRIPT" demo again.example.com http --yes >/dev/null 2>&1
before=$(cat $AV/again.example.com.conf)
export FAKE_TEST_RC=1
bash "$SCRIPT" demo again.example.com full --yes >/dev/null 2>&1
[ "$(cat $AV/again.example.com.conf)" = "$before" ] && [ -n "$before" ]; ok $? "5b our previous file restored on failure"
export FAKE_TEST_RC=0

cp $T/dump-base.txt $T/dump-save.txt; export FAKE_DUMP=/nonexistent
out=$(bash "$SCRIPT" demo new.example.com http --yes 2>&1); rc=$?
[ $rc = 1 ] && grep -q "already invalid" <<<"$out"; ok $? "6 refuses when nginx -T fails"
[ ! -e $AV/new.example.com.conf ]; ok $? "6 nothing written"
export FAKE_DUMP=$T/dump-save.txt

# app host: stage full installs the shared proxy params file once
out=$(bash "$SCRIPT" app app.test.example full --yes --app-root $T/app 2>&1); rc=$?
ok $rc "8 app host full stage exits 0"
[ -f $T/etc/aqv_proxy_params.conf ]; ok $? "8 shared proxy params installed"
grep -q 'server_name app.test.example;' $AV/app.test.example.conf; ok $? "8 app hostname substituted"
grep -q "try_files \$uri \$uri/ /index.html;" $AV/app.test.example.conf; ok $? "8 SPA fallback present"

bash "$SCRIPT" demo 'bad host;rm' http --yes >/dev/null 2>&1; [ $? != 0 ]; ok $? "7 rejects an invalid hostname"
bash "$SCRIPT" demo x.example.com wrong --yes >/dev/null 2>&1; [ $? != 0 ]; ok $? "7 rejects an invalid stage"
bash "$SCRIPT" demo x.example.com http --port 99999999 --yes >/dev/null 2>&1; [ $? != 0 ]; ok $? "7 rejects an invalid port"
echo "[$LAYOUT] $pass passed, $fail failed"; rm -rf "$T"; [ $fail = 0 ]
