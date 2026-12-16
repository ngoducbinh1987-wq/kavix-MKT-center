#!/usr/bin/env bash
# KMC AI Video Studio — mở HTTPS cho Video Worker để kéo thả tư liệu và xem video ngay trên KMC.
#   curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/dev/deploy/video/enable-https.sh | sudo bash
# Làm gì: thêm cổng HTTPS 10443 (Caddy sẵn có, cùng chứng chỉ với Paperclip :8443) → worker 127.0.0.1:8787.
#   Worker chỉ nhận tệp/trả tệp với liên kết KMC ký có hạn; không liệt kê thư mục. Không đổi cổng 443/8443/9443.
#   Gỡ: sudo rm /etc/caddy/kmc-video.caddy && sudo kavix caddy && sudo ufw delete allow 10443/tcp
set -Eeuo pipefail
PORT=10443
SNIP=/etc/caddy/kmc-video.caddy
die() { echo "!! $*"; exit 1; }
[ "$(id -u)" = 0 ] || die "Cần chạy bằng sudo"
command -v caddy >/dev/null || die "Chưa có Caddy"
HOST=$(cat /etc/kavix/host 2>/dev/null) || die "Không thấy /etc/kavix/host"
curl -fsS -m 5 http://127.0.0.1:8787/health >/dev/null || die "Video Worker chưa chạy (chạy install-video-worker.sh trước)"

echo "== 1/4 Cấu hình Caddy cổng $PORT"
cat > "$SNIP" <<X
$HOST:$PORT {
	header X-Robots-Tag "noindex, nofollow"
	reverse_proxy 127.0.0.1:8787 {
		flush_interval -1
		transport http {
			read_timeout 30m
			write_timeout 30m
		}
	}
}
X
chown root:caddy "$SNIP"; chmod 640 "$SNIP"

echo "== 2/4 Giữ cấu hình khi chạy lại 'kavix caddy'"
K=/usr/local/sbin/kavix
if [ -f "$K" ] && ! grep -q kmc-video.caddy "$K"; then
  cp -a "$K" "$K.bak-video"
  sed -i 's#^  } > "\$t"$#    if [ -f /etc/caddy/kmc-video.caddy ]; then printf "import /etc/caddy/kmc-video.caddy\\n"; fi\n  } > "$t"#' "$K"
  grep -q kmc-video.caddy "$K" && bash -n "$K" || { cp -a "$K.bak-video" "$K"; echo "!! Không sửa được $K: sau này nếu chạy 'kavix caddy' thì chạy lại script này"; }
fi
C=/etc/caddy/Caddyfile
T=$(mktemp)
cp "$C" "$T"
grep -q "import $SNIP" "$T" || printf 'import %s\n' "$SNIP" >> "$T"
caddy validate --adapter caddyfile --config "$T" >/tmp/kmc-video-caddy.log 2>&1 || { tail -3 /tmp/kmc-video-caddy.log; rm -f "$T"; die "Cấu hình Caddy lỗi, giữ bản cũ"; }
cp -a "$C" "$C.bak-video-$(date +%s)"
install -o root -g caddy -m 640 "$T" "$C"; rm -f "$T"
systemctl reload caddy

echo "== 3/4 Mở cổng $PORT"
command -v ufw >/dev/null && ufw allow $PORT/tcp >/dev/null || true

echo "== 4/4 Kiểm tra"
for _ in $(seq 20); do curl -fsS -m 5 "https://$HOST:$PORT/health" >/dev/null 2>&1 && break; sleep 3; done
curl -fsS -m 5 "https://$HOST:$PORT/health" >/dev/null && echo "HTTPS worker: OK" || die "Chưa gọi được https://$HOST:$PORT/health"
echo
echo "Địa chỉ worker (gửi cho Claude để bật trên KMC): https://$HOST:$PORT"
