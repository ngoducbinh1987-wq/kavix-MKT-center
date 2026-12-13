#!/usr/bin/env bash
# KMC V4.0 — cài A01 (Claude Code + gói Claude Max) cạnh Paperclip trên VPS. Chạy lại nhiều lần an toàn.
#   curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/claude/project-thread-5fhpqs/deploy/v4/install-a01.sh | sudo bash
# Làm gì: cài Claude Code cho người dùng chạy Paperclip, dựng thư mục làm việc A01 (CLAUDE.md, quyền, 12 skill, MCP "kmc"),
#   tạo mã V4_A01_TOKEN (in MỘT lần để anh dán vào Vercel). KHÔNG đăng nhập Claude thay anh, KHÔNG sửa Paperclip, KHÔNG dừng dịch vụ đang chạy.
set -Eeuo pipefail
BRANCH=${KAVIX_V4_BRANCH:-claude/project-thread-5fhpqs}
REPO=ngoducbinh1987-wq/kavix-MKT-center
MIN_CLAUDE=2.1.280

die() { echo "!! $*"; exit 1; }
say() { echo; echo "== $*"; }
[ "$(id -u)" = 0 ] || die "Cần chạy bằng sudo"

say "1/6 Tìm người dùng chạy Paperclip"
PC_USER=${PC_USER:-$(systemctl show -p User --value kavix-paperclip 2>/dev/null || true)}
if [ -z "$PC_USER" ]; then
  if command -v docker >/dev/null && docker ps --format '{{.Names}}' | grep -qi paperclip; then
    die "Paperclip đang chạy trong Docker. Claude Code phải nằm cùng máy với Paperclip: xem docs/v4/HUONG_DAN_VPS.md mục 'Docker'."
  fi
  die "Không thấy dịch vụ kavix-paperclip. Đặt PC_USER=<tên người dùng chạy Paperclip> rồi chạy lại."
fi
PC_HOME=$(getent passwd "$PC_USER" | cut -d: -f6)
[ -d "$PC_HOME" ] || die "Không thấy thư mục nhà của $PC_USER"
echo "Paperclip chạy bằng: $PC_USER ($PC_HOME)"
as() { sudo -u "$PC_USER" -H "$@"; }

say "2/6 Cài Claude Code (bản chính thức của Anthropic)"
if ! as bash -lc 'command -v claude' >/dev/null 2>&1; then
  as bash -lc 'curl -fsSL https://claude.ai/install.sh | bash' || die "Cài Claude Code thất bại"
fi
CLAUDE_BIN=$(as bash -lc 'command -v claude || echo "$HOME/.local/bin/claude"')
[ -x "$CLAUDE_BIN" ] || die "Không thấy lệnh claude sau khi cài"
ln -sf "$CLAUDE_BIN" /usr/local/bin/claude
ln -sf "$CLAUDE_BIN" /usr/bin/claude  # dịch vụ Paperclip chỉ tìm trong /opt/kavix/node/bin:/usr/bin:/bin
VER=$(as "$CLAUDE_BIN" --version | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' | head -1)
echo "Claude Code $VER"
[ "$(printf '%s\n%s\n' "$MIN_CLAUDE" "$VER" | sort -V | head -1)" = "$MIN_CLAUDE" ] || die "Cần Claude Code >= $MIN_CLAUDE để dùng Opus 5.5. Chạy: sudo -u $PC_USER -H claude update"

say "3/6 Tải cấu hình A01 từ branch $BRANCH"
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
curl -fsSL "https://codeload.github.com/$REPO/tar.gz/refs/heads/$BRANCH" | tar -xz -C "$TMP" --strip-components=1 || die "Không tải được mã nguồn"
WS="$PC_HOME/a01-v4"
install -d -o "$PC_USER" -g "$PC_USER" -m 750 "$WS" "$PC_HOME/kmc-v4"
cp -r "$TMP/deploy/v4/a01/." "$WS/"
install -o "$PC_USER" -g "$PC_USER" -m 750 "$TMP/deploy/v4/kmc-mcp.mjs" "$PC_HOME/kmc-v4/kmc-mcp.mjs"
NODE_BIN=$(command -v node || echo /opt/kavix/node/bin/node)
[ -x "$NODE_BIN" ] || NODE_BIN=/opt/kavix/node/bin/node
[ -x "$NODE_BIN" ] || die "Không thấy Node.js"
cat > "$WS/.mcp.json" <<JSON
{ "mcpServers": { "kmc": { "command": "$NODE_BIN", "args": ["$PC_HOME/kmc-v4/kmc-mcp.mjs"], "env": { "KMC_ENV_FILE": "$PC_HOME/.kmc-a01.env" } } } }
JSON
chown -R "$PC_USER:$PC_USER" "$WS"

say "4/6 Mã kết nối A01 → KMC"
ENVF="$PC_HOME/.kmc-a01.env"
if [ ! -s "$ENVF" ]; then
  TOKEN=$(openssl rand -hex 32)
  printf 'KMC_URL=%s\nV4_A01_TOKEN=%s\n' "${KMC_URL:-https://kavix-mkt-center.vercel.app}" "$TOKEN" > "$ENVF"
  NEW=1
fi
chown "$PC_USER:$PC_USER" "$ENVF"; chmod 600 "$ENVF"

say "5/6 Kiểm tra kết nối KMC"
if as "$NODE_BIN" "$PC_HOME/kmc-v4/kmc-mcp.mjs" --selftest; then OK=1; else OK=0; fi

say "6/6 Việc anh cần làm tiếp"
if [ "${NEW:-0}" = 1 ]; then
  echo "  (a) Mã V4_A01_TOKEN (chỉ hiện một lần; KHÔNG gửi qua chat):"
  echo "      $(grep V4_A01_TOKEN "$ENVF" | cut -d= -f2)"
  echo "      → Vercel → kavix-mkt-center → Settings → Environment Variables → thêm V4_A01_TOKEN = mã trên → Redeploy."
else
  echo "  (a) Mã V4_A01_TOKEN đã có từ lần trước (xem bằng: sudo cat $ENVF)."
fi
[ "$OK" = 1 ] || echo "  Kiểm tra kết nối CHƯA đạt: cần bản KMC V4 đã triển khai + mã ở bước (a). Sau đó chạy lại script này."
echo "  (b) Đăng nhập gói Claude Max (anh tự làm, không gửi mã qua chat):"
echo "      sudo -u $PC_USER -H claude setup-token"
echo "      → mở link, đăng nhập tài khoản Max, copy mã in ra."
echo "  (c) Paperclip → Agents → New agent: tên 'A01 CMO (V4)', adapter 'Claude Code (claude_local)',"
echo "      Working directory: $WS, Model: claude-sonnet-5-5 (đổi claude-opus-5-5 cho việc chiến lược),"
echo "      Env: CLAUDE_CODE_OAUTH_TOKEN = mã ở bước (b) (chọn dạng secret) → bấm Test Environment → Save."
echo "  (d) Giữ nguyên 7 vị trí cũ cho tới khi PoC đạt. Báo lại trong thread để em chạy PoC."
