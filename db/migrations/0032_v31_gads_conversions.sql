-- 0032 (KMC V3.1, 10/12/2026) — Gửi chuyển đổi "Gửi form" về Google Ads theo mã nhấp (gclid/gbraid/wbraid) từ lead CRM.
-- CEO duyệt 10/12 22:47. Chỉ THÊM một cột; lead thử (is_test) không bao giờ được gửi. Rollback: db/rollback/0032_down.sql.
alter table kmc.leads add column gads_conversion jsonb not null default '{}';
comment on column kmc.leads.gads_conversion is 'Trạng thái gửi chuyển đổi về Google Ads: {status: uploaded|failed|skipped, at, attempts, error}';
