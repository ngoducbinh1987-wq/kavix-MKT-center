#!/usr/bin/env bash
# KMC V4.0 — cài workflow n8n N08 "Sự kiện SOP sang Paperclip" trên VPS. Chạy lại an toàn (ghi đè N08 và credential của nó).
#   curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/claude/project-thread-5fhpqs/deploy/v4/install-n08.sh -o /tmp/n08.sh && sudo bash /tmp/n08.sh
# Trước khi chạy: trong Paperclip mở routine "Sự kiện … [kmc:V4-R-SU-KIEN]" → thêm trigger Webhook (Bearer) → chép URL và mã bí mật.
# Lệnh hỏi URL và mã (mã gõ ẩn, KHÔNG in ra, KHÔNG ghi file lâu dài), nạp credential "Paperclip sự kiện", nạp và bật N08, khởi động lại n8n.
set -Eeuo pipefail
BRANCH=${KAVIX_V4_BRANCH:-claude/project-thread-5fhpqs}
REPO=ngoducbinh1987-wq/kavix-MKT-center
ETC=/etc/kavix NODE=/opt/kavix/node/bin/node N8BIN=/opt/kavix/n8n/node_modules/.bin/n8n W=/var/lib/kavix-n8n
die() { echo "!! $*"; exit 1; }
[ "$(id -u)" = 0 ] || die "Cần chạy bằng sudo"
[ -x "$N8BIN" ] && [ -f "$ETC/n8n.env" ] || die "Không thấy n8n của KAVIX trên máy này"
runas() { systemd-run -q --pipe --wait --collect -p User=kavix-n8n -p WorkingDirectory=$W -p EnvironmentFile=$ETC/n8n.env "$@" </dev/null; }

read -r -p "URL webhook Paperclip (https://…/api/routine-triggers/public/…/fire): " URL </dev/tty
[[ "$URL" =~ ^https://[A-Za-z0-9.:-]+/api/routine-triggers/public/[A-Za-z0-9]+/fire$ ]] || die "URL không đúng dạng"
read -r -s -p "Mã bí mật webhook (gõ ẩn): " SECRET </dev/tty; echo
[ ${#SECRET} -ge 16 ] || die "Mã quá ngắn"

TMP=$(mktemp -d -p $W); chown kavix-n8n: "$TMP"; chmod 700 "$TMP"
trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://raw.githubusercontent.com/$REPO/$BRANCH/integrations/n8n/workflows/N08.json" -o "$TMP/N08.json" || die "Không tải được N08"
URL="$URL" python3 -I - "$TMP/N08.json" <<'PY'
import json, os, sys
p = sys.argv[1]; s = open(p).read()
assert "__PAPERCLIP_EVENT_URL__" in s
open(p, "w").write(s.replace("__PAPERCLIP_EVENT_URL__", os.environ["URL"]))
PY
(umask 077; SECRET="$SECRET" python3 -I -c 'import json,os
print(json.dumps([{"id":"pcEvent01","name":"Paperclip sự kiện","type":"httpHeaderAuth","data":{"name":"Authorization","value":"Bearer "+os.environ["SECRET"]}}]))' > "$TMP/cred.json")
unset SECRET
chown kavix-n8n: "$TMP"/*

echo "== Nạp vào n8n (tạm dừng n8n vài giây)"
systemctl stop kavix-n8n
ok=1
runas "$NODE" "$N8BIN" import:credentials --input="$TMP/cred.json" >/dev/null 2>&1 || ok=0
rm -f "$TMP/cred.json"
[ $ok = 1 ] && { runas "$NODE" "$N8BIN" import:workflow --input="$TMP/N08.json" >/dev/null 2>&1 || ok=0; }
[ $ok = 1 ] && { runas "$NODE" "$N8BIN" publish:workflow --id=kmcN08workflow >/dev/null 2>&1 || ok=0; }
systemctl start kavix-n8n
for _ in $(seq 60); do curl -fsS -m 3 -o /dev/null http://127.0.0.1:5678/healthz 2>/dev/null && break; sleep 2; done
[ $ok = 1 ] || die "Nạp N08 thất bại (n8n đã chạy lại như cũ)"
echo "XONG: N08 đã bật, 15 phút/lần lấy sự kiện từ KMC và gửi sang Paperclip."
