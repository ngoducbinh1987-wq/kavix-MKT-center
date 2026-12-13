/* KMC V3.1 — Lead-to-Deal + Ads engine. Postgres thật; Google Ads / Meta là máy chủ giả (không gọi ra ngoài, không chi tiền). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createHmac } from "node:crypto";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, asDefiner } from "./helpers";
import { classifyLead, slaMinutes } from "@/v31/leads/classify";
import { remindOverdueLeads } from "@/v31/leads/sla";
import { ingestInboundLead, changeLeadStage, InboundLeadSchema } from "@/core/leads";
import { opCreateSearchCampaign, opNegativeKeyword, gadsSearch, gadsConfigFromEnv, gadsMissing, Q, type SearchCampaignPlan } from "@/v31/ads/google";
import { verifyMetaSignature, metaLeadCount, metaLeadToInbound, metaCreateLeadAdsCampaign, validateLeadAdsPlan } from "@/v31/ads/meta";
import { pullMeta, rollup } from "@/v31/ads/sync";
import { proposeAdAction, runAdAction, overspendPauses, campaignDailyBudget } from "@/v31/ads/guard";
import { f120LeadAdsPlan } from "@/v31/ads/meta_library";
import { findWaste } from "@/v31/ads/waste";
import { adsCycle } from "@/v31/ads/runner";
import { f120SearchPlan, planSummary } from "@/v31/ads/library";
import { buildClickConversions, gadsDateTime, rowErrors, uploadLeadConversions } from "@/v31/ads/conversions";

let org = "", ceo = "", sales = "";
const db = <T,>(f: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ orgId: org, actor: "system:test", role: "kmc_worker" }, f);
const lead = (over: Record<string, unknown>) => InboundLeadSchema.parse({ event_id: `ev-${Math.random().toString(36).slice(2, 10)}`, form: "contact", consent: true, ...over });
const budget = (scope: string, limit: number) => asDefiner((c) => c.query(
  "insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,$2,$3,'2026-12-01','ceo:test')", [org, scope, limit]));
const approve = (id: string) => asDefiner((c) => c.query("update kmc.approvals set status = 'approved', approver_id = $2, decided_at = now() where id = $1", [id, ceo]));

beforeAll(async () => {
  org = await resetDb();
  ceo = await makeUser(org, "ceo@v31.test", "ceo", { salesLead: true });
  sales = await makeUser(org, "sales@v31.test", "sales", { provinces: ["Hà Nội"] });
});
afterAll(async () => { await closePool(); });

describe("Lead-to-Deal: phân loại bằng luật", () => {
  it("nhà thầu xin báo giá có số lượng → Gấp; đại lý → Quan tâm; mã nhấp Google/Meta", () => {
    const a = classifyLead({ form: "rfq", need: "Nhà thầu PCCC cần báo giá 2000m cáp tín hiệu chống cháy cho dự án chung cư", utm: { gclid: "Cj0KCQiA_abc123", utm_campaign: "pccc-search", utm_id: "123456" } });
    expect(a).toMatchObject({ segment: "nha_thau", priority: "hot", ad_platform: "google", ad_campaign_external_id: "123456", utm_campaign: "pccc-search" });
    expect(a.click_ids).toEqual({ gclid: "Cj0KCQiA_abc123" });
    const b = classifyLead({ form: "dealer_application", need: "Cửa hàng điện muốn làm đại lý", page_url: "https://kavix.vn/dai-ly/?fbclid=IwAR0xyz987" });
    expect(b).toMatchObject({ segment: "dai_ly", priority: "warm", ad_platform: "meta" });
    expect(classifyLead({ form: "dealer_application", need: "Công ty là nhà phân phối vật tư điện miền Bắc" }).segment).toBe("npp");
    expect(classifyLead({ form: "contact", need: "Xin chào" })).toMatchObject({ segment: "khac", priority: "cold", ad_platform: null });
    // mã nhấp chứa ký tự lạ bị bỏ (không đưa rác vào CRM)
    expect(classifyLead({ form: "contact", utm: { gclid: "<script>" } }).click_ids).toEqual({});
    expect(slaMinutes("hot", null)).toBe(15);
    expect(slaMinutes("hot", { priority_minutes: { hot: 30 } })).toBe(30);
    expect(slaMinutes("hot", { priority_minutes: { hot: 1 } })).toBe(15);
  });

  it("Messenger → CRM: hội thoại thành lead một lần; số điện thoại nhắn sau được bổ sung; mốc đồng bộ ghi lại", async () => {
    const { syncMetaInbox } = await import("@/v31/ads/meta_inbox");
    const cfgM = { token: "t", adAccountId: "1", pageId: "555", pageToken: "pt", canWrite: false };
    const conv = (msgs: string[]) => ({ id: "t_inbox1", updated_time: new Date().toISOString(), participants: { data: [{ id: "555", name: "Kavix" }, { id: "u9", name: "Chị Lan" }] },
      messages: { data: msgs.map((m, i) => ({ id: `m${i}`, message: m, created_time: new Date(Date.now() - (9 - i) * 1000).toISOString(), from: { id: "u9" } })) } });
    const fk = (msgs: string[]) => (async () => Response.json({ data: [conv(msgs)] })) as unknown as typeof fetch;
    const r1 = await db((c) => syncMetaInbox(c, org, cfgM, new Date(), fk(["Cho em hỏi giá cáp chống cháy"])));
    expect(r1).toMatchObject({ conversations: 1, created: 1 });
    const r2 = await db((c) => syncMetaInbox(c, org, cfgM, new Date(), fk(["Cho em hỏi giá cáp chống cháy", "Số em 0904 111 222"])));
    expect(r2).toMatchObject({ created: 0, skipped: 1 });
    const [l] = await q<{ contact_name: string; contact_phone: string; source: string }>(org, "select contact_name, contact_phone, source from kmc.leads where external_event_id = 'meta_msg:t_inbox1'");
    expect(l).toEqual({ contact_name: "Chị Lan", contact_phone: "0904111222", source: "meta_messenger" });
    const [st] = await q<{ v: { created: number; last_error: null } }>(org, "select value v from kmc.org_settings where key = 'meta_inbox'");
    expect(st.v).toMatchObject({ created: 0, last_error: null });
  });

  it("lead vào CRM: chia Sales đúng tỉnh, hạn liên hệ theo ưu tiên, nhắc quá hạn 3 lần rồi dừng; liên hệ xong thì hết nhắc", async () => {
    const r = await db((c) => ingestInboundLead(c, org, "website_form", "h1", lead({ form: "rfq", province: "Hà Nội", phone: "0912345678", need: "Báo giá gấp 500 m cáp báo cháy", utm: { fbclid: "IwAR0abcdef" } })));
    const [l] = await q<{ segment: string; priority: string; ad_platform: string; sales_owner: string; mins: number; handoff: boolean }>(org,
      "select segment, priority, ad_platform, sales_owner, round(extract(epoch from sla_due_at - created_at)/60)::int mins, handoff_at is not null handoff from kmc.leads where id = $1", [r.leadId]);
    expect(l).toMatchObject({ priority: "hot", ad_platform: "meta", sales_owner: sales, mins: 15, handoff: true });
    const n1 = await q<{ title: string }>(org, "select title from kmc.notifications where user_id = $1 and kind = 'lead_assigned'", [sales]);
    expect(n1[0].title).toMatch(/^\[Gấp\] Lead mới/);
    const t0 = Date.now();
    const at = (m: number) => new Date(t0 + m * 60_000);
    expect(await db((c) => remindOverdueLeads(c, org, at(10)))).toBe(0);
    expect(await db((c) => remindOverdueLeads(c, org, at(16)))).toBe(1);    // lần 1: Sales
    expect(await db((c) => remindOverdueLeads(c, org, at(20)))).toBe(0);    // chưa tới lần 2
    expect(await db((c) => remindOverdueLeads(c, org, at(31)))).toBe(1);    // lần 2: Sales + CEO
    expect(await db((c) => remindOverdueLeads(c, org, at(46)))).toBe(1);    // lần 3: CEO
    expect(await db((c) => remindOverdueLeads(c, org, at(300)))).toBe(0);   // dừng
    const sla = await q<{ user_id: string }>(org, "select user_id from kmc.notifications where dedupe_key like $1", [`lead:${r.leadId}:sla:%`]);
    expect(sla.filter((x) => x.user_id === sales)).toHaveLength(2);
    expect(sla.filter((x) => x.user_id === ceo)).toHaveLength(2);
    await db((c) => changeLeadStage(c, { userId: sales, role: "sales", orgId: org }, r.leadId!, "qualifying", "Đã gọi"));
    const [f] = await q<{ ok: boolean }>(org, "select first_contact_at is not null ok from kmc.leads where id = $1", [r.leadId]);
    expect(f.ok).toBe(true);
  });
});

describe("Google Ads: dựng lệnh đúng chuẩn, chiến dịch mới luôn tạm dừng", () => {
  const plan: SearchCampaignPlan = {
    name: "KAVIX — Cáp tín hiệu PCCC — Search", dailyBudgetVnd: 300_000, maxCpcVnd: 8_000, finalUrl: "https://kavix.vn/cap-tin-hieu-pccc/",
    geoTargetConstants: ["geoTargetConstants/2704"], languageConstants: ["languageConstants/1040"], negatives: ["tuyển dụng", "miễn phí"],
    adGroups: [{ name: "Cáp tín hiệu PCCC", keywords: [{ text: "cáp tín hiệu chống cháy", match: "PHRASE" }], headlines: ["Cáp Tín Hiệu PCCC KAVIX", "Báo Giá Trong Ngày", "Nhà Máy BMT Sản Xuất"], descriptions: ["Cáp tín hiệu chống cháy cho hệ thống báo cháy. Gửi yêu cầu để nhận báo giá.", "Hồ sơ kỹ thuật đầy đủ."] }],
  };
  it("một lô nguyên khối: ngân sách → chiến dịch PAUSED → tiêu chí → nhóm → từ khóa → quảng cáo", () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- cấu trúc lệnh Google Ads lồng sâu, chỉ dùng trong test
    const ops = opCreateSearchCampaign({ customerId: "7874830498" }, plan) as Record<string, any>[];
    expect(ops[1].campaignOperation.create).toMatchObject({ status: "PAUSED", advertisingChannelType: "SEARCH", networkSettings: { targetContentNetwork: false } });
    expect(ops[0].campaignBudgetOperation.create.amountMicros).toBe("300000000000");
    expect(ops.filter((o) => o.campaignCriterionOperation?.create?.negative)).toHaveLength(2);
    expect(ops.at(-1)!.adGroupAdOperation.create.ad.finalUrls).toEqual(["https://kavix.vn/cap-tin-hieu-pccc/"]);
  });
  it("chặn: trang đích ngoài kavix.vn, tiêu đề > 30 ký tự, phủ định rỗng", () => {
    expect(() => opCreateSearchCampaign({ customerId: "1" }, { ...plan, finalUrl: "https://evil.example/" })).toThrow(/kavix\.vn/);
    expect(() => opCreateSearchCampaign({ customerId: "1" }, { ...plan, adGroups: [{ ...plan.adGroups[0], headlines: ["x".repeat(31), "a", "b"] }] })).toThrow(/30 ký tự/);
    expect(() => opNegativeKeyword({ customerId: "1" }, "123", " ")).toThrow();
  });
  it("đọc GAQL tự lật trang, gửi developer-token", async () => {
    const seen: Record<string, string>[] = [];
    const f = (async (url: string, init: RequestInit) => {
      if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "at", expires_in: 3600 }));
      seen.push(init.headers as Record<string, string>);
      const b = JSON.parse(String(init.body));
      return new Response(JSON.stringify(b.pageToken ? { results: [{ n: 2 }] } : { results: [{ n: 1 }], nextPageToken: "p2" }));
    }) as unknown as typeof fetch;
    const rows = await gadsSearch({ developerToken: "dev", clientId: "c", clientSecret: "s", refreshToken: "r", customerId: "7874830498", loginCustomerId: null }, "SELECT x", f);
    expect(rows).toEqual([{ n: 1 }, { n: 2 }]);
    expect(seen[0]["developer-token"]).toBe("dev");
  });
  it("từ 09/09/2026 không cần developer token: dùng tài khoản dịch vụ GOOGLE_SA_JSON, mặc định tài khoản KAVIX 787-483-0498", async () => {
    const { generateKeyPairSync } = await import("node:crypto");
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const env = { GOOGLE_SA_JSON: JSON.stringify({ client_email: "kmc-reader@kavix-mkt-center.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() }) };
    expect(gadsMissing({})).toHaveLength(1);
    expect(gadsMissing(env)).toEqual([]);
    const cfg = gadsConfigFromEnv(env)!;
    expect(cfg.customerId).toBe("7874830498");
    const seen: { url: string; headers?: Record<string, string>; body?: string }[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      seen.push({ url: String(url), headers: init.headers as Record<string, string>, body: String(init.body) });
      if (String(url).includes("oauth2")) return new Response(JSON.stringify({ access_token: "sa-at", expires_in: 3600 }));
      return new Response(JSON.stringify({ results: [{ customer: { id: "7874830498" } }] }));
    }) as unknown as typeof fetch;
    try {
      const rows = await gadsSearch(cfg, Q.account, globalThis.fetch);
      expect(rows).toHaveLength(1);
    } finally { globalThis.fetch = orig; }
    const tok = seen.find((x) => x.url.includes("oauth2"))!;
    const jwt = new URLSearchParams(tok.body).get("assertion")!;
    expect(JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()).scope).toBe("https://www.googleapis.com/auth/adwords");
    const api = seen.find((x) => x.url.includes("googleads.googleapis.com"))!;
    expect(api.url).toContain("/customers/7874830498/");
    expect(api.headers!.Authorization).toBe("Bearer sa-at");
    expect(api.headers!["developer-token"]).toBeUndefined();
  });
});

describe("Cổng an toàn quảng cáo: duyệt + trần cứng + kill switch", () => {
  const exec = async () => ({ ok: true });
  it("tăng chi: chờ duyệt → chưa có trần thì chặn → có trần thì chạy → vượt trần ngày thì chặn; giảm chi chạy ngay", async () => {
    await asDefiner((c) => c.query("insert into kmc.ad_entities (org_id, platform, level, external_id, campaign_external_id, name, status, meta) values ($1,'google','campaign','111','111','A','ENABLED','{\"daily_budget_vnd\":200000}'),($1,'google','campaign','222','222','B','PAUSED','{\"daily_budget_vnd\":150000}')", [org]));
    const p1 = await db((c) => proposeAdAction(c, org, { platform: "google", kind: "enable", target: "222", reason: "Bật chiến dịch B sau khi CEO duyệt", by: "agent:P3" }));
    expect(p1.approvalId).toBeTruthy();
    expect(await db((c) => runAdAction(c, org, p1.id, exec))).toMatchObject({ done: false, code: "APPROVAL_REQUIRED" });
    await approve(p1.approvalId!);
    expect(await db((c) => runAdAction(c, org, p1.id, exec))).toMatchObject({ done: false, code: "NO_BUDGET" });
    // đề xuất y hệt khi bản cũ còn mở → dùng lại, không tạo phiếu duyệt thứ hai
    expect(await db((c) => proposeAdAction(c, org, { platform: "google", kind: "enable", target: "222", reason: "Bật lại", by: "agent:P3" }))).toMatchObject({ id: p1.id, duplicate: true });
    await budget("ads:google:day", 300_000); await budget("ads:google:month", 9_000_000);
    expect(await db((c) => runAdAction(c, org, p1.id, exec))).toMatchObject({ done: false, code: "DAY_CAP" }); // 200k + 150k > 300k, vẫn chờ
    await asDefiner((c) => c.query("update kmc.budgets set limit_amount = 400000 where scope = 'ads:google:day'"));
    const p3 = p1;
    expect(await db((c) => runAdAction(c, org, p3.id, exec))).toMatchObject({ done: true });
    const [ap] = await q<{ status: string }>(org, "select status from kmc.approvals where id = $1", [p3.approvalId]);
    expect(ap.status).toBe("used");
    // kill switch quảng cáo: chặn tăng chi, vẫn cho tạm dừng
    await asDefiner((c) => c.query("update kmc.control_flags set active = true, reason = 'test' where org_id = $1 and scope = 'ads'", [org]));
    const p4 = await db((c) => proposeAdAction(c, org, { platform: "google", kind: "set_daily_budget", target: "111", dailyBudgetVnd: 100_000, payload: { budget_id: "9" }, reason: "Giảm ngân sách A", by: "agent:P1" }));
    await approve(p4.approvalId!);
    expect(await db((c) => runAdAction(c, org, p4.id, exec))).toMatchObject({ done: false, code: "KILL_SWITCH" });
    const p5 = await db((c) => proposeAdAction(c, org, { platform: "google", kind: "pause", target: "111", reason: "Tạm dừng A", by: "agent:P7" }));
    expect(p5.approvalId).toBeNull();
    expect(await db((c) => runAdAction(c, org, p5.id, exec))).toMatchObject({ done: true });
    await asDefiner((c) => c.query("update kmc.control_flags set active = false where org_id = $1 and scope = 'ads'", [org]));
    // sửa nội dung sau khi duyệt → không chạy
    const p6 = await db((c) => proposeAdAction(c, org, { platform: "google", kind: "enable", target: "111", reason: "Bật lại A", by: "agent:P1" }));
    await approve(p6.approvalId!);
    await asDefiner((c) => c.query("update kmc.ad_actions set payload = '{\"x\":1}' where id = $1", [p6.id]));
    expect(await db((c) => runAdAction(c, org, p6.id, exec))).toMatchObject({ done: false, code: "HASH_MISMATCH" });
  });
  it("chi tháng chạm trần → tự đề xuất tạm dừng mọi chiến dịch đang chạy; vòng quảng cáo thực hiện ngay", async () => {
    await asDefiner((c) => c.query("insert into kmc.ad_daily (org_id, platform, level, external_id, date, spend_vnd) values ($1,'google','campaign','222','2026-12-05',9100000)", [org]));
    const ids = await db((c) => overspendPauses(c, org, "google", new Date("2026-12-10T05:00:00Z")));
    expect(ids).toHaveLength(1); // chỉ A đang ở trạng thái chạy theo lần đồng bộ gần nhất
    const calls: string[] = [];
    const r = await adsCycle(org, { now: new Date("2026-12-10T05:00:00Z"), sync: false, exec: async (a) => { calls.push(`${a.kind}:${a.target_external_id}`); return {}; } });
    expect(calls).toContain("pause:111");
    expect(calls.some((x) => x.startsWith("enable") || x.startsWith("set_daily_budget"))).toBe(false); // chạm trần tháng: không tăng chi
    expect(r.executed).toBeGreaterThanOrEqual(1);
  });
});

describe("Luật chi lãng phí (theo lead thật)", () => {
  it("phủ định cụm tìm kiếm lạc đề, chỉ xem lại cụm có từ sản phẩm, tạm dừng quảng cáo Meta; không đụng cái có lead", () => {
    const base = { campaign: "111", conversions: 0, platformLeads: 0, crmLeads: 0, targetCpl: null };
    const f = findWaste([
      { ...base, platform: "google", level: "search_term", id: "a", name: "tuyển dụng thợ điện", spend: 350_000 },
      { ...base, platform: "google", level: "search_term", id: "b", name: "cáp chống cháy giá rẻ", spend: 350_000 },
      { ...base, platform: "meta", level: "ad", id: "c", name: "QC 1", spend: 400_000 },
      { ...base, platform: "meta", level: "ad", id: "d", name: "QC 2", spend: 900_000, crmLeads: 1 },
      { ...base, platform: "google", level: "search_term", id: "e", name: "xyz", spend: 100_000 },
      { ...base, platform: "meta", level: "ad", id: "g", name: "QC 3", spend: 400_000, targetCpl: 200_000 },
    ]);
    expect(f.map((x) => `${x.row.id}:${x.action}`)).toEqual(["a:add_negative_keyword", "b:review", "c:pause"]);
  });
});

describe("Meta: Lead Ads và đồng bộ", () => {
  it("chữ ký webhook đúng/sai; lead đổi đúng sang CRM, email sai bị bỏ", () => {
    process.env.META_APP_SECRET = "sec";
    const raw = '{"a":1}';
    expect(verifyMetaSignature(raw, "sha256=" + createHmac("sha256", "sec").update(raw).digest("hex"))).toBe(true);
    expect(verifyMetaSignature(raw, "sha256=00")).toBe(false);
    const x = metaLeadToInbound({ id: "9001", created_time: "2026-12-10T01:00:00+0000", campaign_id: "777", field_data: [
      { name: "full_name", values: ["Anh Tuấn"] }, { name: "phone_number", values: ["0912000111"] }, { name: "email", values: ["không phải email"] },
      { name: "ban_la", values: ["Đại lý"] }, { name: "tinh_thanh", values: ["Bắc Ninh"] }] });
    expect(InboundLeadSchema.parse(x)).toMatchObject({ event_id: "meta_lead:9001", form: "dealer_application", email: null, utm: { utm_source: "facebook", utm_id: "777" } });
  });
  it("đồng bộ Meta: mức quảng cáo → gộp nhóm và chiến dịch theo ngày; từ chối tài khoản không phải VND", async () => {
    const cfg = { token: "t", adAccountId: "1439239198376791", pageId: null, pageToken: null, canWrite: false };
    const mk = (currency: string) => (async (url: URL | string) => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/campaigns")) return new Response(JSON.stringify({ data: [{ id: "c1", name: "C", effective_status: "ACTIVE", daily_budget: "200000" }] }));
      if (u.pathname.endsWith("/adsets")) return new Response(JSON.stringify({ data: [{ id: "s1", name: "S", effective_status: "ACTIVE", campaign_id: "c1" }] }));
      if (u.pathname.endsWith("/insights")) return new Response(JSON.stringify({ data: [
        { date_start: "2026-12-09", ad_id: "a1", ad_name: "A1", adset_id: "s1", campaign_id: "c1", spend: "100", clicks: "2", actions: [{ action_type: "lead", value: "1" }, { action_type: "onsite_conversion.lead_grouped", value: "1" }] },
        { date_start: "2026-12-09", ad_id: "a2", ad_name: "A2", adset_id: "s1", campaign_id: "c1", spend: "50", clicks: "1" }] }));
      return new Response(JSON.stringify({ currency }));
    }) as unknown as typeof fetch;
    const r = await pullMeta(cfg, "2026-12-01", "2026-12-10", mk("VND"));
    const camp = r.rows.find((x) => x.level === "campaign")!;
    expect(camp).toMatchObject({ id: "c1", spend: 150, clicks: 3, leads: 1 });
    expect(r.ents.find((e) => e.level === "campaign")!.meta).toMatchObject({ daily_budget_vnd: 200000 });
    await expect(pullMeta(cfg, "2026-12-01", "2026-12-10", mk("USD"))).rejects.toThrow(/VND/);
    expect(rollup([], () => "x", "campaign")).toEqual([]);
    expect(metaLeadCount([{ action_type: "onsite_conversion.lead_grouped", value: "2" }, { action_type: "offsite_conversion.fb_pixel_lead", value: "1" }])).toBe(2);
    expect(metaLeadCount(undefined)).toBe(0);
  });
});

describe("Chiến dịch F120 từ thư viện + chuyển đổi Gửi form (CEO 10/12 22:47)", () => {
  it("kế hoạch F120: trỏ trang đích báo giá, không còn nhóm Đại lý, qua kiểm tra độ dài, có đuôi UTM", () => {
    const p = f120SearchPlan({ dailyBudgetVnd: 33_000, maxCpcVnd: 6_000 });
    expect(p.finalUrl).toBe("https://kavix.vn/bao-gia-cap-tin-hieu-chong-chay/");
    expect(p.adGroups.map((g) => g.name).join(" ")).not.toMatch(/Đại lý/i);
    expect(p.finalUrlSuffix).toContain("utm_source=google");
    const ops = opCreateSearchCampaign({ customerId: "7874830498" }, p) as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(ops[1].campaignOperation.create).toMatchObject({ status: "PAUSED", finalUrlSuffix: p.finalUrlSuffix });
    expect(ops[0].campaignBudgetOperation.create.amountMicros).toBe("33000000000");
    const text = JSON.stringify(p);
    expect(text).not.toMatch(/tốt nhất|hàng đầu|tuyệt đối|0965|Đạt Chuẩn Quốc Tế/i);
    expect(planSummary(p)).toContain("TẠM DỪNG");
  });
  it("phiếu duyệt tạo chiến dịch (payload lồng nhau) vẫn khớp nội dung sau khi lưu jsonb", async () => {
    const p = await db((c) => proposeAdAction(c, org, { platform: "google", kind: "create_campaign", payload: f120SearchPlan() as unknown as Record<string, unknown>, reason: "Tạo chiến dịch F120 thử nghiệm", by: "user:test" }));
    await approve(p.approvalId!);
    await asDefiner((c) => c.query("update kmc.ad_daily set spend_vnd = 0 where org_id = $1", [org]));
    const r = await db((c) => runAdAction(c, org, p.id, async () => ({ ok: true })));
    expect(r).toMatchObject({ done: true });
  });
  it("chuyển đổi: dựng đúng định dạng, đọc lỗi từng dòng", () => {
    expect(gadsDateTime(new Date("2026-12-10T15:44:30Z"))).toBe("2026-12-10 22:44:30+07:00");
    const rows = buildClickConversions("customers/1/conversionActions/9", [
      { id: "l1", created_at: "2026-12-10T15:44:30Z", click_ids: { gclid: "G1" } },
      { id: "l2", created_at: "2026-12-10T15:45:00Z", click_ids: { gbraid: "B2" } },
    ]);
    expect(rows[0]).toEqual({ gclid: "G1", conversionAction: "customers/1/conversionActions/9", conversionDateTime: "2026-12-10 22:44:30+07:00", orderId: "l1" });
    expect(rows[1]).toMatchObject({ gbraid: "B2" });
    expect(rowErrors({ results: [{ gclid: "G1" }, {}], partialFailureError: { message: "x", details: [{ errors: [{ message: "Không tìm thấy lượt bấm", location: { fieldPathElements: [{ fieldName: "conversions", index: 1 }] } }] }] } }, 2))
      .toEqual([null, "Không tìm thấy lượt bấm"]);
  });
  it("vòng chuyển đổi: tạo hành động + bật auto-tagging một lần, gửi lead Google thật, bỏ lead thử, chờ 6 giờ đầu", async () => {
    const realId = (await db((c) => ingestInboundLead(c, org, "website_form", "h-real", lead({ contact_name: "Anh Nam", phone: "0912000111", need: "Báo giá cáp", utm: { gclid: "Cj0KREAL1", utm_source: "google", utm_medium: "cpc" } })))).leadId;
    await db((c) => ingestInboundLead(c, org, "website_form", "h-test", lead({ contact_name: "KMC thử", phone: "0900000999", need: "thử", utm: { gclid: "Cj0KTEST2" } })));
    const calls: { url: string; body: any }[] = []; // eslint-disable-line @typescript-eslint/no-explicit-any
    const f = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url); const body = init?.body ? JSON.parse(String(init.body)) : null; calls.push({ url: u, body });
      const ok = (j: unknown) => new Response(JSON.stringify(j), { status: 200 });
      if (u.includes("oauth2")) return ok({ access_token: "at", expires_in: 3600 });
      if (u.endsWith("googleAds:search") && String(body.query).includes("conversion_action")) return ok({ results: [] });
      if (u.endsWith("googleAds:search")) return ok({ results: [{ customer: { autoTaggingEnabled: false } }] });
      if (u.endsWith("googleAds:mutate")) return ok({ mutateOperationResponses: [{ conversionActionResult: { resourceName: "customers/7874830498/conversionActions/55" } }] });
      if (u.endsWith(":mutate")) return ok({ result: {} });
      if (u.endsWith(":uploadClickConversions")) return ok({ results: body.conversions.map(() => ({})) });
      return new Response("{}", { status: 404 });
    }) as typeof fetch;
    const cfg = { developerToken: "", clientId: "c", clientSecret: "s", refreshToken: "r", customerId: "7874830498", loginCustomerId: null };
    const t0 = new Date("2026-12-10T16:00:00Z");
    const r1 = await db((c) => uploadLeadConversions(c, org, cfg, { now: t0, f }));
    expect(r1).toMatchObject({ skipped: true, waiting: 1 }); // hành động vừa tạo → chờ 6 giờ, lead thử không tính
    expect(calls.some((x) => x.url.endsWith("/customers/7874830498:mutate") && x.body.operation.update.autoTaggingEnabled === true)).toBe(true);
    expect(calls.find((x) => x.url.endsWith("googleAds:mutate"))!.body.mutateOperations[0].conversionActionOperation.create).toMatchObject({ type: "UPLOAD_CLICKS", category: "SUBMIT_LEAD_FORM" });
    calls.length = 0;
    expect(await db((c) => uploadLeadConversions(c, org, cfg, { now: new Date(t0.getTime() + 10 * 60_000), f }))).toMatchObject({ skipped: true }); // 30 phút/lần
    const r3 = await db((c) => uploadLeadConversions(c, org, cfg, { now: new Date(t0.getTime() + 7 * 3600_000), f }));
    expect(r3).toMatchObject({ sent: 1, failed: 0 });
    expect(calls.some((x) => x.url.endsWith("googleAds:mutate"))).toBe(false); // không tạo lại hành động chuyển đổi
    const up = calls.find((x) => x.url.endsWith(":uploadClickConversions"))!;
    expect(up.body.conversions).toHaveLength(1);
    expect(up.body.conversions[0]).toMatchObject({ gclid: "Cj0KREAL1", orderId: realId, conversionAction: "customers/7874830498/conversionActions/55" });
    const [l] = await q<{ s: string }>(org, "select gads_conversion->>'status' s from kmc.leads where id = $1", [realId]);
    expect(l.s).toBe("uploaded");
    calls.length = 0;
    expect(await db((c) => uploadLeadConversions(c, org, cfg, { now: new Date(t0.getTime() + 8 * 3600_000), f }))).toMatchObject({ sent: 0 }); // không gửi lại
  });
});

describe("Nghiên cứu từ khóa thật + 4 chiến dịch 60/25/10/5", () => {
  it("phân loại ý định, loại từ lạc đề; không có số liệu thật thì không chọn từ khóa", async () => {
    const { intentOf, isRelevant, trialPlans } = await import("@/v31/ads/research");
    expect(intentOf("giá cáp chống cháy 2x1.5")).toBe("mua");
    expect(intentOf("cáp chống cháy chống nhiễu 2x1.5")).toBe("san_pham");
    expect(intentOf("cáp kavix")).toBe("thuong_hieu");
    expect(intentOf("đại lý cáp chống cháy")).toBe("dai_ly");
    expect(isRelevant("cáp quang chống cháy")).toBe(false);
    expect(isRelevant("dây tín hiệu báo cháy")).toBe(true);
    const rows = [
      { text: "giá cáp chống cháy", avg: 320, high: 9_000, intent: "mua" as const, relevant: true },
      { text: "báo giá cáp tín hiệu báo cháy", avg: 40, high: 7_000, intent: "mua" as const, relevant: true },
      { text: "cáp tín hiệu chống cháy 2x1.5", avg: 90, high: 5_000, intent: "san_pham" as const, relevant: true },
      { text: "cáp chống cháy chống nhiễu 2x1.5", avg: 0, high: null, intent: "san_pham" as const, relevant: true },
      { text: "cáp kavix", avg: null, high: null, intent: "thuong_hieu" as const, relevant: true },
    ];
    const p = trialPlans(rows, 100_000);
    const by = Object.fromEntries(p.map((x) => [x.intent, x]));
    expect(by.mua.plan.dailyBudgetVnd).toBe(60_000);
    expect(by.san_pham.plan.dailyBudgetVnd).toBe(25_000);
    expect(by.thuong_hieu.plan.dailyBudgetVnd).toBe(10_000);
    expect(by.dai_ly.plan.dailyBudgetVnd).toBe(5_000);
    expect(by.mua.plan.adGroups[0].keywords.map((k) => k.text)).toEqual(["giá cáp chống cháy", "báo giá cáp tín hiệu báo cháy"]);
    expect(by.mua.plan.maxCpcVnd).toBe(9_000); // trung vị giá đầu trang cao của nhóm
    expect(by.san_pham.plan.adGroups[0].keywords).toHaveLength(1); // 0 lượt tìm bị loại
    expect(by.dai_ly.skipped).toMatch(/dữ liệu thật/);
    expect(by.mua.plan.finalUrlSuffix).toContain("utm_campaign=kavix-mua");
  });
  it("chạy 7 ngày/lần, lưu từ khóa, chuẩn bị phiếu đúng 1 lần", async () => {
    const { researchAndPrepare } = await import("@/v31/ads/research");
    const cfg = { developerToken: "", clientId: "", clientSecret: "", refreshToken: "", customerId: "7874830498", loginCustomerId: null };
    const ideas = async () => [{ text: "giá cáp chống cháy", avg: 320, competition: "HIGH", ci: 80, low: 3000, high: 9000 }, { text: "cáp quang", avg: 9000, competition: "LOW", ci: 1, low: 100, high: 500 }];
    const plans: string[] = [];
    const propose = async (pl: { name: string }) => { plans.push(pl.name); await db((c) => proposeAdAction(c, org, { platform: "google", kind: "create_campaign", payload: pl as unknown as Record<string, unknown>, reason: "thử nghiệm research", by: "agent:P3" })); };
    const t = new Date("2026-12-11T01:00:00Z");
    const r1 = await db((c) => researchAndPrepare(c, org, cfg, { ideas, propose }, t));
    expect(r1).toMatchObject({ ran: true, ideas: 2, proposed: 1 });
    expect(plans).toEqual(["KAVIX — Mua trực tiếp — Search"]);
    const [kw] = await q<{ n: number }>(org, "select count(*)::int n from kmc.keyword_ideas where relevant");
    expect(kw.n).toBe(1);
    expect(await db((c) => researchAndPrepare(c, org, cfg, { ideas, propose }, new Date(t.getTime() + 86400_000)))).toMatchObject({ ran: false });
    expect((await db((c) => researchAndPrepare(c, org, cfg, { ideas, propose }, new Date(t.getTime() + 8 * 86400_000)))).proposed).toBe(0); // đã có phiếu
  });
});

describe("Facebook Lead Ads F120 (CEO 10/12 23:06)", () => {
  it("dựng đủ form → chiến dịch TẠM DỪNG → nhóm → ảnh → mẫu → quảng cáo; chỉ ảnh/đường dẫn kavix.vn", async () => {
    const plan = f120LeadAdsPlan({ dailyBudgetVnd: 33_000 });
    expect(() => validateLeadAdsPlan(plan)).not.toThrow();
    expect(JSON.stringify(plan)).not.toMatch(/tốt nhất|hàng đầu|tuyệt đối|nhận mẫu|0965/i);
    expect(() => validateLeadAdsPlan({ ...plan, ads: [{ ...plan.ads[0], imageUrl: "https://example.com/a.jpg" }] })).toThrow(/kavix\.vn/);
    const calls: { url: string; token: string; body: Record<string, string> }[] = [];
    let n = 100;
    const f = (async (url: string | URL, init?: RequestInit) => {
      const u = new URL(String(url)); const body = Object.fromEntries(new URLSearchParams(String(init?.body ?? "")));
      calls.push({ url: u.pathname, token: String((init?.headers as Record<string, string>).Authorization), body });
      if (init?.method === "GET") return new Response(JSON.stringify({ access_token: "PAGE-TOKEN" }));
      if (u.pathname.endsWith("/adimages")) return new Response(JSON.stringify({ images: { "a.jpg": { hash: `h${n++}` } } }));
      return new Response(JSON.stringify({ id: String(n++) }));
    }) as typeof fetch;
    const cfg = { token: "SYS", adAccountId: "1439239198376791", pageId: "1181988001674929", pageToken: null, canWrite: true };
    const r = await metaCreateLeadAdsCampaign(cfg, plan, f, async () => Buffer.from("jpg"));
    expect(r.ad_ids).toHaveLength(2);
    const form = calls.find((c) => c.url.endsWith("/1181988001674929/leadgen_forms"))!;
    expect(form.token).toBe("Bearer PAGE-TOKEN"); // form tạo bằng mã trang
    expect(JSON.parse(form.body.questions).map((q: { type: string }) => q.type)).toContain("PHONE");
    const camp = calls.find((c) => c.url.endsWith("/campaigns"))!;
    expect(camp.body).toMatchObject({ objective: "OUTCOME_LEADS", status: "PAUSED" });
    const adset = calls.find((c) => c.url.endsWith("/adsets"))!;
    expect(adset.body).toMatchObject({ daily_budget: "33000", optimization_goal: "LEAD_GENERATION", destination_type: "ON_AD" });
    const cr = calls.find((c) => c.url.endsWith("/adcreatives"))!;
    expect(JSON.parse(cr.body.object_story_spec).link_data.call_to_action.value.lead_gen_form_id).toBe(r.form_id);
    // lỗi giữa chừng: báo rõ bước và những gì đã tạo
    const bad = (async (url: string | URL, init?: RequestInit) => (String(url).includes("/adsets") ? new Response(JSON.stringify({ error: { message: "Budget too low" } }), { status: 400 }) : f(url, init))) as typeof fetch;
    await expect(metaCreateLeadAdsCampaign(cfg, plan, bad, async () => Buffer.from("x"))).rejects.toThrow(/tạo nhóm quảng cáo.*campaign_id/);
  });
  it("trần ngày Meta tính theo ngân sách nhóm quảng cáo khi chiến dịch không có ngân sách", async () => {
    await asDefiner((c) => c.query(`insert into kmc.ad_entities (org_id, platform, level, external_id, campaign_external_id, name, status, meta) values
      ($1,'meta','campaign','9001','9001','Lead F120','PAUSED','{"daily_budget_vnd":null}'),
      ($1,'meta','adgroup','9002','9001','nhóm 1','ACTIVE','{"daily_budget_vnd":33000}')`, [org]));
    expect(await db((c) => campaignDailyBudget(c, "meta", "9001"))).toBe(33000);
    await budget("ads:meta:day", 30_000); await budget("ads:meta:month", 1_000_000);
    const p = await db((c) => proposeAdAction(c, org, { platform: "meta", kind: "enable", target: "9001", dailyBudgetVnd: 33000, reason: "Bật Lead Ads F120", by: "user:test" }));
    await approve(p.approvalId!);
    expect(await db((c) => runAdAction(c, org, p.id, async () => ({})))).toMatchObject({ done: false, code: "DAY_CAP" });
  });
});

describe("Webhook Lead Ads: mã xác minh suy từ App Secret", () => {
  it("không cần CEO tự đặt META_WEBHOOK_VERIFY_TOKEN; khai báo webhook ứng dụng đúng tham số", async () => {
    const { metaWebhookVerifyToken, metaSubscribeAppWebhook } = await import("@/v31/ads/meta");
    const env = { META_APP_SECRET: "s".repeat(32) };
    const tok = metaWebhookVerifyToken(env);
    expect(tok).toHaveLength(40);
    expect(metaWebhookVerifyToken({ ...env, META_WEBHOOK_VERIFY_TOKEN: "own" })).toBe("own");
    expect(metaWebhookVerifyToken({})).toBe("");
    let seen: { url: string; body: Record<string, string>; auth: string } | null = null;
    const f = (async (url: string | URL, init?: RequestInit) => { seen = { url: String(url), body: Object.fromEntries(new URLSearchParams(String(init?.body))), auth: String((init?.headers as Record<string, string>).Authorization) }; return new Response(JSON.stringify({ success: true })); }) as typeof fetch;
    await metaSubscribeAppWebhook("https://kavix-mkt-center.vercel.app/api/webhooks/meta-leadgen", env, f);
    expect(seen!.url).toContain("/1510629334253135/subscriptions");
    expect(seen!.body).toMatchObject({ object: "page", fields: "leadgen", verify_token: tok });
    expect(seen!.auth).toBe(`Bearer 1510629334253135|${"s".repeat(32)}`);
  });
});

describe("Lead Ads: dùng lại phần đã tạo khi lần trước dừng giữa chừng", () => {
  it("có reuse → không tạo lại form và chiến dịch", async () => {
    const plan = { ...f120LeadAdsPlan(), reuse: { form_id: "1721866036036084", campaign_id: "23861282454840797" } };
    const urls: string[] = [];
    let n = 500;
    const f = (async (url: string | URL, init?: RequestInit) => {
      urls.push(new URL(String(url)).pathname);
      if (init?.method === "GET") return new Response(JSON.stringify({ access_token: "P" }));
      if (String(url).includes("/adimages")) return new Response(JSON.stringify({ images: { a: { hash: `h${n++}` } } }));
      return new Response(JSON.stringify({ id: String(n++) }));
    }) as typeof fetch;
    const r = await metaCreateLeadAdsCampaign({ token: "S", adAccountId: "1439239198376791", pageId: "1181988001674929", pageToken: null, canWrite: true }, plan, f, async () => Buffer.from("x"));
    expect(urls.some((u) => u.endsWith("/leadgen_forms") || u.endsWith("/campaigns"))).toBe(false);
    expect(r).toMatchObject({ form_id: "1721866036036084", campaign_id: "23861282454840797" });
  });
});
