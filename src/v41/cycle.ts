/* KMC 4.1 — vòng Sales mỗi phút (bước "sales" của /api/cron/tick):
   1) Đồng bộ Messenger → Sales Inbox (chỉ đọc Meta). 2) Soạn nháp cho tin chưa trả lời — CHỈ khi CEO bật sales_ai.drafting (tốn tiền API,
   trong trần ai:agent:A01S:day). 3) Chăm sóc chủ động: code/SQL tìm hội thoại cần xử lý → nhắc người (0 đ AI, không nhắn khách). */
import { withOrg } from "@/lib/db";
import { metaAdsConfigFromEnv } from "@/v31/ads/meta";
import { notifyRoles } from "@/agents/ctx";
import { syncSalesInbox } from "./messenger";
import { salesCycle } from "./sales_ai";
import { zaloProvider } from "./zalo/provider";
import { zaloTick } from "./zalo/sync";
import { careTick } from "@/crm/care/engine";

const LY_DO_VI: Record<string, string> = {
  can_sales_nhan: "cần Sales nhận", gia_do_sales: "giá do Sales quyết", theo_doi_bao_gia: "theo dõi báo giá đã gửi", sap_lay_hang: "sắp đến thời điểm lấy hàng",
  nguy_co_mat: "có nguy cơ mất", thieu_thong_tin: "thiếu thông tin", den_han: "đến hạn bước tiếp theo",
};

export async function salesTick(orgId: string, now = new Date()) {
  const ctx = { orgId, actor: "system:sales", role: "kmc_worker" as const };
  const out: Record<string, unknown> = {};
  const st = await withOrg(ctx, async (c) => ({
    ai: (await c.query("select value from kmc.org_settings where key = 'sales_ai'")).rows[0]?.value ?? {},
    sync: (await c.query("select value from kmc.org_settings where key = 'sales_inbox_sync'")).rows[0]?.value ?? {},
  }));
  const cfg = metaAdsConfigFromEnv();
  if (cfg?.pageId && st.ai.inbox_sync !== false) {
    const since = st.sync.synced_at ? new Date(new Date(st.sync.synced_at).getTime() - 3600_000) : new Date(now.getTime() - 3 * 86400_000);
    out.inbox = await withOrg(ctx, async (c) => {
      try {
        const r = await syncSalesInbox(c, orgId, cfg, since);
        await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'sales_inbox_sync',$2,'approved','system:sales')
          on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, JSON.stringify({ synced_at: now.toISOString(), ...r, last_error: null })]);
        return r;
      } catch (e) { return { error: (e as Error).message.slice(0, 300) }; }
    });
  }
  // Zalo cá nhân: hết hạn lượt kết nối, ghép nick, lấy bù gián đoạn, tải lại tệp (chỉ đọc nhà cung cấp, 0 đ AI).
  const zp = await zaloProvider();
  out.zalo = await withOrg(ctx, (c) => zaloTick(c, zp)).catch((e) => ({ error: (e as Error).message.slice(0, 300) }));
  if (st.ai.drafting === true) out.drafts = await salesCycle(orgId, Number(st.ai.max_per_tick ?? 5));
  // Chăm sóc: mỗi hội thoại mỗi lý do nhắc tối đa 1 lần/ngày.
  out.followups = await withOrg(ctx, async (c) => {
    const rows = (await c.query("select conversation_id, display_name, ly_do, trong_cua_so_24h from kmc.v41_sales_followups where ly_do is not null limit 50")).rows;
    const day = now.toISOString().slice(0, 10);
    for (const r of rows) await notifyRoles(c, orgId, ["ceo", "sales"], "sales_followup", `Khách ${LY_DO_VI[r.ly_do] ?? r.ly_do}`,
      `${r.display_name ?? "Khách"}${r.trong_cua_so_24h ? "" : " — ngoài 24 giờ Messenger: gọi/Zalo"}`, `/sales?c=${r.conversation_id}`, `sales-fu:${r.conversation_id}:${r.ly_do}:${day}`);
    return rows.length;
  });
  // Báo giá quá hạn → "hết hạn" (SQL, 0 đ). Không đụng báo giá khách đã đồng ý/từ chối.
  out.quotes_expired = await withOrg(ctx, async (c) => (await c.query("select kmc.expire_quotes() n")).rows[0].n).catch((e) => ({ error: (e as Error).message.slice(0, 300) }));
  // CRM Customer Care: gom lịch sử, đóng việc đã xong, khách đến hạn → việc cho Sales / tin chờ duyệt (AI chỉ khi CEO bật sales_ai.care_ai).
  out.care = await careTick(orgId, now).catch((e) => ({ error: (e as Error).message.slice(0, 300) }));
  return out;
}
