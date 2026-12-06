-- 0009: kho file riêng tư cho tài liệu/ảnh KAVIX (bản đã chọn lọc, ảnh nén WebP). Xem docs/TAI_LIEU.md.
-- Bản gốc vẫn nằm trên NAS (D:\Cty IHN\kavix). App đọc file bằng service role + signed URL; không mở quyền public.
-- Không có policy cho anon/authenticated => chỉ service role đọc/ghi được.
-- Postgres thường (test) không có schema storage => bỏ qua phần bucket.

do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'kavix-tai-lieu', 'kavix-tai-lieu', false, 52428800,
      array[
        'application/pdf',
        'image/webp', 'image/png', 'image/jpeg',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/plain', 'text/csv'
      ]
    )
    on conflict (id) do update set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
  end if;
end $$;

-- Mỗi đường dẫn file chỉ có 1 dòng trong danh mục.
create unique index if not exists brand_assets_org_path_uidx on kmc.brand_assets (org_id, storage_path);
create unique index if not exists knowledge_docs_org_source_ver_uidx on kmc.knowledge_docs (org_id, source_ref, version);
