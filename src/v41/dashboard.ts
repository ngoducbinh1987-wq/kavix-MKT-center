/* KMC 4.1 — số liệu Sales cho dashboard (đặc tả §XIV). Một truy vấn SQL, 0 đ AI. Không có dữ liệu → null ("chưa xác định"), không thay bằng 0 giả. */
import type { PoolClient } from "pg";

export interface SalesBoard {
  khach_moi_7n: number; dang_tu_van: number; nhu_cau_xac_dinh: number; sap_lay_hang: number; can_cham_soc: number; can_sales: number; can_sales_nhan: number; xu_ly_gia_rieng: number;
  bao_gia_cho_duyet: number; bao_gia_da_gui_30n: number; tin_cho_duyet: number; hoi_thoai_30n: number; thang_30n: number; ty_le_chuyen_doi: number | null;
  doanh_so_30n: number | null; ly_do_mat: { ly_do: string; n: number }[]; chi_phi_ai_30n: number; chi_phi_moi_hoi_thoai: number | null;
  chi_phi_moi_lead_du_dk: number | null; chi_phi_moi_co_hoi: number | null; vi_pham_30n: number; ty_le_sua_cua_ceo: number | null;
}

export async function salesBoard(c: PoolClient): Promise<SalesBoard> {
  const r = (await c.query(`
    with cv as (select * from kmc.sales_conversations where created_at > now() - interval '30 days'),
         fu as (select ly_do from kmc.v41_sales_followups where ly_do is not null),
         cost as (select coalesce(sum((m.ai_meta->>'cost_vnd')::numeric), 0) v from kmc.sales_messages m where m.created_at > now() - interval '30 days' and m.author_kind = 'sales_ai'),
         ai_msgs as (select count(*) filter (where status in ('approved','queued','sent')) ok, count(*) filter (where original_body is not null) edited
                       from kmc.sales_messages where author_kind = 'sales_ai' and created_at > now() - interval '30 days')
    select
      (select count(*) from kmc.sales_conversations where created_at > now() - interval '7 days')::int khach_moi_7n,
      (select count(*) from kmc.sales_conversations where stage = 'consulting')::int dang_tu_van,
      (select count(*) from kmc.sales_conversations where stage in ('need_defined','quote_requested'))::int nhu_cau_xac_dinh,
      (select count(*) from fu where ly_do = 'sap_lay_hang')::int sap_lay_hang,
      (select count(*) from fu)::int can_cham_soc,
      -- can_sales = hội thoại Sales đang giữ (mode human, mọi người phụ trách); can_sales_nhan = chưa có ai nhận (cùng định nghĩa v41_sales_followups 'can_sales_nhan').
      (select count(*) from kmc.sales_conversations where mode = 'human' and stage not in ('won','lost'))::int can_sales,
      (select count(*) from kmc.sales_conversations where mode = 'human' and owner_user_id is null and stage not in ('won','lost') and not opted_out)::int can_sales_nhan,
      (select count(*) from kmc.sales_conversations where pricing_route in ('sales_decides','verify_first') and stage not in ('won','lost'))::int xu_ly_gia_rieng,
      (select count(*) from kmc.quotes where status = 'pending_approval')::int bao_gia_cho_duyet,
      (select count(*) from kmc.quotes where status in ('sent','accepted') and sent_at > now() - interval '30 days')::int bao_gia_da_gui_30n,
      (select count(*) from kmc.sales_messages where status = 'pending_approval')::int tin_cho_duyet,
      (select count(*) from cv)::int hoi_thoai_30n,
      (select count(*) from cv where stage = 'won')::int thang_30n,
      (select sum(o.actual_revenue) from kmc.orders o join cv on cv.lead_id = o.lead_id where o.status = 'confirmed') doanh_so_30n,
      (select coalesce(json_agg(x), '[]') from (select coalesce(lost_reason, 'chưa ghi') ly_do, count(*)::int n from kmc.sales_conversations where stage = 'lost' group by 1 order by 2 desc limit 6) x) ly_do_mat,
      (select v from cost)::float chi_phi_ai_30n,
      (select count(*) from cv where stage in ('need_defined','quote_requested','quoted','negotiating','won'))::int lead_du_dk,
      (select count(distinct q.conversation_id) from kmc.quotes q join cv on cv.id = q.conversation_id)::int co_hoi,
      ((select count(*) from kmc.sales_messages where status = 'blocked' and created_at > now() - interval '30 days')
        + (select count(*) from kmc.audit_logs where action = 'quote.refused' and created_at > now() - interval '30 days'))::int vi_pham_30n,
      (select ok from ai_msgs)::int ai_ok, (select edited from ai_msgs)::int ai_edited`)).rows[0];
  const per = (d: number) => (d > 0 ? Math.round(r.chi_phi_ai_30n / d) : null);
  return {
    ...r, doanh_so_30n: r.doanh_so_30n === null ? null : Number(r.doanh_so_30n),
    ty_le_chuyen_doi: r.hoi_thoai_30n > 0 ? Math.round((1000 * r.thang_30n) / r.hoi_thoai_30n) / 10 : null,
    chi_phi_moi_hoi_thoai: per(r.hoi_thoai_30n), chi_phi_moi_lead_du_dk: per(r.lead_du_dk), chi_phi_moi_co_hoi: per(r.co_hoi),
    ty_le_sua_cua_ceo: r.ai_ok > 0 ? Math.round((1000 * r.ai_edited) / r.ai_ok) / 10 : null,
  };
}
