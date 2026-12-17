/* CRM 15/12/2026 — chấm điểm khách (lead-v2), phân loại khách, màn hình "Điều hành khách hàng" (lọc, tổng hợp, phạm vi quyền). Postgres thật, 0 đ AI. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser } from "./helpers";
import { scoreLead, gradeOf, LEAD_RULE_VERSION, type LeadInput } from "@/core/crm/score";
import { rescoreLeads } from "@/core/engine/engine";
import { updateProfile, setZaloState } from "@/crm/customers";
import { careTick } from "@/crm/care/engine";
import { upsertConversation, ingestInbound } from "@/v41/inbox";
import { loadRows, applyFilters, summarize, matchQuick, channelOf, dueDays, interactionDays, vnDayStart, type Filters, type Row } from "@/crm/screen";

const T = ["Hà Nội", "Ninh Bình"];
const base: LeadInput = { lead_type: "contact", stage: "assigned", province: null, need: null, product_interest: null, contact_phone: null, contact_email: null };
const F0: Filters = { q: "", quick: "all", owner: "", group: "", type: "", grade: "", channel: "", mode: "", age: "", sort: "", page: 1, size: 24 };

describe("Chấm điểm khách lead-v2 (quy tắc, có giải thích)", () => {
  it("RFQ nhà thầu PCCC, tỉnh mục tiêu, có SĐT + số lượng → hạng A; giải thích 5 nhóm", () => {
    const s = scoreLead({ ...base, lead_type: "rfq", stage: "new", province: "Ninh Bình", need: "Cần 2.000 m cáp báo cháy chống cháy cho nhà xưởng", contact_phone: "0912345678",
      company_name: "Cty PCCC An Phát", segment: "nha_thau_pccc", last_activity_at: new Date() }, T);
    expect(s.grade).toBe("A");
    expect(s.score).toBeGreaterThanOrEqual(70);
    expect(s.parts.map((p) => p.part)).toEqual(["Nhu cầu mua", "Phù hợp", "Tương tác", "Thông tin liên hệ", "Đánh giá của Sales"]);
    expect(s.parts.reduce((a, p) => a + p.max, 0)).toBe(108); // 35 + 25 + 25 + 15 = 100, cộng ±8 Sales điều chỉnh, tổng chặn 0–100
    expect(s.rule_version).toBe(LEAD_RULE_VERSION);
  });
  it("Khách Messenger chỉ chào hỏi, chưa SĐT, lâu không nhắn → hạng C; liệt kê dữ liệu còn thiếu (không đoán)", () => {
    const old = new Date(Date.now() - 40 * 86_400_000);
    const s = scoreLead({ ...base, need: "Chào shop", last_customer_at: old, last_activity_at: old, inbound_count: 1 }, T);
    expect(s.grade).toBe("C");
    expect(s.missing).toEqual(expect.arrayContaining(["số điện thoại", "số lượng", "dự án", "giá trị dự kiến", "loại khách", "đánh giá tiềm năng của Sales"]));
  });
  it("Tương tác thật nâng điểm: khách nhắn nhiều, gần đây, đã kết nối Zalo; Sales đánh giá cao/thấp ±8", () => {
    const x = { ...base, product_interest: "Cáp tín hiệu chống cháy", contact_phone: "0911111111", segment: "nha_thau" };
    const cold = scoreLead({ ...x, last_customer_at: new Date(Date.now() - 20 * 86_400_000), inbound_count: 1 }, T);
    const warm = scoreLead({ ...x, last_customer_at: new Date(), inbound_count: 9, zalo_connected: true }, T);
    expect(warm.score - cold.score).toBe((15 - 3) + (6 - 2) + 4);
    expect(scoreLead({ ...x, potential: "cao" }, T).score - scoreLead({ ...x, potential: "thap" }, T).score).toBe(16);
  });
  it("Giới hạn: đã thua ≤ 15, từ chối liên hệ ≤ 10, im lặng sau 4 lần chăm sóc −10; đơn đã xác nhận cộng điểm nhu cầu", () => {
    const strong = { ...base, lead_type: "rfq", province: "Hà Nội", need: "Cần 3.000 m cáp báo cháy", contact_phone: "0912", segment: "nha_thau_pccc", last_customer_at: new Date(), potential: "cao" };
    expect(scoreLead({ ...strong, stage: "lost" }, T).score).toBeLessThanOrEqual(15);
    expect(scoreLead({ ...strong, opted_out: true }, T).score).toBeLessThanOrEqual(10);
    expect(scoreLead(strong, T).score - scoreLead({ ...strong, care_touches: 4 }, T).score).toBe(10);
    expect(scoreLead({ ...base, orders: 2 }, T).parts[0].points - scoreLead(base, T).parts[0].points).toBe(5);
    expect(gradeOf(70)).toBe("A"); expect(gradeOf(69)).toBe("B"); expect(gradeOf(45)).toBe("B"); expect(gradeOf(44)).toBe("C"); expect(gradeOf(null)).toBeNull();
  });
});

describe("Màn hình Điều hành khách hàng — lọc nhanh, kênh, hạn chăm sóc (thuần)", () => {
  const now = Date.UTC(2026, 11, 15, 10, 0); // 17:00 giờ VN
  const r = (o: Partial<Row>): Row => ({
    id: Math.random().toString(36), contact_name: "A", contact_title: null, contact_phone: null, contact_email: null, company: null, segment: null, lead_score: null, grade: null,
    product_interest: null, need: null, qty_estimate: null, project_name: null, expected_value_vnd: null, stage: "assigned", sales_owner: "u1", owner_name: "Hà", source: "meta_messenger",
    province: null, has_fb: true, has_zalo: false, zalo_state: "unknown", last_contact_at: null, last_customer_reply_at: null, next_care_at: null, care_mode: "remind",
    care_stop_reason: null, task_title: null, task_status: null, next_action: null, potential: null, revenue_month: 0, revenue_total: 0, orders: 0, orders_month: 0, created_at: "2026-12-01", waiting: false, ...o,
  });
  it("Hạn theo ngày giờ Việt Nam: 00:30 VN hôm nay vẫn là 'hôm nay'; hôm qua = quá hạn 1 ngày", () => {
    expect(vnDayStart(now)).toBe(Date.UTC(2026, 11, 14, 17, 0));
    expect(dueDays(r({ next_care_at: new Date(Date.UTC(2026, 11, 14, 17, 30)).toISOString() }), now)).toBe(0);
    expect(dueDays(r({ next_care_at: new Date(Date.UTC(2026, 11, 14, 9, 0)).toISOString() }), now)).toBe(1);
    expect(dueDays(r({ next_care_at: new Date(Date.UTC(2026, 11, 18, 9, 0)).toISOString() }), now)).toBe(-3);
    expect(dueDays(r({ next_care_at: new Date(now).toISOString(), care_mode: "paused" }), now)).toBeNull();
    expect(interactionDays(r({}), now)).toBeNull();
  });
  it("Kênh: Zalo khi đã kết nối; có SĐT chưa Zalo → chờ Zalo; chỉ Messenger; khách từ chối Zalo không tính chờ", () => {
    expect(channelOf(r({ zalo_state: "connected" }))).toBe("zalo");
    expect(channelOf(r({ contact_phone: "09" }))).toBe("pending");
    expect(channelOf(r({ contact_phone: "09", zalo_state: "declined" }))).toBe("fb");
    expect(channelOf(r({ has_fb: false }))).toBe("none");
  });
  it("Lọc + xếp: chờ trả lời lên đầu, rồi quá hạn, rồi điểm; lọc hạng/loại/giai đoạn/tìm không dấu/SĐT; tổng hợp theo Sales", () => {
    const rows = [
      r({ contact_name: "Nguyễn Văn Hải", lead_score: 80, grade: "A", segment: "nha_thau_pccc", stage: "quoted", contact_phone: "0912345678" }),
      r({ contact_name: "Trần Nam", lead_score: 30, grade: "C", waiting: true, last_customer_reply_at: new Date(now - 3600_000).toISOString() }),
      r({ contact_name: "Lê Minh", lead_score: 50, grade: "B", next_care_at: new Date(now - 3 * 86_400_000).toISOString(), sales_owner: null, owner_name: null }),
      r({ contact_name: "Phạm Thua", stage: "lost", lead_score: 10, grade: "C" }),
    ];
    expect(applyFilters(rows, F0, now).map((x) => x.contact_name)).toEqual(["Trần Nam", "Lê Minh", "Nguyễn Văn Hải", "Phạm Thua"]);
    expect(applyFilters(rows, { ...F0, sort: "score" }, now)[0].contact_name).toBe("Nguyễn Văn Hải");
    expect(applyFilters(rows, { ...F0, grade: "A" }, now)).toHaveLength(1);
    expect(applyFilters(rows, { ...F0, type: "nha_thau_pccc" }, now)).toHaveLength(1);
    expect(applyFilters(rows, { ...F0, group: "bao_gia" }, now)).toHaveLength(1);
    expect(applyFilters(rows, { ...F0, q: "hai" }, now)[0].contact_name).toBe("Nguyễn Văn Hải");
    expect(applyFilters(rows, { ...F0, q: "345678" }, now)).toHaveLength(1);
    expect(applyFilters(rows, { ...F0, owner: "none" }, now)[0].contact_name).toBe("Lê Minh");
    expect(rows.filter((x) => matchQuick(x, "late", now))).toHaveLength(1);
    expect(rows.filter((x) => matchQuick(x, "waiting", now))).toHaveLength(1);
    const s = summarize(rows, now);
    expect(s.open).toBe(3);
    expect(s.grades).toEqual({ A: 1, B: 1, C: 2, none: 0 });
    expect(s.openValue).toBeNull(); // không có giá trị dự kiến → "chưa xác định", không ghi 0
    expect(s.sales.find((x) => x.owner === "u1")).toMatchObject({ total: 3, open: 2, waiting: 1, gradeA: 1 });
    expect(s.sales.at(-1)).toMatchObject({ owner: null, name: "Chưa giao", late: 1 });
  });
});

let orgId: string, ceoId: string, s1: string, s2: string;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1], role: "kmc_worker" | "kmc_web" = "kmc_worker") => withOrg<T>({ orgId, actor, role }, fn);
const one = async (sql: string, p: unknown[] = []) => as("system:test", async (c) => (await c.query(sql, p)).rows[0]);

describe("Chấm điểm + phân loại trên DB, phạm vi quyền màn hình", () => {
  beforeAll(async () => {
    orgId = await resetDb();
    ceoId = await makeUser(orgId, "ceo-score@kavix.vn", "ceo");
    s1 = await makeUser(orgId, "s1-score@kavix.vn", "sales");
    s2 = await makeUser(orgId, "s2-score@kavix.vn", "sales");
    await as("system:test", (c) => c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'dealer_targets','{\"primary\":[\"Hà Nội\"],\"secondary\":[]}','approved','system:test') on conflict (org_id, key) do update set value = excluded.value", [orgId]));
  });
  afterAll(async () => { await closePool(); });

  it("rescoreLeads ghi điểm + hạng + phần thiếu, giữ khóa phân loại cũ (classify); Sales đổi loại khách/tiềm năng → chấm lại ngay", async () => {
    const id = (await one(`insert into kmc.leads (org_id, contact_name, source, lead_type, stage, sales_owner, product_interest, score_breakdown)
      values ($1,'Anh Hải','meta_messenger','contact','assigned',$2,'Cáp tín hiệu chống cháy','{"classify":{"segment":"nha_thau"}}') returning id`, [orgId, s1])).id as string;
    await as("system:engine", (c) => rescoreLeads(c));
    const a = await one("select lead_score, score_breakdown from kmc.leads where id = $1", [id]);
    expect(a.score_breakdown.rule_version).toBe(LEAD_RULE_VERSION);
    expect(a.score_breakdown.classify).toEqual({ segment: "nha_thau" });
    expect(a.score_breakdown.grade).toBe(gradeOf(a.lead_score));
    expect(a.score_breakdown.missing).toContain("số điện thoại");
    const v = { userId: s1, role: "sales" as const, orgId };
    await as(`user:${s1}`, (c) => updateProfile(c, v, id, { segment: "nha_thau_pccc", potential: "cao", contact_phone: "0912 345 678", qty_estimate: "2.000 m", project_name: "Nhà xưởng KCN" }), "kmc_web");
    const b = await one("select lead_score, segment from kmc.leads where id = $1", [id]);
    expect(b.segment).toBe("nha_thau_pccc");
    expect(b.lead_score).toBeGreaterThan(a.lead_score + 20);
    await expect(as(`user:${s1}`, (c) => updateProfile(c, v, id, { segment: "vip" }), "kmc_web")).rejects.toThrow(/Loại khách không hợp lệ/);
    // Kết nối Zalo → điểm tương tác tăng ngay
    await as(`user:${s1}`, (c) => setZaloState(c, v, id, "connected"), "kmc_web");
    expect((await one("select lead_score from kmc.leads where id = $1", [id])).lead_score).toBeGreaterThan(b.lead_score);
  });

  it("Vòng chăm sóc mỗi phút chấm hồ sơ vừa có tin khách mới (0 đ AI); không chấm lại hồ sơ không đổi", async () => {
    const id = (await one("insert into kmc.leads (org_id, contact_name, source, lead_type, stage, sales_owner) values ($1,'Chị Mai','meta_messenger','contact','assigned',$2) returning id", [orgId, s2])).id as string;
    const conv = (await as("system:ads", (c) => upsertConversation(c, orgId, { channel: "messenger", externalThreadId: "t-mai", customerExtId: "psid-mai", displayName: "Chị Mai", leadId: id }))).id;
    for (let i = 0; i < 3; i++) await as("system:ads", (c) => ingestInbound(c, orgId, conv, { externalMsgId: `mai-${i}`, body: "Bên em cần cáp báo cháy 500 m", platformAt: new Date(Date.now() - (3 - i) * 60_000) }));
    const r = await careTick(orgId);
    expect((r as { scored?: number }).scored).toBeGreaterThanOrEqual(1);
    const l = await one("select lead_score, score_breakdown from kmc.leads where id = $1", [id]);
    expect(l.score_breakdown.parts.find((p: { part: string }) => p.part === "Tương tác").reason).toMatch(/3 tin khách nhắn/);
    const again = await careTick(orgId);
    expect((again as { scored?: number }).scored).toBe(0);
  });

  it("Phân loại mới được DB chấp nhận; giá trị ngoài danh sách bị chặn", async () => {
    await expect(one("update kmc.leads set segment = 'nha_thau_me' where contact_name = 'Chị Mai' returning id")).resolves.toBeTruthy();
    await expect(one("update kmc.leads set segment = 'xyz' where contact_name = 'Chị Mai' returning id")).rejects.toThrow(/leads_segment_check/);
  });

  it("Phạm vi màn hình: Sales chỉ thấy khách được giao; CEO thấy tất cả + danh sách Sales; không gồm dữ liệu thử", async () => {
    await one("insert into kmc.leads (org_id, contact_name, source, lead_type, stage, sales_owner, is_test) values ($1,'Dữ liệu thử','manual','manual','new',$2,true) returning id", [orgId, s1]);
    const mine = await as(`user:${s1}`, (c) => loadRows(c, { userId: s1, role: "sales", orgId }), "kmc_web");
    expect(mine.rows.map((x) => x.contact_name)).toEqual(["Anh Hải"]);
    expect(mine.scope.mgr).toBe(false);
    expect(mine.owners).toEqual([]);
    const all = await as(`user:${ceoId}`, (c) => loadRows(c, { userId: ceoId, role: "ceo", orgId }), "kmc_web");
    expect(all.rows.map((x) => x.contact_name).sort()).toEqual(["Anh Hải", "Chị Mai"]);
    expect(all.owners.length).toBeGreaterThanOrEqual(3);
    expect(all.rows.every((x) => x.grade === gradeOf(x.lead_score))).toBe(true);
  });
});
