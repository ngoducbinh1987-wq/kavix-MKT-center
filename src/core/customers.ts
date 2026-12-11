/* Data khách hàng dùng chung (migration 0035; điểm + hạng 0037) — MỘT bộ data cho KMC, CRM, quảng cáo và Google Sheet "Data kavix _Marketing".
   CEO 11/12/2026 12:52: "cả hệ thống chỉ dùng một bộ data".
   - kmc.customer_master: mỗi số di động một dòng (Mã KH). Lead CRM và doanh nghiệp KMC tìm được tự vào qua trigger.
   - kmc.customer_exclusions: khách đã mua Heizka (loại trừ khỏi quảng cáo tìm khách mới).
   Module này chỉ ĐỌC; ghi vào data chung đi qua trigger trong DB hoặc Google Sheet (Apps Script). */
import type { PoolClient } from "pg";

export interface SharedCustomer {
  ma_kh: string | null;
  phone: string;
  full_name: string | null;
  company: string | null;
  customer_group: string | null;
  potential: string | null;
  kavix_status: string | null;
  fb_use: string | null;
  note: string | null;
  heizka_status: string | null;
  heizka_sale: string | null;
  origin_sources: string | null;
  update_source: string | null;
  updated_by: string | null;
  updated_at: Date | string | null;
  /** Điểm chất lượng 0–100 và hạng (Vàng/Bạc/Đồng/Lạnh/Loại/Đã mua Kavix), DB tự tính (migration 0037). */
  quality_score: number | null;
  quality_tier: string | null;
  quality_reason: string | null;
  /** Số nằm trong danh sách khách đã mua Heizka. */
  bought_heizka: boolean;
}

/** Tra data chung theo số điện thoại (ưu tiên) hoặc mã số thuế. Không thấy → null. */
export async function findSharedCustomer(c: PoolClient, q: { phone?: string | null; taxCode?: string | null }): Promise<SharedCustomer | null> {
  const phone = q.phone?.trim() || null;
  const tax = q.taxCode?.replace(/\s/g, "") || null;
  if (!phone && !tax) return null;
  const r = await c.query(
    `with p as (select kmc.norm_phone($1::text) phone)
     select m.ma_kh, m.phone, m.full_name, m.company, m.customer_group, m.potential, m.kavix_status, m.fb_use, m.note,
            m.heizka_status, m.heizka_sale, m.origin_sources, m.update_source, m.updated_by, m.updated_at,
            m.quality_score, m.quality_tier, m.quality_reason,
            exists (select 1 from kmc.customer_exclusions e where e.phone = m.phone) bought_heizka
       from kmc.customer_master m, p
      where (p.phone is not null and m.phone = p.phone) or ($2::text is not null and m.tax_code = $2)
      order by (m.phone = p.phone) desc nulls last, m.updated_at desc
      limit 1`,
    [phone, tax],
  );
  if (r.rows[0]) return r.rows[0] as SharedCustomer;
  // Chỉ có trong danh sách đã mua Heizka (không nằm trong data tìm khách)
  const e = await c.query(
    `select e.phone, e.full_name, e.company, e.heizka_status, e.heizka_sale, e.origin_sources
       from kmc.customer_exclusions e
      where (kmc.norm_phone($1::text) is not null and e.phone = kmc.norm_phone($1::text)) or ($2::text is not null and e.tax_code = $2)
      limit 1`,
    [phone, tax],
  );
  if (!e.rows[0]) return null;
  const x = e.rows[0];
  return {
    ma_kh: null, phone: x.phone, full_name: x.full_name, company: x.company, customer_group: null, potential: null, kavix_status: null,
    fb_use: "Không", note: null, heizka_status: x.heizka_status, heizka_sale: x.heizka_sale, origin_sources: x.origin_sources,
    update_source: null, updated_by: null, updated_at: null, quality_score: 0, quality_tier: "Loại", quality_reason: "Đã mua Heizka",
    bought_heizka: true,
  };
}

/** Một dòng tóm tắt cho Sales / ghi chú việc tiếp theo. */
export function sharedCustomerSummary(s: SharedCustomer): string {
  if (s.bought_heizka) return `Khách đã mua Heizka${s.heizka_sale ? ` (sale ${s.heizka_sale})` : ""} — chăm sóc như khách cũ, không đưa vào quảng cáo tìm khách mới`;
  const parts = [
    `Đã có trong data chung ${s.ma_kh}`,
    s.quality_tier ? `hạng ${s.quality_tier}${s.quality_score != null ? ` (${s.quality_score} điểm)` : ""}` : null,
    s.potential && s.potential !== "Chưa đánh giá" ? `mức ${s.potential}` : null,
    s.heizka_status ? `lịch sử Heizka: ${s.heizka_status}${s.heizka_sale ? `, sale ${s.heizka_sale}` : ""}` : null,
  ].filter(Boolean);
  return parts.join(" · ");
}
