#!/usr/bin/env bash
# KMC AI Video Studio — cài Video Worker trên VPS (Docker cô lập). Chạy lại nhiều lần an toàn.
#   curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/claude/project-thread-pvvdhe/deploy/video/install-video-worker.sh | sudo bash
# Làm gì: cài Docker (gói Ubuntu) nếu chưa có, tải mã nguồn branch, build ảnh kmc-video-worker, tạo mã VIDEO_WORKER_TOKEN
#   (in MỘT lần để dán vào Vercel), chạy container giới hạn tài nguyên. KHÔNG đụng Paperclip, n8n, Caddy, PostgreSQL.
set -Eeuo pipefail
BRANCH=${KMC_VIDEO_BRANCH:-claude/project-thread-pvvdhe}
REPO=ngoducbinh1987-wq/kavix-MKT-center
ETC=/etc/kmc-video
DATA=/var/lib/kmc-video
die() { echo "!! $*"; exit 1; }
say() { echo; echo "== $*"; }
[ "$(id -u)" = 0 ] || die "Cần chạy bằng sudo"

say "1/5 Kiểm tra máy"
free -g | awk '/Mem:/ { if ($7 < 3) { print "!! RAM trống " $7 " GB < 3 GB — worker sẽ bị giới hạn 2 GB"; } else print "RAM trống " $7 " GB" }'
df -BG / | awk 'NR==2 { gsub("G","",$4); if ($4 < 20) { print "!! Đĩa trống " $4 " GB < 20 GB"; exit 1 } else print "Đĩa trống " $4 " GB" }'

say "2/5 Docker"
if ! command -v docker >/dev/null; then apt-get update -qq && apt-get install -y -qq docker.io >/dev/null; systemctl enable --now docker; fi
docker --version

say "3/5 Tải mã nguồn branch $BRANCH và build ảnh (5–10 phút lần đầu)"
WORK=$(mktemp -d)
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$WORK" --strip-components=1
docker build -q -f "$WORK/deploy/video/Dockerfile" -t kmc-video-worker:latest "$WORK" >/dev/null
rm -rf "$WORK"

say "4/5 Cấu hình (giữ nguyên nếu đã có)"
mkdir -p "$ETC" "$DATA/inbox" && chown -R 10101:10101 "$DATA"
if [ ! -f "$ETC/worker.env" ]; then
  TOKEN=$(openssl rand -hex 32)
  umask 077
  cat > "$ETC/worker.env" <<X
KMC_URL=https://kavix-mkt-center.vercel.app
VIDEO_WORKER_TOKEN=$TOKEN
WORKER_ID=ovh-1
# Giọng đọc tiếng Việt ưu tiên: Google Cloud TTS Chirp 3: HD (free 1 triệu ký tự/tháng, vượt là tính tiền → trần 500.000)
GOOGLE_TTS_API_KEY=
GOOGLE_TTS_VOICE=vi-VN-Chirp3-HD-Aoede
GOOGLE_TTS_MONTHLY_CHAR_CAP=500000
# Dự phòng: Azure AI Speech gói Free F0 (để trống = video không lời). Xem docs/video/README.md.
AZURE_TTS_KEY=
AZURE_TTS_REGION=
AZURE_TTS_VOICE=vi-VN-HoaiMyNeural
AZURE_TTS_MONTHLY_CHAR_CAP=400000
# FPT.AI (đường cũ; FPT ngừng nhận đăng ký TTS mới từ 06/07/2026)
FPT_TTS_API_KEY=
FPT_TTS_VND_PER_1000_CHARS=0
X
  echo; echo "************ DÁN VÀO VERCEL (Environment Variables → Production): ************"
  echo "VIDEO_WORKER_TOKEN=$TOKEN"
  echo "*******************************************************************************"
fi
# Bổ sung dòng cấu hình giọng đọc Azure cho máy đã cài trước (không đụng giá trị sẵn có)
for kv in GOOGLE_TTS_API_KEY= GOOGLE_TTS_VOICE=vi-VN-Chirp3-HD-Aoede GOOGLE_TTS_MONTHLY_CHAR_CAP=500000 AZURE_TTS_KEY= AZURE_TTS_REGION= AZURE_TTS_VOICE=vi-VN-HoaiMyNeural AZURE_TTS_MONTHLY_CHAR_CAP=400000; do
  grep -q "^${kv%%=*}=" "$ETC/worker.env" || echo "$kv" >> "$ETC/worker.env"
done

say "5/5 Chạy worker (giới hạn 3 GB RAM, 3 CPU, không đặc quyền, hệ thống tệp chỉ đọc)"
docker rm -f kmc-video-worker >/dev/null 2>&1 || true
# Bộ nhớ đệm HyperFrames (trình duyệt + khóa) phải ghi được trong container chỉ-đọc: volume riêng, khởi tạo lại từ ảnh mỗi lần cài
docker volume rm kmc-video-cache >/dev/null 2>&1 || true
MEM=3g; [ "$(free -g | awk '/Mem:/{print $7}')" -lt 3 ] && MEM=2g
docker run -d --name kmc-video-worker --restart unless-stopped --env-file "$ETC/worker.env" \
  -v "$DATA:/data" -v kmc-video-cache:/home/kmcvideo/.cache -p 127.0.0.1:8787:8787 \
  --memory "$MEM" --memory-swap "$MEM" --cpus 3 --pids-limit 512 --shm-size 1g \
  --read-only --tmpfs /tmp:size=2g --security-opt no-new-privileges --cap-drop ALL \
  kmc-video-worker:latest >/dev/null
sleep 5
curl -fsS http://127.0.0.1:8787/health >/dev/null && echo "Worker chạy: OK" || { docker logs --tail 30 kmc-video-worker; die "Worker không khởi động"; }
echo
echo "Nhập tư liệu: chép tệp vào $DATA/inbox rồi chạy:"
echo "  sudo docker exec kmc-video-worker npx tsx src/video/worker/import.ts --owned --tags nha-may,day-chuyen"
echo "Xem nhật ký: sudo docker logs -f kmc-video-worker"
