#!/usr/bin/env bash
# Giữ các cổng phụ của Caddy (Video Worker :10443, Zalo bridge :11443, …) khi Caddyfile bị sinh lại.
# Nguyên nhân gốc (18/12/2026): "kavix capnhat" cài lại /usr/local/sbin/kavix từ nhánh v3 rồi chạy "kavix caddy" → Caddyfile
# viết lại từ đầu, mất các dòng "import /etc/caddy/*.caddy" → cổng 10443/11443 biến mất, kéo thả tư liệu báo "Không kết nối được Video Worker".
# Cách sửa: không phụ thuộc phiên bản lệnh kavix. Một dịch vụ systemd theo dõi /etc/caddy/Caddyfile (path unit) + kiểm 2 phút/lần (timer):
# thiếu import của tệp /etc/caddy/*.caddy nào → thêm lại, kiểm cấu hình (caddy validate), hợp lệ mới nạp. Không sửa nội dung cổng 443/8443/9443.
#   Cài:  curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/dev/deploy/caddy/keep-ports.sh | sudo bash -s install
#   Chạy tay: sudo kavix-caddy-keep        Gỡ: sudo kavix-caddy-keep uninstall
#   Nhật ký: journalctl -u kavix-caddy-keep
set -Eeuo pipefail
BIN=/usr/local/sbin/kavix-caddy-keep
C=/etc/caddy/Caddyfile
LOG() { echo "kavix-caddy-keep: $*"; }

fix() {
  [ -f "$C" ] || { LOG "không thấy $C"; return 0; }
  local snips=() s missing=() t
  for s in /etc/caddy/*.caddy; do if [ -f "$s" ]; then snips+=("$s"); fi; done
  [ ${#snips[@]} -gt 0 ] || return 0
  for s in "${snips[@]}"; do grep -qxF "import $s" "$C" || missing+=("$s"); done
  [ ${#missing[@]} -gt 0 ] || return 0
  t=$(mktemp)
  cp "$C" "$t"
  local added=()
  for s in "${missing[@]}"; do
    printf 'import %s\n' "$s" >> "$t"
    if caddy validate --adapter caddyfile --config "$t" >/tmp/kavix-caddy-keep.log 2>&1; then added+=("$s")
    else LOG "bỏ qua $s (cấu hình lỗi: $(tail -1 /tmp/kavix-caddy-keep.log))"; sed -i "\#^import ${s}\$#d" "$t"; fi
  done
  if [ ${#added[@]} -gt 0 ]; then
    cp -a "$C" "$C.bak-keep-$(date +%s)"
    ls -1t /etc/caddy/Caddyfile.bak-keep-* 2>/dev/null | tail -n +6 | xargs -r rm -f
    install -o root -g caddy -m 640 "$t" "$C"
    systemctl reload caddy 2>/dev/null || systemctl restart caddy
    LOG "đã thêm lại: ${added[*]}"
  fi
  rm -f "$t"
}

install_units() {
  [ "$(id -u)" = 0 ] || { echo "Cần sudo"; exit 1; }
  command -v caddy >/dev/null || { echo "Chưa có Caddy"; exit 1; }
  if [ -f "${BASH_SOURCE[0]:-}" ] && [ "${BASH_SOURCE[0]}" != "$BIN" ]; then install -m 755 "${BASH_SOURCE[0]}" "$BIN"
  else curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/dev/deploy/caddy/keep-ports.sh -o "$BIN.new" && bash -n "$BIN.new" && install -m 755 "$BIN.new" "$BIN"; rm -f "$BIN.new"; fi
  cat > /etc/systemd/system/kavix-caddy-keep.service <<X
[Unit]
Description=Giữ các cổng phụ Caddy (import /etc/caddy/*.caddy)
After=caddy.service
[Service]
Type=oneshot
ExecStart=$BIN
X
  cat > /etc/systemd/system/kavix-caddy-keep.path <<X
[Unit]
Description=Theo dõi Caddyfile bị sinh lại
[Path]
PathChanged=$C
Unit=kavix-caddy-keep.service
[Install]
WantedBy=multi-user.target
X
  cat > /etc/systemd/system/kavix-caddy-keep.timer <<X
[Unit]
Description=Kiểm cổng phụ Caddy 2 phút/lần
[Timer]
OnBootSec=60
OnUnitActiveSec=120
Unit=kavix-caddy-keep.service
[Install]
WantedBy=timers.target
X
  systemctl daemon-reload
  systemctl enable --now kavix-caddy-keep.path kavix-caddy-keep.timer >/dev/null
  "$BIN"
  echo "Đã cài bộ giữ cổng Caddy. Các tệp được giữ: $(ls /etc/caddy/*.caddy 2>/dev/null | tr '\n' ' ')"
}

case "${1:-}" in
  install) install_units ;;
  uninstall) systemctl disable --now kavix-caddy-keep.path kavix-caddy-keep.timer 2>/dev/null || true
             rm -f /etc/systemd/system/kavix-caddy-keep.{service,path,timer} "$BIN"; systemctl daemon-reload; echo "Đã gỡ" ;;
  *) fix ;;
esac
