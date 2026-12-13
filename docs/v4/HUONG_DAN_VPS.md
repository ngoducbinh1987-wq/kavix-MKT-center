# Hướng dẫn cài A01 (Claude Max) và bật A02 — dành cho anh Bình

Mục tiêu: A01 chạy bằng gói Claude Max trên VPS (máy anh tắt vẫn chạy), A02 kiểm soát bằng OpenAI API. Không gửi mã/mật khẩu qua chat.
Thứ tự: Bước 1–2 em làm sau khi anh duyệt; Bước 3–5 anh làm trên VPS/Paperclip (khoảng 15 phút); Bước 6 em chạy PoC.

## Bước 1 — Đưa phần V4 lên KMC (em làm, cần anh duyệt)
- Áp migration `db/migrations/0041_v4_governance.sql` lên Supabase (chỉ thêm bảng, có rollback `db/rollback/0041_down.sql`).
- Nạp 12 SOP (bản nháp chờ anh duyệt), 12 Skill, cấu hình A02 (mã nội bộ A12): `seedV4`.
- Triển khai bản KMC V4 lên Vercel (production hoặc bản preview dùng chung DB). Phần V3 đang chạy giữ nguyên; A01 V3.2 vẫn chạy song song cho tới khi PoC đạt.

## Bước 2 — Ngân sách A02 (em làm theo quyết định D-003 của anh)
Trần 2.500 đ/ngày cho A02 (tối đa khoảng 77.500 đ/tháng, khớp ước tính 18.550–74.200 đ/tháng). Thiếu trần này A02 không gọi được AI (khóa an toàn).
```sql
insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by)
select id, 'ai:agent:A12:day', 2500, kmc.budget_period('ai:agent:A12:day'), 'ceo:Ngô Đức Bình (thẻ quyết định 11/12/2026 22:09: A02 dùng OpenAI API, ~18.550–74.200 đ/tháng)'
from kmc.organizations where slug = 'kavix' on conflict do nothing;
```

## Bước 3 — Cài A01 trên VPS (anh chạy, 1 lệnh)
Đăng nhập VPS đang chạy Paperclip, chạy:
```bash
curl -fsSL https://raw.githubusercontent.com/ngoducbinh1987-wq/kavix-MKT-center/claude/project-thread-5fhpqs/deploy/v4/install-a01.sh | sudo bash
```
Script: cài Claude Code chính thức cho người dùng chạy Paperclip, dựng thư mục `a01-v4` (CLAUDE.md, quyền chặn Bash/sửa file, 12 skill, công cụ `kmc`),
tạo mã `V4_A01_TOKEN` và in ra **một lần**. Script không đụng Paperclip, n8n, quảng cáo.
- Dán mã đó vào Vercel → kavix-mkt-center → Settings → Environment Variables → `V4_A01_TOKEN` → Redeploy.
- Chạy lại script lần nữa: dòng "OK: … công cụ" nghĩa là A01 đã nối được KMC.
- Paperclip chạy bằng Docker (không phải dịch vụ `kavix-paperclip`): script sẽ dừng và báo. Khi đó báo em, em làm bản Docker.

## Bước 4 — Đăng nhập gói Claude Max (chỉ anh làm được)
```bash
sudo -u kavix-pc -H claude setup-token
```
(thay `kavix-pc` bằng tên người dùng script in ở bước 1/6 nếu khác). Mở link, đăng nhập tài khoản Max, copy mã in ra. Mã có hạn 1 năm.

## Bước 5 — Tạo A01 trong Paperclip
Paperclip → Agents → New agent:
- Tên: `A01 CMO (V4)` · Adapter: **Claude Code (claude_local)**
- Working directory: đường dẫn script in ra (ví dụ `/var/lib/kavix-pc/a01-v4`)
- Model: `claude-sonnet-5-5` (việc thường). Việc chiến lược có thể đổi `claude-opus-5-5` (tốn hạn mức Max nhanh hơn).
- Env: `CLAUDE_CODE_OAUTH_TOKEN` = mã ở bước 4, chọn dạng **secret**.
- Bấm **Test Environment** → Save. **Chưa** tạm dừng 7 vị trí cũ.

## Bước 6 — PoC (em làm, báo bằng chứng)
Paperclip giao 1 việc an toàn cho A01 → A01 đọc số quảng cáo/CRM thật → dùng skill → tạo nhiệm vụ V4 → n8n chạy việc thử không ghi ra ngoài →
A02 kiểm → KMC ghi thời gian, trạng thái, bằng chứng, chi phí (`llm_calls` dòng `subscription` + dòng OpenAI của A02). Kết quả ghi vào `docs/v4/evidence/`.

## Rủi ro cần biết
- Gói Max theo Điều khoản tiêu dùng; dùng tự động 24/7 cho doanh nghiệp có thể bị Anthropic hạn chế. Hạn mức Max dùng chung với việc anh dùng Claude hằng ngày.
- Hết hạn mức Max: việc không gấp sẽ chờ (D-004 chờ anh chốt có cho dùng API trả phí cho việc gấp hay không).
- Gỡ: Paperclip → tạm dừng agent A01 (V4); `sudo rm -rf <thư mục a01-v4> ~kavix-pc/.kmc-a01.env`; xóa `V4_A01_TOKEN` trên Vercel.
