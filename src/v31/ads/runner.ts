/* V3.1 — vòng quảng cáo mỗi nhịp tick: đồng bộ (6 giờ/lần) → chạm trần thì dừng → luật lãng phí (1 lần/ngày) → thực hiện đề xuất hợp lệ. */
import { withOrg } from "@/lib/db";
import { syncAds } from "./sync";
import { overspendPauses, runAdAction, ictDate, type Executor } from "./guard";
import { proposeWaste, proposeMessagingWaste } from "./waste";
import { adProblems, ensureMetaAudiences, fetchAdMedia, metaAccountInfo, metaAddMessagesAds, metaCampaignAds, metaDeletePausedAds, metaFindRegions, metaPagePostVideo, metaSetAdsetRegions, syncAudiencesDelta, type AudienceSyncState, type MessagesAddAdsPlan, metaCreateMessagesCampaign, messagesDailyTotal, type AudienceState, type MetaMessagesPlan } from "./meta_messages";
import { messagesSummary } from "./meta_messages_library";
import { metaDeletePagePost, metaPagePostPhotos, validatePhotoOrder, type PagePhotoPostOrder } from "./meta_page_photos";
import type { PoolClient } from "pg";
import { researchAndPrepare } from "./research";
import { proposeAdAction } from "./guard";
import { uploadLeadConversions } from "./conversions";
import { gadsConfigFromEnv, gadsMutate, opBudgetAmount, opCampaignStatus, opCreateSearchCampaign, opNegativeKeyword, type SearchCampaignPlan } from "./google";
import { syncMetaInbox } from "./meta_inbox";
import { metaAdsConfigFromEnv, metaCreateCampaign, metaCreateLeadAdsCampaign, metaSetDailyBudget, metaSetStatus, type MetaLeadAdsPlan } from "./meta";

export const platformExecutor: Executor = async (a) => {
  if (a.platform === "google") {
    const g = gadsConfigFromEnv();
    if (!g) throw new Error("Chưa kết nối Google Ads API");
    const t = String(a.target_external_id ?? "");
    const ops = a.kind === "pause" ? opCampaignStatus(g, t, "PAUSED")
      : a.kind === "enable" ? opCampaignStatus(g, t, "ENABLED")
      : a.kind === "add_negative_keyword" ? opNegativeKeyword(g, t, String(a.payload?.text ?? ""))
      : a.kind === "set_daily_budget" ? opBudgetAmount(g, String(a.payload?.budget_id ?? ""), Number(a.daily_budget_vnd))
      : opCreateSearchCampaign(g, a.payload as unknown as SearchCampaignPlan);
    return gadsMutate(g, ops);
  }
  const m = metaAdsConfigFromEnv();
  if (!m) throw new Error("Chưa kết nối Meta Ads API");
  const t = String(a.target_external_id ?? "");
  if (a.kind === "pause") return metaSetStatus(m, t, "PAUSED");
  if (a.kind === "enable") return metaSetStatus(m, t, "ACTIVE");
  if (a.kind === "set_daily_budget") return metaSetDailyBudget(m, t, Number(a.daily_budget_vnd));
  if (a.kind === "create_campaign" && a.payload?.type === "lead_ads") return metaCreateLeadAdsCampaign(m, a.payload as unknown as MetaLeadAdsPlan);
  if (a.kind === "create_campaign" && a.payload?.type === "messages") return metaCreateMessagesCampaign(m, a.payload as unknown as MetaMessagesPlan);
  if (a.kind === "create_campaign" && a.payload?.type === "messages_add_ads") return metaAddMessagesAds(m, a.payload as unknown as MessagesAddAdsPlan);
  if (a.kind === "create_campaign") return metaCreateCampaign(m, a.payload as unknown as { name: string; objective: "OUTCOME_LEADS" });
  throw new Error(`Meta không hỗ trợ ${a.kind}`);
};

export async function adsCycle(orgId: string, opts: { now?: Date; exec?: Executor; sync?: boolean; research?: boolean } = {}) {
  const now = opts.now ?? new Date();
  const ctx = { orgId, actor: "system:ads", role: "kmc_worker" as const };
  const synced = opts.sync === false ? [] : await syncAds(orgId, { now });
  return withOrg(ctx, async (c) => {
    const paused = [...await overspendPauses(c, orgId, "google", now), ...await overspendPauses(c, orgId, "meta", now)];
    const day = ictDate(now);
    const ran = (await c.query("select value->>'day' d from kmc.org_settings where key = 'ads_waste_last'")).rows[0]?.d;
    const waste = ran === day ? null : { ...await proposeWaste(c, orgId, now), messaging: await proposeMessagingWaste(c, orgId, now) };
    const messages = opts.exec ? null : await messagesPipeline(c, orgId, now).catch((e) => ({ error: (e as Error).message.slice(0, 300) }));
    // SOP-06: hội thoại Messenger từ quảng cáo tin nhắn → lead CRM (chỉ đọc hộp thư trang).
    const mi = opts.exec ? null : metaAdsConfigFromEnv();
    let inbox: unknown = null;
    if (mi?.pageId) {
      await c.query("savepoint meta_inbox"); // lỗi SQL ở đây không làm hỏng cả vòng quảng cáo
      try { inbox = await syncMetaInbox(c, orgId, mi, now); await c.query("release savepoint meta_inbox"); }
      catch (e) {
        await c.query("rollback to savepoint meta_inbox");
        inbox = { error: (e as Error).message.slice(0, 300) };
        await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'meta_inbox',$2,'approved','system:ads')
                       on conflict (org_id, key) do update set value = kmc.org_settings.value || excluded.value, updated_at = now()`,
          [orgId, JSON.stringify({ last_error: (e as Error).message.slice(0, 300), error_at: now.toISOString() })]);
      }
    }
    // V3.1: nghiên cứu từ khóa thật mỗi 7 ngày + chuẩn bị 4 chiến dịch thử nghiệm (phiếu CEO duyệt; Google kiểm tra thử trước khi gửi duyệt).
    const gr = opts.research === false ? null : gadsConfigFromEnv();
    const research = gr ? await researchAndPrepare(c, orgId, gr, {
      propose: async (plan, reason) => {
        await gadsMutate(gr, opCreateSearchCampaign(gr, plan), { validateOnly: true });
        return proposeAdAction(c, orgId, { platform: "google", kind: "create_campaign", payload: plan as unknown as Record<string, unknown>, reason, by: "agent:P3" });
      },
    }, now).catch((e) => ({ ran: false, error: (e as Error).message.slice(0, 300) })) : null;
    if (waste) await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'ads_waste_last',$2,'approved','system:ads')
                              on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, JSON.stringify({ day, ...waste })]);
    const pending = (await c.query(`select a.id from kmc.ad_actions a left join kmc.approvals p on p.id = a.approval_id
                                     where a.status in ('proposed','approved') and (a.kind in ('pause','add_negative_keyword') or p.status = 'approved')
                                     order by a.created_at limit 10`)).rows;
    const results = [];
    for (const r of pending) results.push(await runAdAction(c, orgId, r.id, opts.exec ?? platformExecutor, now));
    const executed = results.filter((x) => x.done).length;
    // Vừa tạo / bật / đổi trên nền tảng → đồng bộ lại ở nhịp sau (không chờ 6 giờ) để trang Quảng cáo thấy ngay.
    if (executed) await c.query("update kmc.org_settings set value = jsonb_build_object('at', '2000-01-01T00:00:00Z') where key = 'ads_sync_last'");
    // Chuyển đổi "Gửi form" về Google Ads (lead CRM có gclid/gbraid/wbraid). Lỗi không làm hỏng vòng quảng cáo.
    let conversions: unknown = null;
    const g = opts.exec ? null : gadsConfigFromEnv();
    if (g) {
      try { conversions = await uploadLeadConversions(c, orgId, g, { now }); }
      catch (e) {
        conversions = { error: (e as Error).message.slice(0, 300) };
        await c.query(`update kmc.org_settings set value = value || jsonb_build_object('last_error', $1::text, 'error_at', $2::text) where key = 'gads_conversion'`, [(e as Error).message.slice(0, 300), now.toISOString()]);
      }
    }
    return { synced, paused: paused.length, waste, research, messages, inbox, executed, blocked: results.filter((x) => !x.done).length, conversions };
  });
}

/* Chiến dịch tin nhắn nhà thầu & NCC PCCC (CEO 11/12/2026 11:40): KMC tự đi hết các bước, lưu tiến độ ở org_settings.meta_messages_plan.
   audiences  → tạo / nạp đối tượng (không chi tiền), thử lại mỗi 20 phút tới khi có đủ tệp khách, loại trừ, tương tự
   creating   → đề xuất "Tạo chiến dịch (tạm dừng)"; phiếu duyệt ghi nhận theo lệnh CEO trong chat (ngân sách 75.000 đ/ngày)
   enable     → chiến dịch đã tạo: đề xuất "Bật chạy" 75.000 đ/ngày — CEO bấm duyệt trong KMC (sau khi nạp tiền tài khoản Meta)
   Mọi bước vẫn qua guard.ts: kill switch, trần ngày/tháng, đúng nội dung đã duyệt. */
export async function messagesPipeline(c: PoolClient, orgId: string, now = new Date()) {
  const row = (await c.query("select value from kmc.org_settings where key = 'meta_messages_plan'")).rows[0];
  if (!row) return null;
  type St = { stage: string; plan: MetaMessagesPlan; audiences?: AudienceState; create_action_id?: string; enable_action_id?: string; campaign_id?: string; watch_campaign_ids?: string[]; ceo_order?: string; error?: string };
  const st = row.value as St;
  const save = (v: St) => c.query("update kmc.org_settings set value = $1, updated_at = now() where key = 'meta_messages_plan'", [JSON.stringify(v)]);
  const m = metaAdsConfigFromEnv();
  if (!m?.canWrite) return { stage: st.stage, waiting: "Chưa có META_ADS_TOKEN quyền ads_management" };
  if (st.stage === "audiences") {
    const last = st.audiences?.tried_at ? new Date(st.audiences.tried_at).getTime() : 0;
    if (now.getTime() - last < 20 * 60_000) return { stage: st.stage, waiting: st.audiences?.last_error ?? "chờ nhịp sau" };
    const au = await ensureMetaAudiences(c, orgId, m, st.audiences ?? {});
    st.audiences = au;
    if (!(au.seed && au.exclude && au.lookalike)) { await save(st); return { stage: st.stage, audiences: au }; }
    const plan: MetaMessagesPlan = { ...st.plan, audiences: { seed: au.seed, exclude: au.exclude, lookalike: au.lookalike, ...(au.messaged ? { messaged: au.messaged } : {}) } };
    const p = await proposeAdAction(c, orgId, { platform: "meta", kind: "create_campaign", payload: plan as unknown as Record<string, unknown>, reason: messagesSummary(plan), by: "agent:P3" });
    if (p.approvalId && st.ceo_order) await c.query(
      `update kmc.approvals set status = 'approved', decided_at = now(), decision_note = $2,
              approver_id = (select id from kmc.users where role = 'ceo' and status = 'active' order by created_at limit 1)
        where id = $1 and status = 'pending'`, [p.approvalId, st.ceo_order]);
    Object.assign(st, { stage: "creating", plan, create_action_id: p.id });
    await save(st);
    return { stage: st.stage, proposal: p.id };
  }
  if (st.stage === "creating" && st.create_action_id) {
    const a = (await c.query("select status, result, error from kmc.ad_actions where id = $1", [st.create_action_id])).rows[0];
    if (a?.status === "failed" || a?.status === "blocked") { Object.assign(st, { stage: "failed", error: a.error }); await save(st); return { stage: "failed", error: a.error }; }
    if (a?.status !== "executed") return { stage: st.stage, waiting: a?.status ?? "?" };
    const campaign = String((a.result as { campaign_id?: string }).campaign_id ?? "");
    const total = messagesDailyTotal(st.plan);
    const p = await proposeAdAction(c, orgId, { platform: "meta", kind: "enable", target: campaign, dailyBudgetVnd: total, by: "agent:P3",
      reason: `Bật chạy "${st.plan.name}" ${total.toLocaleString("vi-VN")} đ/ngày (CEO giao 11/12/2026). KMC tự dừng mẫu kém (luật msg-v1) và dừng cả chiến dịch khi chạm trần tháng.` });
    await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
                   select $1, u.id, 'approval_needed', 'Chờ anh bấm duyệt: bật chạy quảng cáo tin nhắn', $2, '/approvals', $3 || ':' || u.id
                     from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
      [orgId, `Chiến dịch "${st.plan.name}" đã tạo xong (tạm dừng), ${total.toLocaleString("vi-VN")} đ/ngày. Nạp tiền tài khoản Meta rồi bấm duyệt để chạy.`, `msg-enable:${campaign}`]);
    Object.assign(st, { stage: "enable", campaign_id: campaign, enable_action_id: p.id });
    await save(st);
    return { stage: st.stage, campaign };
  }
  if (st.stage === "enable" || st.stage === "running") {
    if (st.stage === "enable" && st.enable_action_id) {
      const a = (await c.query("select status from kmc.ad_actions where id = $1", [st.enable_action_id])).rows[0];
      if (a?.status === "executed") { st.stage = "running"; await save(st); }
    }
    // Mỗi giờ đọc tình trạng tài khoản Meta (chỉ đọc); tài khoản không hoạt động / chưa có nguồn tiền → báo CEO.
    const prev = (await c.query("select value from kmc.org_settings where key = 'meta_account'")).rows[0]?.value as { at?: string } | undefined;
    if (!prev?.at || now.getTime() - new Date(prev.at).getTime() > 3600_000) {
      const info = await metaAccountInfo(m).catch((e) => ({ error: (e as Error).message.slice(0, 300) }));
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'meta_account',$2,'approved','system:ads')
                     on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, JSON.stringify({ at: now.toISOString(), ...info })]);
      const i = info as { account_status?: number; funding_source_details?: unknown };
      if (i.account_status !== undefined && (i.account_status !== 1 || !i.funding_source_details)) await c.query(
        `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
         select $1, u.id, 'approval_needed', 'Tài khoản quảng cáo Meta chưa chạy được', $2, '/ads', $3 || ':' || u.id
           from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
        [orgId, `Trạng thái tài khoản ${i.account_status}${i.funding_source_details ? "" : ", chưa có phương thức thanh toán"}. Quảng cáo tin nhắn sẽ không phân phối cho tới khi xử lý.`, `meta-account:${ictDate(now)}`]);
    }
    // Thay mẫu video lỗi (CEO 11/12 15:32 báo Facebook lỗi): đề xuất thêm video mới vào 2 nhóm + dừng 2 quảng cáo video lỗi → CEO bấm duyệt.
    const fx = (st as St & { fix_video?: { ad: import("./meta_messages").MessagesAd; pause_ad_ids: string[]; action_id?: string; reason?: string; title?: string; body?: string } }).fix_video;
    if (fx && !fx.action_id && st.create_action_id && st.campaign_id) {
      const res = (await c.query("select result from kmc.ad_actions where id = $1", [st.create_action_id])).rows[0]?.result as { adsets?: { id: string }[] } | undefined;
      const adsetIds = (res?.adsets ?? []).map((s) => s.id);
      if (adsetIds.length) {
        const payload: MessagesAddAdsPlan = { type: "messages_add_ads", campaign_id: st.campaign_id, adset_ids: adsetIds, ads: [fx.ad], pause_ad_ids: fx.pause_ad_ids };
        const p = await proposeAdAction(c, orgId, { platform: "meta", kind: "create_campaign", payload: payload as unknown as Record<string, unknown>, by: "agent:P3",
          reason: fx.reason ?? `Thay mẫu video lỗi trong "${st.plan.name}": thêm "${fx.ad.name}" (video mã hóa lại chuẩn Meta) vào ${adsetIds.length} nhóm, tạm dừng ${fx.pause_ad_ids.length} quảng cáo video Meta báo "Không thể xử lý video". Không đổi ngân sách 75.000 đ/ngày.` });
        fx.action_id = p.id;
        await save(st);
        await c.query(`insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
                       select $1, u.id, 'approval_needed', $4, $2, '/approvals', $3 || ':' || u.id
                         from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
          [orgId, fx.body ?? `Meta không xử lý được video cũ. KMC đã mã hóa lại video và chờ anh bấm duyệt để thêm vào 2 nhóm quảng cáo.`, `msg-fixvideo:${p.id}`,
           fx.title ?? "Chờ anh duyệt: thay video lỗi trong quảng cáo tin nhắn"]);
      }
    }
    // Xóa quảng cáo đã tắt theo yêu cầu CEO (vd. 2 video lỗi đã thay) — một lần, có nhật ký.
    const del = (st as St & { delete_ads?: { ids: string[]; by: string; done?: string[]; error?: string } }).delete_ads;
    if (del && !del.done && !del.error && st.campaign_id) {
      try { del.done = await metaDeletePausedAds(m, st.campaign_id, del.ids); } catch (e) { del.error = (e as Error).message.slice(0, 300); }
      await save(st);
      await c.query(`insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:ads','meta.delete_paused_ads','campaign',$2,$3)`,
        [orgId, st.campaign_id, JSON.stringify({ by: del.by, ids: del.ids, done: del.done ?? [], error: del.error ?? null })]);
    }
    // Đồng bộ tệp với data chung THEO PHẦN THAY ĐỔI (CEO 13/12 22:57): chỉ thêm số mới / gỡ số bị loại, không gửi lại cả tệp mỗi lần
    // (gửi lại cả tệp làm Meta đối chiếu lại từ đầu). Gửi toàn bộ chỉ khi chưa có danh sách đã gửi hoặc mỗi 7 ngày.
    const au = st.audiences ?? {};
    if (au.seed && au.exclude) {
      const prev = ((au as AudienceState & { sync?: AudienceSyncState }).sync ?? {}) as AudienceSyncState;
      let next: AudienceSyncState;
      try { next = await syncAudiencesDelta(c, orgId, m, au, prev, now); }
      catch (e) { next = { ...prev, error: (e as Error).message.slice(0, 300), tried: now.toISOString() }; }
      if (JSON.stringify(next) !== JSON.stringify(prev)) {
        (au as AudienceState & { sync?: AudienceSyncState }).sync = next;
        if (next.seed !== undefined) au.uploaded = { seed: next.seed, exclude: next.exclude };
        st.audiences = au; await save(st);
      }
    }
    // Đổi khu vực chạy theo lệnh CEO (13/12 19:58): chỉ đổi vị trí địa lý của các nhóm, giữ nguyên đối tượng khách. Không tăng chi.
    const geo = (st as St & { set_geo?: { names: string[]; extra?: string[]; by: string; done?: unknown[]; regions?: unknown[]; missing?: string[]; error?: string; at?: string } }).set_geo;
    if (geo && !geo.done && !geo.error && st.create_action_id) {
      try {
        const res = (await c.query("select result from kmc.ad_actions where id = $1", [st.create_action_id])).rows[0]?.result as { adsets?: { id: string }[] } | undefined;
        const adsetIds = (res?.adsets ?? []).map((x) => x.id);
        if (!adsetIds.length) throw new Error("Không tìm thấy nhóm quảng cáo của chiến dịch");
        const core = await metaFindRegions(m, geo.names);
        if (core.missing.length) throw new Error(`Meta không có vùng: ${core.missing.join(", ")}`);
        const extra = geo.extra?.length ? await metaFindRegions(m, geo.extra) : { found: [], missing: [] };
        const regions = [...core.found, ...extra.found];
        const done = [];
        for (const id of adsetIds) done.push(await metaSetAdsetRegions(m, id, regions.map((r) => r.key)));
        geo.regions = regions; geo.missing = extra.missing; geo.done = done; geo.at = now.toISOString();
      } catch (e) { geo.error = (e as Error).message.slice(0, 300); geo.at = now.toISOString(); }
      await save(st);
      await c.query(`insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:ads','meta.set_adset_regions','campaign',$2,$3)`,
        [orgId, st.campaign_id ?? "", JSON.stringify(geo)]);
    }
    // Đăng bài quảng cáo (video + nội dung) lên trang như bài thường — một lần, theo lệnh CEO, tôn trọng nút dừng khẩn cấp mạng xã hội.
    const pp = (st as St & { page_post?: { title: string; text: string; video_url: string; by: string; url?: string; error?: string } }).page_post;
    if (pp && !pp.url && !pp.error) {
      const off = (await c.query("select 1 from kmc.control_flags where active and scope in ('all','channel:social')")).rowCount;
      if (off) pp.error = "Đang bật dừng khẩn cấp (channel:social) — không đăng";
      else {
        try { pp.url = (await metaPagePostVideo(m, await fetchAdMedia(pp.video_url), pp.title, pp.text)).url; } catch (e) { pp.error = (e as Error).message.slice(0, 300); }
      }
      await save(st);
      await c.query(`insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:ads','meta.page_post_video','page',$2,$3)`,
        [orgId, m.pageId ?? "", JSON.stringify({ by: pp.by, url: pp.url ?? null, error: pp.error ?? null })]);
    }
    // Đăng bài nhiều ảnh (CEO 15/12/2026) — một lần; xong thì xóa bài cũ được chỉ định (đối chiếu permalink + đầu nội dung). Lỗi thì dừng, không tự thử lại.
    const ph = (st as St & { page_post_photos?: PagePhotoPostOrder }).page_post_photos;
    if (ph) {
      const off = (await c.query("select 1 from kmc.control_flags where active and scope in ('all','channel:social')")).rowCount;
      let changed = false;
      if (!ph.post_id && !ph.error) {
        changed = true;
        ph.error = off ? "Đang bật dừng khẩn cấp (channel:social) — không đăng" : validatePhotoOrder(ph) ?? undefined;
        if (!ph.error) {
          try { Object.assign(ph, await metaPagePostPhotos(m, ph.text, ph.photo_urls)); } catch (e) { ph.error = (e as Error).message.slice(0, 300); }
        }
      }
      if (ph.post_id && ph.delete_permalink && !ph.deleted_post_id && !ph.delete_error && !off) {
        changed = true;
        try { ph.deleted_post_id = await metaDeletePagePost(m, ph.delete_permalink, ph.delete_expect ?? "", ph.post_id); } catch (e) { ph.delete_error = (e as Error).message.slice(0, 300); }
      }
      if (changed) {
        ph.at = now.toISOString();
        await save(st);
        await c.query(`insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:ads','meta.page_post_photos','page',$2,$3)`,
          [orgId, m.pageId ?? "", JSON.stringify({ by: ph.by, photos: ph.photo_urls?.length ?? 0, post_id: ph.post_id ?? null, url: ph.url ?? null, deleted_post_id: ph.deleted_post_id ?? null, error: ph.error ?? null, delete_error: ph.delete_error ?? null })]);
      }
    }
    // Mỗi 30 phút đọc trạng thái từng quảng cáo (đang duyệt / bị từ chối / có lỗi) để KMC và CEO biết ngay.
    const ap = (await c.query("select value from kmc.org_settings where key = 'meta_messages_ads'")).rows[0]?.value as { at?: string; problems?: string[] } | undefined;
    // CEO 17/12/2026: theo dõi thêm các chiến dịch tin nhắn khác (watch_campaign_ids), vd. "Tương tự 2% — 4 tỉnh" 23861346474040797.
    const watch = [st.campaign_id, ...(st.watch_campaign_ids ?? [])].filter((x, i, a): x is string => !!x && /^\d{5,}$/.test(x) && a.indexOf(x) === i);
    if (watch.length && (!ap?.at || now.getTime() - new Date(ap.at).getTime() > 30 * 60_000)) {
      const ads = await watchedCampaignAds(m, watch);
      const problems = Array.isArray(ads) ? adProblems(ads) : [];
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'meta_messages_ads',$2,'approved','system:ads')
                     on conflict (org_id, key) do update set value = excluded.value, updated_at = now()`, [orgId, JSON.stringify({ at: now.toISOString(), ads, problems })]);
      if (problems.length && problems.join("|") !== (ap?.problems ?? []).join("|")) await c.query(
        `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
         select $1, u.id, 'approval_needed', 'Meta báo lỗi quảng cáo tin nhắn', $2, '/ads/facebook', $3 || ':' || u.id
           from kmc.users u where u.status = 'active' and u.role in ('ceo','admin') on conflict do nothing`,
        [orgId, problems.join("\n").slice(0, 1500), `meta-ad-issue:${now.toISOString().slice(0, 13)}`]);
    }
    return { stage: st.stage };
  }
  return { stage: st.stage };
}

/** Trạng thái quảng cáo của nhiều chiến dịch tin nhắn; lỗi một chiến dịch không làm mất số của chiến dịch khác. */
export async function watchedCampaignAds(m: Parameters<typeof metaCampaignAds>[0], ids: string[], f?: Parameters<typeof metaCampaignAds>[2]) {
  const all: Awaited<ReturnType<typeof metaCampaignAds>> = [];
  const errors: string[] = [];
  for (const id of ids) {
    try { all.push(...await metaCampaignAds(m, id, f)); } catch (e) { errors.push(`${id}: ${(e as Error).message.slice(0, 300)}`); }
  }
  return errors.length && !all.length ? { error: errors.join(" | ") } : all;
}
