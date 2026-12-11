import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { Flash, PageHead, When, Empty } from "@/components/ui";
import { adCaps, monthSpend } from "@/v31/ads/guard";
import { f120SearchPlan, F120_DEFAULTS } from "@/v31/ads/library";
import { CONV_NAME } from "@/v31/ads/conversions";
import { proposeF120SearchAction, proposeEnableAction, pauseCampaignAction, proposeMetaLeadAdsAction, subscribeLeadgenAction, proposeBudgetAction } from "@/app/actions/ads";
import { f120LeadAdsPlan, META_F120_DEFAULTS } from "@/v31/ads/meta_library";
import { metaAdsConfigFromEnv } from "@/v31/ads/meta";
import { fbConfigFromEnv } from "@/core/adapters/facebook";
import { AdsTabs } from "./parts";

type SP = Promise<Record<string, string | string[] | undefined>>;
const vnd = (n: number | string | null | undefined) => `${Math.round(Number(n ?? 0)).toLocaleString("vi-VN")} đ`;
const KIND: Record<string, string> = { create_campaign: "Tạo chiến dịch (tạm dừng)", enable: "Bật chạy", pause: "Tạm dừng", set_daily_budget: "Đổi ngân sách ngày", add_negative_keyword: "Thêm từ khóa phủ định" };
const STATUS: Record<string, { label: string; cls: string }> = {
  proposed: { label: "Chờ duyệt / chờ chạy", cls: "warn" }, approved: { label: "Đã duyệt, chờ chạy", cls: "info" }, executed: { label: "Đã làm", cls: "ok" },
  failed: { label: "Lỗi", cls: "bad" }, rejected: { label: "Bị từ chối", cls: "" }, blocked: { label: "Bị chặn", cls: "bad" },
};

/** V3.1 — Quảng cáo Google / Meta: trần ngân sách, chiến dịch, đề xuất và chuyển đổi. CEO 10/12/2026. */
export default async function AdsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("task.read");
  const d = await db(u, async (c) => {
    const caps = { google: await adCaps(c, "google"), meta: await adCaps(c, "meta") };
    const spent = { google: await monthSpend(c, "google"), meta: await monthSpend(c, "meta") };
    const integ = (await c.query("select last_sync_at, last_error from kmc.integrations where provider = 'google_ads'")).rows[0] as { last_sync_at: Date | null; last_error: string | null } | undefined;
    const conv = (await c.query("select value from kmc.org_settings where key = 'gads_conversion'")).rows[0]?.value as { resource?: string; created_at?: string; checked_at?: string; auto_tagging?: string; last_error?: string } | undefined;
    const camps = (await c.query(
      `select e.platform, e.external_id, e.name, e.status, (e.meta->>'daily_budget_vnd')::numeric daily, e.synced_at,
              coalesce(sum(d.spend_vnd),0) spend, coalesce(sum(d.clicks),0) clicks, coalesce(sum(d.impressions),0) impr, coalesce(sum(d.conversions),0) conv
         from kmc.ad_entities e left join kmc.ad_daily d on d.platform = e.platform and d.level = 'campaign' and d.external_id = e.external_id and d.date >= current_date - 30
        where e.level = 'campaign' group by 1,2,3,4,5,6 order by e.platform, e.status, e.name`)).rows as { platform: string; external_id: string; name: string; status: string; daily: string | null; synced_at: Date; spend: string; clicks: string; impr: string; conv: string }[];
    const leads = (await c.query(
      `select ad_platform, count(*)::int n, count(*) filter (where gads_conversion->>'status' = 'uploaded')::int up
         from kmc.leads where is_test = false and ad_platform is not null and created_at > now() - interval '30 days' group by 1`)).rows as { ad_platform: string; n: number; up: number }[];
    const actions = (await c.query(
      `select a.id, a.platform, a.kind, a.status, a.reason, a.error, a.created_at, a.executed_at, p.status ap_status, p.id ap_id
         from kmc.ad_actions a left join kmc.approvals p on p.id = a.approval_id order by a.created_at desc limit 12`)).rows as { id: string; platform: string; kind: string; status: string; reason: string; error: string | null; created_at: Date; executed_at: Date | null; ap_status: string | null; ap_id: string | null }[];
    // Bảng điều hành CEO: từ quảng cáo đến đơn hàng, 30 ngày, chỉ số liệu thật (Google Ads + CRM + sổ chi AI).
    const k = (await c.query(
      `with ad as (select coalesce(sum(spend_vnd),0) spend, coalesce(sum(clicks),0) clicks, coalesce(sum(impressions),0) impr, coalesce(sum(conversions),0) conv
                     from kmc.ad_daily where platform = 'google' and level = 'campaign' and date >= current_date - 30),
            l as (select count(*) n, count(*) filter (where stage in ('qualified','assigned','rfq','quoted','sample','negotiating','won')) q,
                         count(*) filter (where lead_type = 'rfq' or stage in ('rfq','quoted','sample','negotiating','won')) rfq, count(*) filter (where stage = 'won') won
                    from kmc.leads where not is_test and ad_platform = 'google' and created_at > now() - interval '30 days'),
            o as (select count(*) n, coalesce(sum(o.actual_revenue),0) rev from kmc.orders o join kmc.leads ld on ld.id = o.lead_id
                   where not ld.is_test and ld.ad_platform = 'google' and o.status = 'confirmed' and o.created_at > now() - interval '30 days'),
            ai as (select coalesce(sum(cost_vnd),0) cost from kmc.llm_calls where created_at >= date_trunc('month', now()))
       select ad.*, l.n leads, l.q qualified, l.rfq, l.won, o.n orders, o.rev, ai.cost ai_cost from ad, l, o, ai`).catch(() => ({ rows: [{}] }))).rows[0] as Record<string, string | number>;
    const kw = (await c.query("select text, avg_monthly_searches, high_bid_vnd, intent from kmc.keyword_ideas where relevant order by avg_monthly_searches desc nulls last limit 12").catch(() => ({ rows: [] }))).rows as { text: string; avg_monthly_searches: number | null; high_bid_vnd: string | null; intent: string }[];
    const kwLast = (await c.query("select value from kmc.org_settings where key = 'kw_research_last'")).rows[0]?.value as { at?: string; ideas?: number; relevant?: number; proposed?: number; error?: string | null } | undefined;
    const sub = (await c.query("select value from kmc.org_settings where key = 'meta_leadgen_subscribed'")).rows[0]?.value as { at?: string; app_webhook?: boolean } | undefined;
    return { caps, spent, integ, conv, camps, leads, actions, k, kw, kwLast, sub };
  });
  const isCeo = can(u.role, "budget.set");
  const plan = f120SearchPlan();
  const hasF120 = d.camps.some((c) => c.platform === "google" && c.name === plan.name) || d.actions.some((a) => a.kind === "create_campaign" && ["proposed", "approved"].includes(a.status));
  const lead = (p: string) => d.leads.find((l) => l.ad_platform === p);
  const meta = metaAdsConfigFromEnv();
  const fbPost = !!fbConfigFromEnv();
  const mplan = f120LeadAdsPlan();
  const lastMeta = d.actions.find((a) => a.platform === "meta" && a.kind === "create_campaign"); // mới nhất trước
  const metaRetry = lastMeta?.status === "failed";
  const hasMeta = !metaRetry && (d.camps.some((c) => c.platform === "meta" && c.name === mplan.name) || !!lastMeta);
  const secrets = { leads: !!process.env.META_APP_SECRET, verify: !!process.env.META_WEBHOOK_VERIFY_TOKEN || !!process.env.META_APP_SECRET };

  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Quảng cáo" sub="Google Ads và Meta: trần chi CEO đặt, chiến dịch, đề xuất chờ duyệt, chuyển đổi gửi về Google. Tăng chi luôn cần CEO duyệt; giảm chi KMC tự làm." />
      <AdsTabs active="/ads" />

      <div className="kpis card">
        <div><span className="muted">Google — chi tháng này</span><b>{vnd(d.spent.google)}</b><span className="muted">trần {vnd(d.caps.google.month)} · {vnd(d.caps.google.day)}/ngày</span></div>
        <div><span className="muted">Meta — chi tháng này</span><b>{vnd(d.spent.meta)}</b><span className="muted">trần {vnd(d.caps.meta.month)} · {vnd(d.caps.meta.day)}/ngày</span></div>
        <div><span className="muted">Lead từ Google (30 ngày)</span><b>{lead("google")?.n ?? 0}</b><span className="muted">{lead("google")?.up ?? 0} đã gửi về Google</span></div>
        <div><span className="muted">Lead từ Meta (30 ngày)</span><b>{lead("meta")?.n ?? 0}</b></div>
      </div>

      <section className="card">
        <h3>Từ quảng cáo đến đơn hàng — Google, 30 ngày</h3>
        {(() => {
          const n = (x: unknown) => Number(x ?? 0);
          const spend = n(d.k.spend), clicks = n(d.k.clicks), impr = n(d.k.impr), q = n(d.k.qualified), rev = n(d.k.rev);
          const pct = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%` : "—");
          const per = (a: number, b: number) => (b > 0 ? vnd(a / b) : "—");
          const rows: [string, string][] = [
            ["Chi quảng cáo", vnd(spend)], ["Lượt bấm / hiển thị", `${clicks.toLocaleString("vi-VN")} / ${impr.toLocaleString("vi-VN")}`],
            ["CTR (mục tiêu ≥ 7%)", pct(clicks, impr)], ["CPC", per(spend, clicks)],
            ["Lead (CRM) / đủ điều kiện", `${n(d.k.leads)} / ${q}`], ["Tỷ lệ lead đủ điều kiện (mục tiêu ≥ 60%)", pct(q, n(d.k.leads))],
            ["Chuyển đổi lead / lượt bấm (mục tiêu ≥ 5%)", pct(n(d.k.leads), clicks)], ["Chi / lead đủ điều kiện (mục tiêu ≤ 150.000 đ)", per(spend, q)],
            ["Yêu cầu báo giá", String(n(d.k.rfq))], ["Đơn hàng / doanh thu", `${n(d.k.orders)} / ${vnd(rev)}`],
            ["CPA (chi / đơn)", per(spend, n(d.k.orders))], ["ROAS", spend > 0 ? (rev / spend).toLocaleString("vi-VN", { maximumFractionDigits: 2 }) : "—"],
            ["Chi phí AI vận hành tháng này", vnd(d.k.ai_cost)],
          ];
          return <table className="table"><tbody>{rows.map(([a, b]) => <tr key={a}><td>{a}</td><td><b>{b}</b></td></tr>)}</tbody></table>;
        })()}
        <p className="muted">Số liệu đồng bộ từ Google Ads mỗi giờ và từ CRM. Chưa có chiến dịch chạy thì để trống, không ước tính.</p>
      </section>

      <section className="card">
        <h3>Từ khóa thật (Google Keyword Planner)</h3>
        <p className="muted">{d.kwLast?.at ? <>Lần nghiên cứu gần nhất <When d={new Date(d.kwLast.at)} />: {d.kwLast.ideas ?? 0} ý tưởng, {d.kwLast.relevant ?? 0} đúng sản phẩm, {d.kwLast.proposed ?? 0} phiếu chiến dịch. {d.kwLast.error && <>Lỗi: {d.kwLast.error}</>}</> : "Chưa chạy (tự chạy 7 ngày/lần khi Google Ads API đã kết nối)."}</p>
        {d.kw.length ? <table className="table"><thead><tr><th>Từ khóa</th><th>Lượt tìm/tháng</th><th>Giá đầu trang (cao)</th><th>Nhóm</th></tr></thead>
          <tbody>{d.kw.map((r) => <tr key={r.text}><td>{r.text}</td><td>{r.avg_monthly_searches ?? "—"}</td><td>{r.high_bid_vnd ? vnd(r.high_bid_vnd) : "—"}</td><td>{r.intent}</td></tr>)}</tbody></table> : <Empty>Chưa có dữ liệu từ khóa.</Empty>}
      </section>

      <section className="card">
        <h3>Kết nối Google Ads</h3>
        <ul className="list">
          <li>Đồng bộ số liệu: {d.integ?.last_sync_at ? <>lần cuối <When d={d.integ.last_sync_at} /></> : "chưa"} {d.integ?.last_error && <span className="muted">· {d.integ.last_error}</span>}</li>
          <li>Chuyển đổi “{CONV_NAME}”: {d.conv?.resource ? <span className="chip ok">đã có</span> : <span className="chip warn">tạo ở nhịp quảng cáo kế tiếp</span>}
            {d.conv?.auto_tagging === "turned_on" && <span className="muted"> · KMC đã bật tự động gắn thẻ (gclid)</span>}
            {d.conv?.last_error && <div className="muted">Lỗi gần nhất: {d.conv.last_error}</div>}
            <div className="muted">Mỗi lead thật vào CRM có mã nhấp Google (gclid) → KMC gửi 1 chuyển đổi về Google Ads, 30 phút/lần. Lead thử không gửi.</div>
          </li>
        </ul>
      </section>

      <section className="card">
        <h3>Chiến dịch</h3>
        {d.camps.length === 0 ? <Empty>Chưa có chiến dịch nào trên tài khoản</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Chiến dịch</th><th>Trạng thái</th><th>Ngân sách/ngày</th><th>30 ngày: chi · bấm · chuyển đổi</th><th></th></tr></thead>
            <tbody>{d.camps.map((c) => (
              <tr key={`${c.platform}${c.external_id}`}>
                <td>{c.platform === "google" ? "Google" : "Meta"} · {c.name}</td>
                <td><span className={`chip ${["ENABLED", "ACTIVE"].includes(c.status) ? "ok" : ""}`}>{["ENABLED", "ACTIVE"].includes(c.status) ? "Đang chạy" : c.status === "PAUSED" ? "Tạm dừng" : c.status}</span></td>
                <td>{c.daily ? vnd(c.daily) : "—"}</td>
                <td>{vnd(c.spend)} · {Number(c.clicks)} · {Number(c.conv)}</td>
                <td>{isCeo && (["ENABLED", "ACTIVE"].includes(c.status)
                  ? <form action={pauseCampaignAction}><input type="hidden" name="platform" value={c.platform} /><input type="hidden" name="id" value={c.external_id} /><button className="btn small">Tạm dừng</button></form>
                  : c.status === "PAUSED" ? <form action={proposeEnableAction}><input type="hidden" name="platform" value={c.platform} /><input type="hidden" name="id" value={c.external_id} /><button className="btn small primary">Đề nghị bật chạy</button></form> : null)}
                  {isCeo && c.platform === "google" && <form action={proposeBudgetAction} className="row" style={{ gap: 4, marginTop: 4 }}><input type="hidden" name="id" value={c.external_id} /><input name="daily" type="number" min={10000} step={1000} defaultValue={Math.round(Number(c.daily ?? 0)) || 33000} style={{ width: 110 }} aria-label="Ngân sách ngày mới (đ)" /><button className="btn small">Đổi ngân sách</button></form>}</td>
              </tr>))}
            </tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h3>Chiến dịch Google Search — cáp tín hiệu PCCC F120</h3>
        <p className="muted">Nội dung lấy từ thư viện quảng cáo đã duyệt. Trang đích: <a href={plan.finalUrl} target="_blank" rel="noopener">{plan.finalUrl}</a>. Chỉ Google Search, Việt Nam, tiếng Việt. Tạo ở trạng thái <b>tạm dừng</b>; bật chạy là một phiếu duyệt riêng.</p>
        <details>
          <summary>Xem {plan.adGroups.length} nhóm quảng cáo, từ khóa, tiêu đề, mô tả</summary>
          {plan.adGroups.map((g) => (
            <div key={g.name} style={{ marginTop: 8 }}>
              <b>{g.name}</b>
              <div className="muted">Từ khóa: {g.keywords.map((k) => `“${k.text}”`).join(", ")}</div>
              <div className="muted">Tiêu đề: {g.headlines.join(" · ")}</div>
              <div className="muted">Mô tả: {g.descriptions.join(" · ")}</div>
            </div>
          ))}
          <div className="muted" style={{ marginTop: 8 }}>Từ khóa phủ định: {plan.negatives.join(", ")}</div>
        </details>
        {isCeo && !hasF120 && (
          <form action={proposeF120SearchAction} className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginTop: 10 }}>
            <label>Ngân sách ngày (đ)<input name="daily" type="number" min={10000} max={d.caps.google.day ?? undefined} step={1000} defaultValue={Math.min(F120_DEFAULTS.dailyBudgetVnd, d.caps.google.day ?? F120_DEFAULTS.dailyBudgetVnd)} /></label>
            <label>Giá tối đa mỗi lượt bấm (đ)<input name="cpc" type="number" min={500} step={500} defaultValue={F120_DEFAULTS.maxCpcVnd} /></label>
            <button className="btn primary">Kiểm tra với Google và gửi duyệt</button>
          </form>
        )}
        {hasF120 && <p className="muted">Chiến dịch này đã được đề xuất hoặc đã có trên tài khoản.</p>}
      </section>

      <section className="card">
        <h3>Facebook — kết nối</h3>
        <ul className="list">
          <li>Đọc tài khoản quảng cáo: {meta ? <span className="chip ok">có</span> : <span className="chip bad">chưa</span>} · Tạo/bật quảng cáo (META_ADS_TOKEN): {meta?.canWrite ? <span className="chip ok">có</span> : <span className="chip warn">chưa có mã</span>}</li>
          <li>Đăng bài trang Kavix Việt Nam (FB_ACCESS_TOKEN): {fbPost ? <span className="chip ok">có</span> : <span className="chip warn">chưa có mã</span>}</li>
          <li>Nhận lead Facebook về CRM: App Secret {secrets.leads ? <span className="chip ok">có</span> : <span className="chip warn">chưa</span>} · mã xác minh webhook {secrets.verify ? <span className="chip ok">có</span> : <span className="chip warn">chưa</span>} · webhook + đăng ký trang {d.sub?.app_webhook ? <span className="chip ok">đã đăng ký <When d={d.sub.at} /></span> : <span className="chip warn">chưa</span>}
            {can(u.role, "integration.manage") && meta && secrets.leads && !d.sub?.app_webhook && <form action={subscribeLeadgenAction} style={{ display: "inline", marginLeft: 8 }}><button className="btn small">Đăng ký nhận lead</button></form>}
          </li>
        </ul>
      </section>

      <section className="card">
        <h3>Chiến dịch Facebook Lead Ads — cáp tín hiệu PCCC F120 (nhà thầu PCCC, M&amp;E)</h3>
        <p className="muted">Khách bấm quảng cáo → điền form ngay trên Facebook ({mplan.form.questions.length} ô) → lead vào thẳng CRM, chia Sales, hạn gọi lại. Ảnh thật nhà máy BMT. Bảng tin Facebook, Việt Nam, {mplan.ageMin}–{mplan.ageMax} tuổi. Tạo ở trạng thái <b>tạm dừng</b>; bật chạy là một phiếu duyệt riêng.</p>
        <details>
          <summary>Xem form và {mplan.ads.length} mẫu quảng cáo</summary>
          <div className="muted" style={{ marginTop: 6 }}>Form: {mplan.form.questions.map((q) => q.label ?? ({ FULL_NAME: "Họ tên", PHONE: "Số điện thoại", COMPANY_NAME: "Công ty", CITY: "Tỉnh", EMAIL: "Email", CUSTOM: "" } as Record<string, string>)[q.type]).join(" · ")}. Cảm ơn: “{mplan.form.thankYouBody}”</div>
          {mplan.ads.map((a) => (
            <div key={a.name} style={{ marginTop: 8 }}>
              <b>{a.name}</b> — <a href={a.imageUrl} target="_blank" rel="noopener">ảnh</a>
              <div className="muted">Tiêu đề: {a.headline} · Mô tả: {a.description}</div>
              <p style={{ whiteSpace: "pre-line", margin: "4px 0" }}>{a.message}</p>
            </div>
          ))}
        </details>
        {isCeo && !hasMeta && (
          <form action={proposeMetaLeadAdsAction} className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end", marginTop: 10 }}>
            <label>Ngân sách ngày (đ)<input name="daily" type="number" min={10000} max={d.caps.meta.day ?? undefined} step={1000} defaultValue={Math.min(META_F120_DEFAULTS.dailyBudgetVnd, d.caps.meta.day ?? META_F120_DEFAULTS.dailyBudgetVnd)} /></label>
            <button className="btn primary" disabled={!meta?.canWrite}>{metaRetry ? "Gửi duyệt lại (dùng lại phần đã tạo)" : "Gửi duyệt"}</button>
            {metaRetry && lastMeta?.error && <span className="muted">Lần trước: {lastMeta.error.replace(/\. Đã tạo:.*$/, "")}</span>}
            {!meta?.canWrite && <span className="muted">Cần mã META_ADS_TOKEN trên máy chủ trước</span>}
          </form>
        )}
        {hasMeta && <p className="muted">Chiến dịch này đã được đề xuất hoặc đã có trên tài khoản.</p>}
      </section>

      <section className="card">
        <h3>Đề xuất thay đổi gần đây</h3>
        {d.actions.length === 0 ? <Empty>Chưa có đề xuất nào</Empty> : (
          <ul className="list">{d.actions.map((a) => {
            const st = a.status === "proposed" && a.ap_status === "approved" ? STATUS.approved : STATUS[a.status] ?? { label: a.status, cls: "" };
            return (
              <li key={a.id}>
                <div className="row between" style={{ gap: 8 }}>
                  <span className="item-title">{a.platform === "google" ? "Google" : "Meta"} — {KIND[a.kind] ?? a.kind}</span>
                  <span className={`chip ${st.cls}`}>{st.label}</span>
                </div>
                <div className="muted"><When d={a.created_at} />{a.executed_at && <> · làm <When d={a.executed_at} /></>} · {a.reason}</div>
                {a.error && <div className="muted">Lỗi: {a.error}</div>}
                {a.ap_id && a.ap_status === "pending" && <Link href="/approvals">Duyệt ở mục Phê duyệt →</Link>}
              </li>
            );
          })}</ul>
        )}
      </section>
    </>
  );
}
