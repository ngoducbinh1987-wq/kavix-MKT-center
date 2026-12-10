#!/usr/bin/env bash
# KAVIX V3 - cai may chu CHAY THU (Ubuntu 24.04/26.04, >= 4 GB RAM). Chay lai nhieu lan an toan (= cap nhat).
#   curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/v3/deploy/v3/server/install.sh | sudo bash
# Ban thu co co so du lieu RIENG, khong noi Supabase/WordPress/email that, AI tat (khong co khoa).
# Cong ra ngoai: 22 (SSH), 80/443 (KMC), 8443 (Paperclip), 9443 (n8n, them lop mat khau).
# Moi bi mat tao ngay tren may, nam o /etc/kavix (chi root doc). Chu khong dau vi man hinh KVM khong hien dau.
set -Eeuo pipefail

main() {
  [ "$(id -u)" = 0 ] || { echo "Can chay bang sudo"; exit 1; }
  [ "$(uname -m)" = x86_64 ] || { echo "Chi ho tro x86_64"; exit 1; }
  REPO=${KAVIX_REPO:-https://github.com/ngoducbinh1987-wq/kavix-MKT-center.git}
  BRANCH=${KAVIX_BRANCH:-v3}
  NODE_V=24.23.0
  ETC=/etc/kavix
  APP=/opt/kavix/app
  NODE=/opt/kavix/node/bin/node
  LOG=/var/log/kavix-install.log
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a LC_ALL=C.UTF-8
  umask 022
  cd /
  touch $LOG; chmod 600 $LOG
  say() { echo; echo "== $*"; echo "== $(date +%T) $*" >> $LOG; }
  q() { "$@" >> $LOG 2>&1 </dev/null; }
  trap '[ "$BASHPID" = "$$" ] && { echo; echo "!! LOI o dong $LINENO. Nhat ky:"; tail -25 $LOG; }' ERR

  say "1/9 Goi he thong"
  for i in 1 2 3; do q apt-get -o DPkg::Lock::Timeout=300 update && break || sleep 10; done
  q apt-get -o DPkg::Lock::Timeout=300 install -y postgresql caddy git ufw fail2ban unattended-upgrades curl ca-certificates xz-utils build-essential python3 openssl bind9-dnsutils
  if ! swapon --show | grep -q .; then
    q fallocate -l 3G /swapfile; chmod 600 /swapfile; q mkswap /swapfile; q swapon /swapfile
    grep -q '^/swapfile' /etc/fstab || echo "/swapfile none swap sw 0 0" >> /etc/fstab
  fi
  q timedatectl set-timezone Asia/Ho_Chi_Minh || true

  say "2/9 Tuong lua"
  for p in 22 80 443 8443 9443; do q ufw allow $p/tcp; done
  q ufw --force enable
  q systemctl enable --now fail2ban

  say "3/9 Node $NODE_V"
  if [ "$($NODE -v 2>/dev/null || true)" != "v$NODE_V" ]; then
    local dl f
    dl=$(mktemp -d /tmp/kavix-node.XXXXXX); f=node-v$NODE_V-linux-x64.tar.xz
    q curl -fsSL --retry 3 -o "$dl/$f" https://nodejs.org/dist/v$NODE_V/$f
    q curl -fsSL --retry 3 -o "$dl/SUMS" https://nodejs.org/dist/v$NODE_V/SHASUMS256.txt
    (cd "$dl" && grep " $f\$" SUMS | sha256sum -c - >> $LOG)
    mkdir -p /opt/kavix/node-$NODE_V
    tar -xJf "$dl/$f" -C /opt/kavix/node-$NODE_V --strip-components=1
    chown -R root:root /opt/kavix/node-$NODE_V
    ln -sfn /opt/kavix/node-$NODE_V /opt/kavix/node
  fi
  export PATH=/opt/kavix/node/bin:$PATH
  for u in kmc pc n8n; do
    id kavix-$u >/dev/null 2>&1 || q useradd --system --create-home --home-dir /var/lib/kavix-$u --shell /usr/sbin/nologin kavix-$u
    chmod 700 /var/lib/kavix-$u
  done

  say "4/9 Bi mat va ten may"
  mkdir -p $ETC; chmod 700 $ETC
  if [ ! -s $ETC/secrets ]; then
    (umask 077; for k in OWNER_PW APP_PW PC_PW PC_TOKEN N8N_TOKEN CRON_TOKEN AUTH_SECRET; do echo "$k=$(openssl rand -hex 32)"; done > $ETC/secrets)
  fi
  # shellcheck disable=SC1091
  . $ETC/secrets
  # Da noi Paperclip + n8n vao he thong that (kavix noi-that) thi cap nhat giu nguyen ket noi do
  PROD_URL=""; PROD_N8N_TOKEN=""; [ -s $ETC/prod.env ] && . $ETC/prod.env
  HOST=${KAVIX_HOST:-$(cat $ETC/host 2>/dev/null || true)}
  if [ -z "$HOST" ]; then
    IP=$(curl -4fsS -m 15 https://api.ipify.org || ip -4 route get 1.1.1.1 | sed -nE 's/.* src ([0-9.]+).*/\1/p')
    HOST=$(dig +short -x "$IP" | head -1 | sed 's/\.$//' || true)
    { [ -n "$HOST" ] && dig +short A "$HOST" | grep -qx "$IP"; } || HOST=${IP//./-}.sslip.io
  fi
  echo "$HOST" > $ETC/host
  echo "   $HOST"

  say "5/9 Ma nguon KMC (nhanh $BRANCH)"
  q systemctl stop kavix-tick.timer || true
  if [ -d $APP/.git ]; then
    chown -R kavix-kmc: $APP
    q runuser -u kavix-kmc -- git -C $APP fetch --depth 1 origin "$BRANCH"
    q runuser -u kavix-kmc -- git -C $APP reset --hard FETCH_HEAD
  else
    mkdir -p $APP; chown kavix-kmc: $APP
    q runuser -u kavix-kmc -- git clone --depth 1 -b "$BRANCH" "$REPO" $APP
  fi
  as() { # nguoi, thu muc, lenh...
    local u=$1 d=$2; shift 2
    (cd "$d" && runuser -u "$u" -- env -i HOME=/var/lib/"$u" PATH="$PATH" LANG=C.UTF-8 NEXT_TELEMETRY_DISABLED=1 "$@" >> $LOG 2>&1 </dev/null)
  }
  as kavix-kmc $APP npm ci --no-audit --no-fund
  say "   Dung giao dien (3-5 phut)"
  as kavix-kmc $APP npm run build
  local src=$APP/deploy/v3/server
  for d in paperclip n8n; do
    local u=kavix-n8n; [ $d = paperclip ] && u=kavix-pc
    local to=/opt/kavix/$d
    if [ ! -f $to/.ok ] || ! cmp -s $src/$d/package-lock.json $to/package-lock.json; then
      say "   Cai $d (3-6 phut)"
      mkdir -p $to; q rm -f $to/.ok
      cp $src/$d/package.json $src/$d/package-lock.json $to/
      chown -R $u: $to
      # Paperclip: "npm ci" bao lech danh sach goi (loi npm voi goi tuy chon theo he dieu hanh) -> "npm install --no-save" van cai dung phien ban trong package-lock.json
      if [ $d = paperclip ]; then as $u $to npm install --omit=dev --no-save --no-audit --no-fund; else as $u $to npm ci --omit=dev --no-audit --no-fund; fi
      chown -R root:root $to; touch $to/.ok
    fi
  done
  chown -R root:root $APP
  chown -R kavix-kmc: $APP/.next

  say "6/9 Co so du lieu"
  q systemctl enable --now postgresql
  P() { runuser -u postgres -- psql -qAtX -v ON_ERROR_STOP=1 "$@"; }
  role() {
    [ "$(P -c "select 1 from pg_roles where rolname = '$1'")" = 1 ] || P -c "create role $1"
    printf "alter role %s %s password '%s';\n" "$1" "$2" "$3" | P
  }
  role kmc_owner "login createrole bypassrls" "$OWNER_PW"
  role kmc_app "login noinherit nobypassrls" "$APP_PW"
  role paperclip "login" "$PC_PW"
  for x in kmc:kmc_owner paperclip:paperclip; do
    [ "$(P -c "select 1 from pg_database where datname = '${x%%:*}'")" = 1 ] || P -c "create database ${x%%:*} owner ${x##*:}"
    P -c "revoke connect on database ${x%%:*} from public"
  done
  P -c "grant connect on database kmc to kmc_app"
  for f in ai.env fb.env pc.lock.env; do [ -f $ETC/$f ] || (umask 077; : > $ETC/$f); done
  keys() { python3 -c 'import json,os
p="/etc/kavix/link.json"
print(json.dumps({k:v["key"] for k,v in json.load(open(p))["agents"].items()} if os.path.exists(p) else {},separators=(",",":")))'; }
  write_env() {
    (
      umask 077
      cat > $ETC/owner.env <<X
APP_ENV=staging
DATABASE_URL=postgres://kmc_owner:$OWNER_PW@127.0.0.1:5432/kmc
X
      cat > $ETC/kmc.env <<X
NODE_ENV=production
APP_ENV=staging
DATABASE_URL=postgres://kmc_app:$APP_PW@127.0.0.1:5432/kmc
DEFAULT_ORG_SLUG=kavix
AI_MODE=off
WORKER_MODE=serverless
WP_ALLOW_PRODUCTION=no
WP_DRAFTS_ON_PRODUCTION=no
APP_URL=https://$HOST
CRON_SECRET=$CRON_TOKEN
V3_PAPERCLIP_TOKEN=$PC_TOKEN
V3_AUTOMATION_TOKEN=$N8N_TOKEN
PAPERCLIP_API_URL=http://127.0.0.1:3100
PAPERCLIP_AGENT_KEYS='$(keys)'
X
      cat > $ETC/pc.base.env <<X
HOME=/var/lib/kavix-pc
PATH=/opt/kavix/node/bin:/usr/bin:/bin
PAPERCLIP_HOME=/var/lib/kavix-pc/data
DATABASE_URL=postgres://paperclip:$PC_PW@127.0.0.1:5432/paperclip
PAPERCLIP_HTTP_ADAPTER_PRIVATE_ENDPOINT_ALLOWLIST=http://127.0.0.1:3000
PAPERCLIP_TELEMETRY_DISABLED=1
DO_NOT_TRACK=1
X
      cat > $ETC/pc.env <<X
PAPERCLIP_DEPLOYMENT_MODE=authenticated
PAPERCLIP_DEPLOYMENT_EXPOSURE=public
PAPERCLIP_AUTH_BASE_URL_MODE=explicit
PAPERCLIP_PUBLIC_URL=https://$HOST:8443
BETTER_AUTH_SECRET=$AUTH_SECRET
X
      cat > $ETC/n8n.env <<X
HOME=/var/lib/kavix-n8n
PATH=/opt/kavix/node/bin:/usr/bin:/bin
N8N_USER_FOLDER=/var/lib/kavix-n8n
N8N_PORT=5678
N8N_LISTEN_ADDRESS=127.0.0.1
N8N_EDITOR_BASE_URL=https://$HOST:9443/
WEBHOOK_URL=https://$HOST:9443/
N8N_PROXY_HOPS=1
N8N_DIAGNOSTICS_ENABLED=false
N8N_VERSION_NOTIFICATIONS_ENABLED=false
N8N_TEMPLATES_ENABLED=false
N8N_PERSONALIZATION_ENABLED=false
N8N_BLOCK_ENV_ACCESS_IN_NODE=false
N8N_RUNNERS_ENABLED=true
GENERIC_TIMEZONE=Asia/Ho_Chi_Minh
EXECUTIONS_DATA_MAX_AGE=168
KMC_URL=${PROD_URL:-http://127.0.0.1:3000}
X
      printf 'header = "Authorization: Bearer %s"\nurl = "http://127.0.0.1:3000/api/cron/tick"\nmax-time = 310\nsilent\nfail\noutput = "/dev/null"\n' "$CRON_TOKEN" > $ETC/tick.curl
    )
  }
  write_env
  run() { # nguoi, thu muc, file bien, lenh... (bi mat di qua systemd, khong hien trong danh sach tien trinh)
    local u=$1 d=$2 e=$3; shift 3
    systemd-run -q --pipe --wait --collect -p User="$u" -p WorkingDirectory="$d" -p EnvironmentFile="$e" "$@" >> $LOG 2>&1 </dev/null
  }
  local tsx=$APP/node_modules/tsx/dist/cli.mjs
  run kavix-kmc $APP $ETC/owner.env $NODE $tsx scripts/migrate.ts
  run kavix-kmc $APP $ETC/owner.env $NODE $tsx scripts/seed.ts
  P -c "grant kmc_web, kmc_worker to kmc_app"

  say "7/9 Dich vu"
  unit() { # ten, nguoi, thu muc, cac file bien, lenh, noi duoc ghi, RAM toi da
    {
      printf '[Unit]\nDescription=KAVIX %s\nAfter=network-online.target postgresql.service\nWants=network-online.target\n\n[Service]\nUser=%s\nWorkingDirectory=%s\n' "$1" "$2" "$3"
      for e in $4; do echo "EnvironmentFile=$e"; done
      printf 'ExecStart=%s\nReadWritePaths=%s\nMemoryMax=%s\n' "$5" "$6" "$7"
      printf 'NoNewPrivileges=yes\nProtectSystem=strict\nProtectHome=yes\nPrivateTmp=yes\nPrivateDevices=yes\nProtectKernelTunables=yes\nProtectControlGroups=yes\nRestrictSUIDSGID=yes\nInaccessiblePaths=-/etc/kavix\nRestart=always\nRestartSec=5\n\n[Install]\nWantedBy=multi-user.target\n'
    } > "/etc/systemd/system/kavix-$1.service"
  }
  local pc=/opt/kavix/paperclip/node_modules/.bin/paperclipai n8=/opt/kavix/n8n/node_modules/.bin/n8n
  unit kmc kavix-kmc $APP "$ETC/kmc.env $ETC/ai.env $ETC/fb.env" "$NODE node_modules/next/dist/bin/next start -p 3000 -H 127.0.0.1" "$APP/.next /var/lib/kavix-kmc" 1500M
  unit paperclip kavix-pc /var/lib/kavix-pc "$ETC/pc.base.env $ETC/pc.env $ETC/pc.lock.env" "$NODE $pc run --no-repair" /var/lib/kavix-pc 2G
  unit n8n kavix-n8n /var/lib/kavix-n8n $ETC/n8n.env "$NODE $n8 start" /var/lib/kavix-n8n 2G
  job() { # ten, lenh, lich
    printf '[Unit]\nDescription=KAVIX %s\n\n[Service]\nType=oneshot\nExecStart=%s\n' "$1" "$2" > "/etc/systemd/system/kavix-$1.service"
    printf '[Unit]\nDescription=KAVIX %s\n\n[Timer]\n%s\n\n[Install]\nWantedBy=timers.target\n' "$1" "$3" > "/etc/systemd/system/kavix-$1.timer"
  }
  job tick "/usr/bin/curl -K $ETC/tick.curl" $'OnActiveSec=60\nOnUnitInactiveSec=60'
  job guard "/usr/local/sbin/kavix guard" $'OnActiveSec=120\nOnUnitInactiveSec=300'
  job backup "/usr/local/sbin/kavix saoluu" $'OnCalendar=*-*-* 02:30:00\nPersistent=true'
  install -m 755 $src/kavix /usr/local/sbin/kavix
  systemctl daemon-reload
  wait_http() { for i in $(seq 90); do curl -fsS -m 3 -o /dev/null "$1" 2>/dev/null && return 0; sleep 2; done; echo "Khong len: $1"; return 1; }

  say "8/9 Cong ty KAVIX trong Paperclip, 8 workflow n8n"
  if [ ! -s $ETC/link.json ]; then
    # Lan dau: mo Paperclip che do noi bo (chi 127.0.0.1) de dung 7 nhan su, roi moi chuyen sang che do co dang nhap.
    q systemctl stop kavix-paperclip || true
    q systemctl stop kavix-pc-init || true
    q systemctl reset-failed kavix-pc-init || true
    q systemd-run --unit=kavix-pc-init -p User=kavix-pc -p WorkingDirectory=/var/lib/kavix-pc -p EnvironmentFile=$ETC/pc.base.env $NODE $pc onboard -y --no-install-service
    wait_http http://127.0.0.1:3100/api/health
    # Paperclip chi cho chinh nguoi dung chay no (kavix-pc) quyen quan tri noi bo, nen chay bang nguoi dung do, khong chay bang root
    (umask 077; printf 'PAPERCLIP_URL=http://127.0.0.1:3100\nKMC_URL=http://127.0.0.1:3000\nV3_PAPERCLIP_TOKEN=%s\n' "$PC_TOKEN" > $ETC/prov.env)
    run kavix-pc /var/lib/kavix-pc $ETC/prov.env $NODE $APP/integrations/paperclip/provision.mjs /var/lib/kavix-pc/link.json
    q systemctl stop kavix-pc-init
    install -o root -g root -m 600 /var/lib/kavix-pc/link.json $ETC/link.json
    rm -f /var/lib/kavix-pc/link.json $ETC/prov.env
    write_env
  fi
  q systemctl enable kavix-kmc kavix-paperclip kavix-n8n
  q systemctl restart kavix-kmc kavix-paperclip
  wait_http http://127.0.0.1:3000/api/health
  wait_http http://127.0.0.1:3100/api/health
  # Ban sao khong chua khoa, chi de noi ma nhan su vao KMC
  python3 -c 'import json
d=json.load(open("/etc/kavix/link.json"))
json.dump({"company_id":d["company_id"],"agents":{k:{"id":v["id"],"key":""} for k,v in d["agents"].items()}},open("/var/lib/kavix-kmc/link.json","w"))'
  chown kavix-kmc: /var/lib/kavix-kmc/link.json
  run kavix-kmc $APP $ETC/kmc.env $NODE $tsx scripts/v3-link.ts /var/lib/kavix-kmc/link.json
  run kavix-kmc $APP $ETC/kmc.env $NODE $tsx scripts/v3.ts on
  run kavix-kmc $APP $ETC/kmc.env $NODE $tsx scripts/v3.ts paperclip

  q systemctl stop kavix-n8n || true
  local w=/var/lib/kavix-n8n
  mkdir -p $w/wf
  cp $APP/integrations/n8n/workflows/N0*.json $w/wf/
  (umask 077; N8N_TOKEN=${PROD_N8N_TOKEN:-$N8N_TOKEN} python3 -c 'import json,os
print(json.dumps([{"id":"kmcAutomation01","name":"KMC automation","type":"httpHeaderAuth","data":{"name":"Authorization","value":"Bearer "+os.environ["N8N_TOKEN"]}}]))' > $w/cred.json)
  chown -R kavix-n8n: $w/wf $w/cred.json
  run kavix-n8n $w $ETC/n8n.env $NODE $n8 import:credentials --input=$w/cred.json
  rm -f $w/cred.json
  run kavix-n8n $w $ETC/n8n.env $NODE $n8 import:workflow --separate --input=$w/wf
  for i in 0 1 2 3 4 5 6 7; do run kavix-n8n $w $ETC/n8n.env $NODE $n8 publish:workflow --id=kmcN0${i}workflow; done
  q systemctl start kavix-n8n
  wait_http http://127.0.0.1:5678/healthz

  say "9/9 HTTPS"
  q systemctl enable caddy
  /usr/local/sbin/kavix caddy
  q systemctl enable --now kavix-tick.timer kavix-guard.timer kavix-backup.timer
  /usr/local/sbin/kavix kiemtra || true
  echo; echo "XONG. Buoc cuoi, dat mat khau:   sudo kavix matkhau"
}
main "$@"
