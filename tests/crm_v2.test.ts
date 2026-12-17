/* CRM Management One-Screen V2 (17/12/2026) — P0: đúng dữ liệu, đúng nhãn. Postgres thật cho phần đếm/lịch sử; 0 đ AI. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser } from "./helpers";
import { timeline, eventTitle, humanizeNote, actorVi } from "@/crm/customers";
import { loadRows, applyFilters, summarize, stageGroup, stageDetail, handoverOf, matchQuick, type Filters, type Row } from "@/crm/screen";

const F0: Filters = { q: "", quick: "all", owner: "", group: "", type: "", grade: "", channel: "", mode: "", age: "", sort: "", page: 1, size: 24 };
const now = Date.UTC(2026, 11, 17, 3, 0);
const r = (o: Partial<Row>): Row => ({
  id: Math.random().toString(36), contact_name: "A", contact_title: null, contact_phone: null, contact_email: null, company: null, segment: null, lead_score: null, grade: null,
  product_interest: null, need: null, qty_estimate: null, project_name: null, expected_value_vnd: null, stage: "assigned", sales_owner: "u1", owner_name: "Hà", source: "meta_messenger",
  province: null, has_fb: true, has_zalo: false, zalo_state: "unknown", last_contact_at: null, last_customer_reply_at: null, next_care_at: null, care_mode: "remind",
  care_stop_reason: null, task_title: null, task_status: null, next_action: null, potential: null, revenue_month: 0, revenue_total: 0, orders: 0, orders_month: 0,
  created_at: "2026-12-01", waiting: false, ...o,
});

describe("P0 — giai đoạn cơ hội tách khỏi bàn giao Sales (thuần)", () => {
  it("'assigned' thuộc nhóm Mới, không hiện như một giai đoạn; cột Sales nói rõ đã giao / chưa giao / đang phụ trách", () => {
    expect(stageGroup("assigned").label).toBe("Mới");
    expect(stageDetail("assigned")).toBeNull();
    expect(stageDetail("new")).toBeNull();
    expect(stageDetail("qualified")).toBe("Đủ điều kiện");
    expect(stageGroup("qualified").label).toBe("Tư vấn");
    expect(handoverOf({ sales_owner: "u1", stage: "assigned" }).label).toBe("Đã giao Sales");
    expect(handoverOf({ sales_owner: "u1", stage: "quoted" }).label).toBe("Đang phụ trách");
    expect(handoverOf({ sales_owner: null, stage: "new" })).toEqual({ label: "Chưa giao", tone: "amber" });
  });
  it("Sắp xếp theo giai đoạn: xa nhất trước; số đếm nhanh tính trên toàn phạm vi, nhóm trùng không cộng dồn", () => {
    const late = new Date(now - 3 * 86_400_000).toISOString();
    const rows = [
      r({ contact_name: "Mới", stage: "new" }),
      r({ contact_name: "Đàm phán", stage: "negotiating" }),
      r({ contact_name: "Báo giá", stage: "quoted", next_care_at: late, waiting: true, last_customer_reply_at: late }),
      r({ contact_name: "Chốt", stage: "won", orders_month: 2, revenue_month: 150_000_000 }),
    ];
    expect(applyFilters(rows, { ...F0, sort: "stage" }, now).map((x) => x.contact_name)).toEqual(["Chốt", "Đàm phán", "Báo giá", "Mới"]);
    const s = summarize(rows, now);
    expect(s.total).toBe(4);
    expect(s.quick.late).toBe(1);
    expect(s.quick.waiting).toBe(1); // khách vừa quá hạn vừa chờ trả lời: đếm ở cả hai nhóm, không cộng thành 2 khách
    expect(s.quick.all).toBe(4);
    expect(s.ordersMonth).toBe(2);
    expect(s.revenueMonth).toBe(150_000_000);
    expect(s.won).toBe(1);
    // Lọc không đổi số tổng quan: tổng quan tính trên phạm vi quyền
    expect(applyFilters(rows, { ...F0, quick: "late" }, now)).toHaveLength(s.quick.late);
    expect(rows.filter((x) => matchQuick(x, "late", now)).map((x) => x.contact_name)).toEqual(["Báo giá"]);
  });
});

describe("P0 — lịch sử trao đổi không hiện mã nội bộ / tiếng Anh (thuần)", () => {
  const names = new Map([["11111111-2222-3333-4444-555555555555", "Nguyễn Bình Giang"]]);
  it("Nhãn sự kiện tiếng Việt; mã ID → tên; tác nhân hệ thống → mô tả", () => {
    expect(eventTitle({ event_type: "assigned", to_stage: "assigned", actor: "system:routing" })).toBe("Đã phân công Sales");
    expect(eventTitle({ event_type: "note", actor: "system:sla" })).toBe("Nhắc chăm sóc quá hạn");
    expect(eventTitle({ event_type: "stage_change", to_stage: "quoted" })).toBe("Giai đoạn → Đã báo giá");
    expect(eventTitle({ event_type: "order_confirmed" })).toBe("Xác nhận đơn hàng");
    expect(eventTitle({ event_type: "something_new" })).toBe("Cập nhật hồ sơ");
    expect(humanizeNote("11111111-2222-3333-4444-555555555555 — Theo tỉnh Hà Nội", names)).toBe("Nguyễn Bình Giang — Theo tỉnh Hà Nội");
    expect(humanizeNote("Đã gộp vào hồ sơ aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee", names)).toBe("Đã gộp vào hồ sơ (hồ sơ nội bộ)");
    expect(actorVi("user:11111111-2222-3333-4444-555555555555", names)).toBe("Nguyễn Bình Giang");
    expect(actorVi("system:routing", names)).toBe("Hệ thống phân công");
    expect(actorVi("webhook:website_form", names)).toBe("Form website");
  });
});

let orgId: string, ceoId: string, s1: string;
const as = <T,>(actor: string, fn: Parameters<typeof withOrg<T>>[1], role: "kmc_worker" | "kmc_web" = "kmc_worker") => withOrg<T>({ orgId, actor, role }, fn);
const one = async (sql: string, p: unknown[] = []) => as("system:test", async (c) => (await c.query(sql, p)).rows[0]);

describe("P0 — dữ liệu thật trên DB", () => {
  beforeAll(async () => {
    orgId = await resetDb();
    ceoId = await makeUser(orgId, "ceo-v2@kavix.vn", "ceo");
    s1 = await makeUser(orgId, "s1-v2@kavix.vn", "sales");
  });
  afterAll(async () => { await closePool(); });

  it("Một khách nhiều hội thoại, nhiều việc, nhiều đơn → vẫn 1 dòng; việc hiển thị là việc đang mở (DB bảo đảm ≤1 việc mở); doanh số tháng + số đơn đúng", async () => {
    const id = (await one("insert into kmc.leads (org_id, contact_name, source, lead_type, stage, sales_owner) values ($1,'Anh Long','meta_messenger','contact','won',$2) returning id", [orgId, s1])).id;
    for (const [ch, t] of [["messenger", "t1"], ["messenger", "t2"], ["zalo", "z1"]]) await one("insert into kmc.sales_conversations (org_id, channel, external_thread_id, lead_id, owner_user_id) values ($1,$2,$3,$4,$5) returning id", [orgId, ch, t, id, s1]);
    await one("insert into kmc.care_tasks (org_id, lead_id, kind, channel, care_mode, status, due_at, due_key, title, done_at) values ($1,$2,'call','phone','remind','done',now() - interval '5 days','a','Việc đã xong',now()) returning id", [orgId, id]);
    await one("insert into kmc.care_tasks (org_id, lead_id, kind, channel, care_mode, status, due_at, due_key, title) values ($1,$2,'call','phone','remind','open',now() - interval '1 day','b','Việc đang mở') returning id", [orgId, id]);
    await one("insert into kmc.orders (org_id, order_ref, lead_id, actual_revenue, status, confirmed_by, confirmed_at) values ($1,'DH1',$2,100000000,'confirmed',$3,now()) returning id", [orgId, id, ceoId]);
    await one("insert into kmc.orders (org_id, order_ref, lead_id, actual_revenue, status, confirmed_by, confirmed_at) values ($1,'DH2',$2,50000000,'confirmed',$3,now()) returning id", [orgId, id, ceoId]);
    await one("insert into kmc.orders (org_id, order_ref, lead_id, actual_revenue, status) values ($1,'DH3',$2,70000000,'pending') returning id", [orgId, id]);
    const all = await as(`user:${ceoId}`, (c) => loadRows(c, { userId: ceoId, role: "ceo", orgId }), "kmc_web");
    const rows = all.rows.filter((x) => x.id === id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ has_fb: true, has_zalo: true, task_title: "Việc đang mở", orders: 2, orders_month: 2, revenue_month: 150000000 });
    const s = summarize(all.rows, Date.now());
    expect(s.ordersMonth).toBe(2);
    expect(s.revenueMonth).toBe(150000000); // đơn chờ xác nhận không tính doanh số
  });

  it("Lịch sử: sự kiện phân công hiện tên Sales, không hiện mã ID / mã sự kiện / mã tác nhân", async () => {
    const id = (await one("insert into kmc.leads (org_id, contact_name, source, lead_type, stage, sales_owner) values ($1,'Chị Thu','website_form','rfq','assigned',$2) returning id", [orgId, s1])).id;
    await one("insert into kmc.lead_events (org_id, lead_id, event_type, from_stage, to_stage, actor, note) values ($1,$2,'assigned','new','assigned','system:routing',$3) returning id", [orgId, id, `${s1} — Theo tỉnh Hà Nội`]);
    await one("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note','system:sla','Nhắc lần 1: quá hạn 90 phút') returning id", [orgId, id]);
    const tl = await as(`user:${ceoId}`, (c) => timeline(c, id, true, ceoId), "kmc_web");
    const text = JSON.stringify(tl.map((x) => [x.title, x.body, x.who]));
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
    expect(text).not.toMatch(/system:|webhook:|"assigned"|"note"/);
    expect(tl.map((x) => x.title)).toEqual(expect.arrayContaining(["Đã phân công Sales", "Nhắc chăm sóc quá hạn"]));
    expect(tl.find((x) => x.title === "Đã phân công Sales")?.body).toMatch(/— Theo tỉnh Hà Nội/);
  });
});
