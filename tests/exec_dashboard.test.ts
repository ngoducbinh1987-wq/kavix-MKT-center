/* Tổng quan điều hành V2 (CEO Executive Dashboard, 17/12/2026) — P0: đúng nguồn, đúng phạm vi, unknown ≠ 0, không chia 0, không side effect.
   Postgres thật cho phần đếm CRM/thông báo; 0 đ AI. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asOwner } from "./helpers";
import { loadRows, summarize } from "@/crm/screen";
import { ceoView } from "@/v3/ceo";
import { buildActions, crmCareCounts, goalView, unreadNoticeGroups, fmtVndShort, OPEN_STAGES, type ActionInput } from "@/v3/executive";
import { vnDayMonth, vnTimeDayMonth } from "@/v3/exec-format";
import type { KpiRow } from "@/v3/ceo";

const k = (key: string, actual: number, target: number): KpiRow => ({ key, label: key, actual, target, link: "/goals" });

describe("Mục tiêu tuần (thuần)", () => {
  it("% thật có thể > 100% (5/2 = 250%); mục tiêu 0 → không chia 0, không tự hiện 100%", () => {
    const g = goalView([k("a", 5, 2), k("b", 0, 0), k("c", 3, 0)]);
    expect(g.find((x) => x.key === "a")).toMatchObject({ pct: 250, state: "done" });
    expect(g.find((x) => x.key === "b")).toMatchObject({ pct: null, state: "unset" });
    expect(g.find((x) => x.key === "c")).toMatchObject({ pct: null, state: "unset" });
  });
  it("Chưa đạt xếp trước (% thấp nhất trước), mục đã đạt/vượt xuống cuối — không xếp mục đẹp lên đầu", () => {
    const g = goalView([k("seo", 5, 2), k("dealers", 5, 20), k("contractors", 7, 50), k("reports", 0, 1), k("unset", 1, 0)]);
    expect(g.map((x) => x.key)).toEqual(["reports", "contractors", "dealers", "unset", "seo"]);
  });
});

const base = (o: Partial<ActionInput> = {}): ActionInput => ({
  decisions: [], crm: { total: 61, open: 61, late: 46, waiting: 17 }, leadsMonth: 61, qualifiedMonth: 0,
  money: { month: 1_182_513, month_cap: 2_000_000, day: 10_000, day_cap: 100_000 },
  team: [{ position_id: "P1", name: "CMO AI", cost_month: 495_861, month_cap_vnd: 300_000, stuck_30d: 1 }, { position_id: "P4", name: "Content & SEO", cost_month: 100_000, month_cap_vnd: 600_000, stuck_30d: 0 }],
  wastePct: 12, notices: { total: 3, groups: [{ kind: "lead_assigned", n: 3, title: "Khách mới", link: "/crm/leads", at: new Date() }] }, now: new Date("2026-12-17T08:00:00Z"), ...o,
});

describe("Hàng đợi việc cần điều hành (quy tắc cố định, không AI)", () => {
  it("Đúng nhóm, đúng mức, xếp nghiêm trọng → chú ý → thông tin; đề xuất sắp hết hạn (< 24 giờ) là nghiêm trọng", () => {
    const a = buildActions(base({ decisions: [
      { id: "x1", summary: "Duyệt A", action_type: "tech_proposal", expires_at: "2026-12-20T08:00:00Z", owner: "Technical Expert", typeLabel: "Phương án kỹ thuật" },
      { id: "x2", summary: "Duyệt B", action_type: "tech_proposal", expires_at: "2026-12-18T02:00:00Z", owner: null, typeLabel: "Phương án kỹ thuật" },
    ] }));
    expect(a.map((x) => x.id)).toEqual(["ap-x2", "crm-late", "ap-x1", "crm-waiting", "qualified-zero", "ai-positions", "ai-stuck", "nt-lead_assigned"]);
    expect(a.find((x) => x.id === "ap-x2")).toMatchObject({ level: "critical", group: "ceo", href: "/approvals/x2" });
    expect(a.find((x) => x.id === "crm-late")).toMatchObject({ title: "46 khách CRM quá hạn chăm sóc", href: "/crm/leads?quick=late", level: "critical" });
    expect(a.find((x) => x.id === "crm-late")!.detail).toContain("75% trong 61 hồ sơ");
    // Vượt hạn mức vị trí: ghi rõ là hạn mức THEO DÕI, % thật (165%), không cắt ở 100%
    expect(a.find((x) => x.id === "ai-positions")!.detail).toContain("CMO AI 165%");
    expect(a.find((x) => x.id === "ai-positions")!.detail).toContain("theo dõi");
    // Mọi link là route nội bộ thật, không link giả
    for (const x of a) expect(x.href).toMatch(/^\/(approvals|crm\/leads|pipeline|analytics\/cost|team|quality|tasks)/);
  });
  it("Không có quyền CRM → không có cảnh báo CRM; lead đủ ĐK > 0 → không cảnh báo; ngân sách chạm trần → nghiêm trọng", () => {
    const a = buildActions(base({ crm: null, qualifiedMonth: 2, money: { month: 2_100_000, month_cap: 2_000_000, day: 0, day_cap: null }, notices: null }));
    expect(a.some((x) => x.group === "sales")).toBe(false);
    expect(a.find((x) => x.id === "ai-month")).toMatchObject({ level: "critical", badge: "Hết ngân sách" });
    expect(a.some((x) => x.id === "ai-day")).toBe(false);
  });
  it("Không có ngân sách duyệt / hạn mức vị trí = 0 → không tự kết luận vượt chi; tỉ lệ lãng phí N/A → không cảnh báo", () => {
    const a = buildActions(base({ money: { month: 5_000_000, month_cap: null, day: 0, day_cap: null }, team: [{ position_id: "P1", name: "CMO AI", cost_month: 9e6, month_cap_vnd: 0, stuck_30d: 0 }], wastePct: null }));
    expect(a.some((x) => x.group === "ai")).toBe(false);
  });
  it("Số tiền gọn + ngày giờ giờ VN", () => {
    expect(fmtVndShort(1_182_513)).toBe("1,18 tr đ");
    expect(fmtVndShort(2_000_000)).toBe("2 tr đ");
    expect(fmtVndShort(23_400)).toBe("23.400 đ");
    expect(fmtVndShort(null)).toBeNull();
    expect(vnDayMonth("2026-12-17T20:00:00Z")).toBe("18/12");
    expect(vnTimeDayMonth("2026-12-17T08:05:00Z")).toBe("15:05 17/12");
  });
});

let orgId = "", ceoId = "", salesId = "", techId = "";
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1], role: "kmc_worker" | "kmc_web" = "kmc_worker") => withOrg<T>({ orgId, actor, role }, fn);

describe("Số CRM trên Tổng quan = số trên CRM V2 (Postgres thật, cùng phạm vi quyền)", () => {
  beforeAll(async () => {
    orgId = await resetDb();
    ceoId = await makeUser(orgId, "ceo@x.vn", "ceo");
    salesId = await makeUser(orgId, "sales@x.vn", "sales");
    techId = await makeUser(orgId, "tech@x.vn", "technical");
    const D = 86_400_000, now = Date.now();
    await asOwner(orgId, async (c) => {
      const rows: [string, string, boolean, string | null, number | null, string, number | null, number | null][] = [
        // tên, giai đoạn, lead thử, sales, hạn chăm sóc (ngày so với nay), care_mode, liên hệ cuối (giờ trước), khách nhắn (giờ trước)
        ["A", "new", false, null, -3, "remind", 48, 2], ["B", "assigned", false, "S", -1, "remind", 5, null], ["C", "quoted", false, "S", -2, "paused", null, null],
        ["D", "opted_out", false, null, -5, "remind", null, 1], ["E", "won", false, "S", -4, "remind", 3, 30], ["F", "qualifying", false, null, 2, "remind", 2, 1],
        ["G", "lost", false, null, null, "remind", null, null], ["H", "new", true, null, -9, "remind", 9, 1], ["I", "negotiating", false, "S", 0, "remind", 1, 3],
      ];
      for (const [name, stage, test, s, due, mode, contact, reply] of rows) await c.query(
        `insert into kmc.leads (org_id, contact_name, source, stage, is_test, sales_owner, next_care_at, care_mode, last_contact_at, last_customer_reply_at)
         values ($1,$2,'manual',$3,$4,$5,$6,$7,$8,$9)`,
        [orgId, name, stage, test, s ? salesId : null, due === null ? null : new Date(now + due * D), mode, contact === null ? null : new Date(now - contact * 3600_000), reply === null ? null : new Date(now - reply * 3600_000)]);
      await c.query("insert into kmc.notifications (org_id, user_id, kind, title, link) select $1, $2, 'lead_assigned', 'Khách mới ' || g, '/crm/leads' from generate_series(1,5) g", [orgId, ceoId]);
      await c.query("insert into kmc.notifications (org_id, user_id, kind, title, link, read_at) values ($1,$2,'ceo_decision','Đã đọc','/approvals',now())", [orgId, ceoId]);
    });
  });
  afterAll(async () => { await closePool(); });

  it("CEO: tổng/mở/quá hạn/chờ trả lời khớp summarize(loadRows) của /crm/leads; lead thử bị loại; tạm dừng & từ chối không tính quá hạn", async () => {
    const v = { userId: ceoId, role: "ceo" as const, orgId };
    const agg = await as(`user:${ceoId}`, (c) => crmCareCounts(c, v), "kmc_web");
    const { rows } = await as(`user:${ceoId}`, (c) => loadRows(c, v), "kmc_web");
    const s = summarize(rows, Date.now());
    expect(agg).toEqual({ total: s.total, open: s.open, late: s.quick.late, waiting: s.quick.waiting });
    expect(agg).toEqual({ total: 8, open: 5, late: 3, waiting: 2 });
  });
  it("Sales: chỉ khách được giao (cùng phạm vi /crm/leads)", async () => {
    const v = { userId: salesId, role: "sales" as const, orgId };
    const agg = await as(`user:${salesId}`, (c) => crmCareCounts(c, v), "kmc_web");
    const s = summarize((await as(`user:${salesId}`, (c) => loadRows(c, v), "kmc_web")).rows, Date.now());
    expect(agg).toEqual({ total: s.total, open: s.open, late: s.quick.late, waiting: s.quick.waiting });
    expect(agg.total).toBe(4);
  });
  it("Giai đoạn 'đang mở' lấy từ CRM V2, không tự định nghĩa lại", () => {
    expect(OPEN_STAGES.sort()).toEqual(["assigned", "negotiating", "new", "qualified", "qualifying", "quoted", "rfq", "sample"]);
  });
  it("Thông báo: chỉ của người xem, chỉ chưa đọc, gom theo loại; hiển thị KHÔNG đánh dấu đã đọc", async () => {
    const n = await as(`user:${ceoId}`, (c) => unreadNoticeGroups(c, ceoId), "kmc_web");
    expect(n.total).toBe(5);
    expect(n.groups).toHaveLength(1);
    expect(n.groups[0]).toMatchObject({ kind: "lead_assigned", n: 5, link: "/crm/leads" });
    expect((await as(`user:${ceoId}`, (c) => unreadNoticeGroups(c, ceoId), "kmc_web")).total).toBe(5);
    expect((await as(`user:${techId}`, (c) => unreadNoticeGroups(c, techId), "kmc_web")).total).toBe(0);
  });
  it("ceoView: doanh thu chưa có đơn = null (Chưa xác định, không phải 0); đếm đề xuất chờ thật, không bị giới hạn 8 dòng; không gọi AI", async () => {
    await asOwner(orgId, async (c) => {
      for (let i = 0; i < 10; i++) await c.query(`insert into kmc.approvals (org_id, action_type, target_type, target_id, artifact_hash, summary, requested_by_agent, expires_at)
        values ($1,'tech_proposal','task',gen_random_uuid(),'h${i}','Đề xuất ${i}','A11', now() + interval '2 days')`, [orgId]);
    });
    const calls = async () => Number((await as("system:test", (c) => c.query("select count(*) n from kmc.llm_calls"))).rows[0].n);
    const before = await calls();
    const d = await as(`user:${ceoId}`, (c) => ceoView(c), "kmc_web");
    expect(d.stats.revenue).toBeNull();
    expect(d.money.tracked).toEqual({ month: false, day: false });   // chưa có sổ ngân sách → "Chưa xác định", không hiện 0 đ
    expect(d.stats.leads).toBe(7);   // lead thật tạo trong tháng, không tính lead thử và khách từ chối liên hệ
    expect(d.decisions).toHaveLength(8);
    expect(d.decisions_total).toBe(10);
    expect(d.decisions[0].requested_by_agent).toBe("A11");
    expect(await calls()).toBe(before);
  });
});
