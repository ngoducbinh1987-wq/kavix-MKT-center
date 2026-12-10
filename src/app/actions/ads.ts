"use server";
/* V3.1 — CEO tạo đề xuất quảng cáo từ trang /ads. Mọi thay đổi tăng chi vẫn đi qua guard.ts:
   đề xuất → phiếu duyệt "ads_change" của CEO → nhịp quảng cáo thực hiện (kiểm trần ngày/tháng, kill switch, đúng nội dung đã duyệt). */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAction, db } from "@/lib/session";
import { audit } from "@/lib/audit";
import { proposeAdAction, adCaps, campaignDailyBudget } from "@/v31/ads/guard";
import { f120LeadAdsPlan, leadAdsSummary } from "@/v31/ads/meta_library";
import { metaAdsConfigFromEnv, metaSubscribeAppWebhook, metaSubscribeLeadgen, validateLeadAdsPlan } from "@/v31/ads/meta";
import { f120SearchPlan, planSummary } from "@/v31/ads/library";
import { gadsConfigFromEnv, gadsMutate, opCreateSearchCampaign } from "@/v31/ads/google";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const back = (ok: string | null, err?: string): never => redirect(`/ads?${ok ? `ok=${encodeURIComponent(ok)}` : `err=${encodeURIComponent(err ?? "Không lưu được")}`}`);

/** Đề xuất tạo chiến dịch Google Search F120 (tạo ở trạng thái TẠM DỪNG). Kiểm tra thử với Google (validateOnly) trước khi gửi duyệt. */
export async function proposeF120SearchAction(f: FormData) {
  const u = await requireAction("budget.set");
  const p = z.object({ daily: z.coerce.number().int().min(10_000).max(1_000_000), cpc: z.coerce.number().int().min(500).max(100_000) })
    .safeParse({ daily: s(f, "daily"), cpc: s(f, "cpc") });
  if (!p.success) return back(null, "Ngân sách ngày từ 10.000 đ, giá tối đa mỗi lượt bấm từ 500 đ");
  const g = gadsConfigFromEnv();
  if (!g) return back(null, "Chưa kết nối Google Ads API");
  const caps = await db(u, (c) => adCaps(c, "google"));
  if (caps.day === null || caps.month === null) return back(null, "Chưa đặt trần ngân sách Google (ngày và tháng)");
  if (p.data.daily > caps.day) return back(null, `Ngân sách ngày ${p.data.daily.toLocaleString("vi-VN")} đ vượt trần Google ${caps.day.toLocaleString("vi-VN")} đ/ngày`);
  if (p.data.cpc > p.data.daily) return back(null, "Giá tối đa mỗi lượt bấm không được lớn hơn ngân sách ngày");
  const plan = f120SearchPlan({ dailyBudgetVnd: p.data.daily, maxCpcVnd: p.data.cpc });
  try {
    await gadsMutate(g, opCreateSearchCampaign(g, plan), { validateOnly: true }); // chỉ kiểm tra, không tạo gì
  } catch (e) {
    return back(null, `Google Ads báo lỗi khi kiểm tra thử, chưa gửi duyệt: ${(e as Error).message.slice(0, 300)}`);
  }
  const r = await db(u, async (c) => {
    const x = await proposeAdAction(c, u.orgId, { platform: "google", kind: "create_campaign", payload: plan as unknown as Record<string, unknown>, reason: planSummary(plan), by: `user:${u.userId}` });
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "ads.propose", "ad_action", x.id, "ok", { kind: "create_campaign", daily: p.data.daily, cpc: p.data.cpc }, c);
    return x;
  });
  revalidatePath("/ads");
  revalidatePath("/approvals");
  return back(r.duplicate ? "Đề xuất này đã có, đang chờ duyệt ở mục Phê duyệt" : "Đã kiểm tra với Google: hợp lệ. Phiếu duyệt đã nằm ở mục Phê duyệt");
}

/** Đề nghị bật một chiến dịch đang tạm dừng (tăng chi → cần CEO duyệt; nhịp quảng cáo kiểm trần trước khi bật). */
export async function proposeEnableAction(f: FormData) {
  const u = await requireAction("budget.set");
  const p = z.object({ platform: z.enum(["google", "meta"]), id: z.string().regex(/^\d{1,30}$/) }).safeParse({ platform: s(f, "platform"), id: s(f, "id") });
  if (!p.success) return back(null, "Không tìm thấy chiến dịch");
  const r = await db(u, async (c) => {
    const camp = (await c.query("select name, status from kmc.ad_entities where platform = $1 and level = 'campaign' and external_id = $2", [p.data.platform, p.data.id])).rows[0];
    if (!camp) return { err: "Không tìm thấy chiến dịch (chờ đồng bộ)" };
    if (["ENABLED", "ACTIVE"].includes(camp.status)) return { err: "Chiến dịch đang chạy rồi" };
    const daily = await campaignDailyBudget(c, p.data.platform, p.data.id);
    if (!(daily > 0)) return { err: "Chiến dịch chưa có ngân sách ngày (hoặc nhóm quảng cáo đang tắt) — không bật" };
    const x = await proposeAdAction(c, u.orgId, { platform: p.data.platform, kind: "enable", target: p.data.id, dailyBudgetVnd: daily,
      reason: `Bật chạy "${camp.name}" với ngân sách ${daily.toLocaleString("vi-VN")} đ/ngày. KMC tự dừng khi chạm trần ngày/tháng.`, by: `user:${u.userId}` });
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "ads.propose", "ad_action", x.id, "ok", { kind: "enable", target: p.data.id }, c);
    return { dup: x.duplicate };
  });
  if ("err" in r && r.err) return back(null, r.err);
  revalidatePath("/ads");
  return back(r.dup ? "Đề nghị bật đã có, đang chờ duyệt" : "Đã gửi đề nghị bật chạy vào mục Phê duyệt");
}

/** Tạm dừng (giảm chi): làm ở nhịp quảng cáo kế tiếp, không cần duyệt. */
export async function pauseCampaignAction(f: FormData) {
  const u = await requireAction("budget.set");
  const p = z.object({ platform: z.enum(["google", "meta"]), id: z.string().regex(/^\d{1,30}$/) }).safeParse({ platform: s(f, "platform"), id: s(f, "id") });
  if (!p.success) return back(null, "Không tìm thấy chiến dịch");
  await db(u, async (c) => {
    const x = await proposeAdAction(c, u.orgId, { platform: p.data.platform, kind: "pause", target: p.data.id, reason: "CEO bấm tạm dừng trên trang Quảng cáo", by: `user:${u.userId}` });
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "ads.propose", "ad_action", x.id, "ok", { kind: "pause", target: p.data.id }, c);
  });
  revalidatePath("/ads");
  return back("Đã lệnh tạm dừng, thực hiện trong vòng 1–2 phút");
}

/** Đề xuất chiến dịch Facebook Lead Ads F120 (tạo ở trạng thái TẠM DỪNG; form gửi thẳng về CRM). */
export async function proposeMetaLeadAdsAction(f: FormData) {
  const u = await requireAction("budget.set");
  const p = z.object({ daily: z.coerce.number().int().min(10_000).max(1_000_000) }).safeParse({ daily: s(f, "daily") });
  if (!p.success) return back(null, "Ngân sách ngày từ 10.000 đ");
  const m = metaAdsConfigFromEnv();
  if (!m) return back(null, "Chưa kết nối tài khoản quảng cáo Meta");
  if (!m.canWrite) return back(null, "Chưa có mã META_ADS_TOKEN (quyền quản lý quảng cáo) trên máy chủ — tạo mã trên Meta Business rồi Redeploy");
  const caps = await db(u, (c) => adCaps(c, "meta"));
  if (caps.day === null || caps.month === null) return back(null, "Chưa đặt trần ngân sách Meta (ngày và tháng)");
  if (p.data.daily > caps.day) return back(null, `Ngân sách ngày ${p.data.daily.toLocaleString("vi-VN")} đ vượt trần Meta ${caps.day.toLocaleString("vi-VN")} đ/ngày`);
  const plan = f120LeadAdsPlan({ dailyBudgetVnd: p.data.daily });
  try { validateLeadAdsPlan(plan); } catch (e) { return back(null, (e as Error).message); }
  const r = await db(u, async (c) => {
    // Lần trước Meta dừng giữa chừng (vd. trang chưa chấp nhận điều khoản Lead Ads) → dùng lại form và chiến dịch đã tạo.
    const prev = (await c.query("select error from kmc.ad_actions where platform = 'meta' and kind = 'create_campaign' and status = 'failed' and payload->>'name' = $1 order by created_at desc limit 1", [plan.name])).rows[0]?.error as string | undefined;
    const m2 = prev?.match(/Đã tạo: (\{.*\})\s*$/);
    if (m2) { try { const j = JSON.parse(m2[1]) as { form_id?: string; campaign_id?: string }; if (j.form_id || j.campaign_id) plan.reuse = { form_id: j.form_id, campaign_id: j.campaign_id }; } catch { /* bỏ qua */ } }
    const x = await proposeAdAction(c, u.orgId, { platform: "meta", kind: "create_campaign", payload: plan as unknown as Record<string, unknown>, reason: leadAdsSummary(plan), by: `user:${u.userId}` });
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "ads.propose", "ad_action", x.id, "ok", { kind: "create_campaign", platform: "meta", daily: p.data.daily }, c);
    return x;
  });
  revalidatePath("/ads");
  return back(r.duplicate ? "Đề xuất này đã có, đang chờ duyệt ở mục Phê duyệt" : "Đã gửi phiếu duyệt chiến dịch Facebook Lead Ads vào mục Phê duyệt");
}

/** Đăng ký nhận lead của trang Kavix Việt Nam về KMC (một lần). */
export async function subscribeLeadgenAction() {
  const u = await requireAction("integration.manage");
  const m = metaAdsConfigFromEnv();
  if (!m) return back(null, "Chưa kết nối Meta");
  const base = (process.env.APP_URL || "https://kavix-mkt-center.vercel.app").replace(/\/$/, "");
  try { await metaSubscribeAppWebhook(`${base}/api/webhooks/meta-leadgen`); }
  catch (e) { return back(null, `Meta báo lỗi khi khai báo webhook của ứng dụng: ${(e as Error).message.slice(0, 300)}`); }
  try { await metaSubscribeLeadgen(m); }
  catch (e) { return back(null, `Meta báo lỗi khi đăng ký trang: ${(e as Error).message.slice(0, 300)}`); }
  await db(u, async (c) => {
    await c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'meta_leadgen_subscribed',$2,'approved',$3) on conflict (org_id, key) do update set value = excluded.value, updated_at = now()",
      [u.orgId, JSON.stringify({ at: new Date().toISOString(), page_id: m.pageId, app_webhook: true }), `user:${u.userId}`]);
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "meta.leadgen_subscribe", "integration", null, "ok", { page_id: m.pageId }, c);
  });
  return back("Đã khai báo webhook và đăng ký nhận lead từ trang Kavix Việt Nam");
}

/** CEO đổi ngân sách ngày của một chiến dịch Google (tăng → phiếu duyệt; KMC chỉ chạy khi tổng không vượt trần ngày). */
export async function proposeBudgetAction(f: FormData) {
  const u = await requireAction("budget.set");
  const p = z.object({ id: z.string().regex(/^\d{1,30}$/), daily: z.coerce.number().int().min(10_000).max(5_000_000) }).safeParse({ id: s(f, "id"), daily: s(f, "daily") });
  if (!p.success) return back(null, "Ngân sách ngày từ 10.000 đ");
  const r = await db(u, async (c) => {
    const camp = (await c.query("select name, meta->>'budget_id' budget_id from kmc.ad_entities where platform = 'google' and level = 'campaign' and external_id = $1", [p.data.id])).rows[0];
    if (!camp?.budget_id) return { err: "Chưa có mã ngân sách của chiến dịch (chờ đồng bộ vài phút)" };
    const caps = await adCaps(c, "google", new Date(Date.now() + 86400_000));
    if (caps.day !== null && p.data.daily > caps.day) return { err: `Vượt trần Google ${caps.day.toLocaleString("vi-VN")} đ/ngày` };
    const x = await proposeAdAction(c, u.orgId, { platform: "google", kind: "set_daily_budget", target: p.data.id, dailyBudgetVnd: p.data.daily, payload: { budget_id: camp.budget_id },
      reason: `Đổi ngân sách "${camp.name}" thành ${p.data.daily.toLocaleString("vi-VN")} đ/ngày (CEO: tổng chiến dịch Google không quá trần ngày). KMC chỉ đổi khi tổng ngân sách không vượt trần ngày đang hiệu lực.`, by: `user:${u.userId}` });
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "ads.propose", "ad_action", x.id, "ok", { kind: "set_daily_budget", target: p.data.id, daily: p.data.daily }, c);
    return { dup: x.duplicate };
  });
  if ("err" in r && r.err) return back(null, r.err);
  revalidatePath("/ads");
  return back(r.dup ? "Đề nghị đổi ngân sách đã có, đang chờ duyệt" : "Đã gửi đề nghị đổi ngân sách vào mục Phê duyệt");
}
