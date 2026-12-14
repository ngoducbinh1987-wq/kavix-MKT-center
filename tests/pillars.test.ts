/* Hàng rào trụ cột nội dung (CEO 14/12/2026 13:22): dòng sản phẩm + nhóm người đọc, 60/20/20, kế hoạch chủ đề tháng CEO duyệt, lead trong điểm. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, q, ctxOf, drain } from "./helpers";
import { createWorkflowRun } from "@/core/workflows";
import { classifyPillar, pillarsByDeficit, planQuota, buildPlanItems, ensureContentPlan, takePlanItem, loadPlan, articleTag, readerGroup, TOPIC_BANK } from "@/core/pillars";
import { decideApproval } from "@/core/approvals";
import { scoreUnits } from "@/core/performance";
import { withArticleTag } from "@/agents/content";

let orgId: string;
let ceo: string;
const wk = <T,>(f: Parameters<typeof withOrg<T>>[1]) => withOrg<T>({ ...ctxOf(orgId, "agent:A01"), role: "kmc_worker" }, f);

beforeAll(async () => {
  orgId = await resetDb();
  ceo = await makeUser(orgId, "ceo@kavix.test", "ceo");
});
afterAll(async () => { await closePool(); });

describe("Phân loại trụ cột", () => {
  it.each([
    ["cáp tín hiệu chống cháy cho hệ thống báo cháy", "f120"],
    ["Cáp không chứa halogen: cách chọn, thử nghiệm", "f120"],
    ["cáp chống cháy cho loa thông báo khẩn PA/VA", "f120"],
    ["cáp điều khiển chống nhiễu cho hệ thống BMS", "ctrl"],
    ["cáp RS-485 cho BMS", "ctrl"],
    ["dây điện chống cháy cho nhà ở", "homesafe"],
    ["Nhà máy KAVIX tại Hưng Yên", "homesafe"],
    ["Giá đồng hôm nay 6/11/2026", null],
    ["cách chọn tivi cho phòng khách", null],
  ])("%s → %s", (t, p) => expect(classifyPillar(t)).toBe(p));
  it("ngân hàng chủ đề: mọi chủ đề đều phân loại đúng trụ cột của nó", () => {
    for (const t of TOPIC_BANK) expect(classifyPillar(t.keyword), t.keyword).toBe(t.pillar);
  });
  it("nhóm người đọc: đại lý giữ nguyên; chủ nhà không còn là nhóm mục tiêu", () => {
    expect(readerGroup("dai_ly", "f120")).toBe("dai_ly");
    expect(readerGroup("chu_nha", "homesafe")).toBe("co_dien_elv_bms");
    expect(readerGroup("nha_thau", "f120")).toBe("nha_thau_pccc");
  });
});

describe("Tỷ lệ 60/20/20", () => {
  it("9 bài/tháng → 5/2/2; trụ cột thiếu nhiều nhất được viết trước", () => {
    expect(planQuota()).toEqual({ f120: 5, ctrl: 2, homesafe: 2 });
    expect(pillarsByDeficit({ f120: 0, ctrl: 0, homesafe: 0, off: 0 })[0]).toBe("f120");
    expect(pillarsByDeficit({ f120: 3, ctrl: 0, homesafe: 1, off: 0 })[0]).toBe("ctrl");
    expect(pillarsByDeficit({ f120: 2, ctrl: 1, homesafe: 0, off: 2 })[0]).toBe("homesafe");
  });
  it("lập danh sách: Search Console đúng trụ cột trước, bỏ từ khóa lệch trụ cột, không trùng bài đã có", () => {
    const items = buildPlanItems({
      gscQueries: [
        { query: "giá đồng hôm nay", impressions: 90, clicks: 9, position: 4 },
        { query: "cáp tín hiệu báo cháy 2x1.5", impressions: 20, clicks: 1, position: 9 },
        { query: "kavix", impressions: 30, clicks: 20, position: 1 },
      ],
      existing: ["cáp chống cháy cho loa thông báo khẩn PA/VA"],
    });
    expect(items).toHaveLength(9);
    expect(items.filter((x) => x.pillar === "f120")).toHaveLength(5);
    expect(items.filter((x) => x.pillar === "ctrl")).toHaveLength(2);
    expect(items.filter((x) => x.pillar === "homesafe")).toHaveLength(2);
    expect(items[0]).toMatchObject({ keyword: "cáp tín hiệu báo cháy 2x1.5", pillar: "f120" });
    expect(items.some((x) => /giá đồng|kavix/i.test(x.keyword))).toBe(false);
    expect(items.some((x) => /PA\/VA/.test(x.keyword))).toBe(false);
  });
});

describe("Kế hoạch chủ đề tháng: A01 lập, CEO duyệt, lịch viết dùng", () => {
  it("chưa có kế hoạch → tạo phiếu duyệt cho CEO; chưa duyệt thì lịch viết không lấy", async () => {
    const id = await wk((c) => ensureContentPlan(c, orgId, new Date("2026-12-14T07:00:00Z")));
    expect(id).toBeTruthy();
    expect(await wk((c) => ensureContentPlan(c, orgId, new Date("2026-12-14T08:00:00Z")))).toBeNull(); // không tạo trùng
    const plan = await wk((c) => loadPlan(c, "2026-12"));
    expect(plan?.status).toBe("pending");
    expect(plan!.items.length).toBeGreaterThanOrEqual(2);
    expect(plan!.items.length).toBeLessThanOrEqual(9);
    expect(await wk((c) => takePlanItem(c, orgId, "00000000-0000-4000-a000-000000000001", new Date("2026-12-15T01:00:00Z")))).toBeNull();
    expect((await q(orgId, "select 1 from kmc.notifications where dedupe_key like 'content_plan:%'")).length).toBe(1);
  });
  it("CEO duyệt → lịch viết lấy chủ đề trong danh sách, mỗi chủ đề một lần", async () => {
    const plan = (await wk((c) => loadPlan(c, "2026-12")))!;
    const ap = (await q<{ artifact_hash: string }>(orgId, "select artifact_hash from kmc.approvals where id = $1", [plan.approval_id]))[0];
    await withOrg(ctxOf(orgId, `user:${ceo}`), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId }, plan.approval_id!, "approved", "", ap.artifact_hash));
    expect((await wk((c) => loadPlan(c, "2026-12")))?.status).toBe("approved");
    const a = await wk((c) => takePlanItem(c, orgId, "00000000-0000-4000-a000-000000000002", new Date("2026-12-15T01:00:00Z")));
    const b = await wk((c) => takePlanItem(c, orgId, "00000000-0000-4000-a000-000000000003", new Date("2026-12-15T01:00:00Z")));
    expect(a?.keyword).toBeTruthy();
    expect(b?.keyword).not.toBe(a?.keyword);
    expect(a?.pillar).toBe("f120"); // chưa có bài nào → F120 thiếu nhiều nhất
  });
  it("CEO từ chối → A01 lập lại, bỏ các chủ đề đã bị từ chối", async () => {
    await wk((c) => ensureContentPlan(c, orgId, new Date("2027-01-26T07:00:00Z"))); // ngày 25 trở đi: tháng hiện tại chưa có → lập tháng hiện tại trước
    const id = await wk((c) => ensureContentPlan(c, orgId, new Date("2027-01-26T07:30:00Z"))); // rồi tháng sau
    const plan = (await wk((c) => loadPlan(c, "2027-02")))!;
    expect(plan.approval_id).toBe(id);
    const ap = (await q<{ artifact_hash: string }>(orgId, "select artifact_hash from kmc.approvals where id = $1", [id]))[0];
    await withOrg(ctxOf(orgId, `user:${ceo}`), (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId }, id!, "rejected", "Đổi chủ đề, ưu tiên tủ báo cháy", ap.artifact_hash));
    expect((await wk((c) => loadPlan(c, "2027-02")))?.status).toBe("rejected");
    await wk((c) => ensureContentPlan(c, orgId, new Date("2027-01-26T09:00:00Z")));
    const again = (await wk((c) => loadPlan(c, "2027-02")))!;
    expect(again.status).toBe("pending");
    expect(again.tries).toBe(2);
    expect(again.items.some((x) => plan.items.some((y) => y.keyword === x.keyword))).toBe(false);
  });
});

describe("Bước dàn ý chặn bài lệch trụ cột", () => {
  it("từ khóa không gắn dòng sản phẩm → không viết; CEO tự giao thì vẫn viết, ghi cảnh báo", async () => {
    const off = await withOrg(ctxOf(orgId), (c) => createWorkflowRun(c, { orgId, workflowId: "W03", params: { keyword: "giá vàng hôm nay", audience: "nha_thau" }, createdBy: "test", runKey: "off-pillar" }));
    const ceoRun = await withOrg(ctxOf(orgId), (c) => createWorkflowRun(c, { orgId, workflowId: "W03", params: { keyword: "giá vàng hôm nay tin nội bộ", audience: "nha_thau", priority: "ceo" }, createdBy: "test", runKey: "off-pillar-ceo" }));
    await drain();
    const b1 = (await q<{ status: string; s: string }>(orgId, "select status, output_json->>'summary' s from kmc.tasks where id = $1", [off.taskIds.brief]))[0];
    expect(b1.status).toBe("blocked");
    expect(b1.s).toMatch(/không gắn được với dòng sản phẩm/);
    const b2 = (await q<{ status: string; w: string }>(orgId, "select status, output_json->>'warnings' w from kmc.tasks where id = $1", [ceoRun.taskIds.brief]))[0];
    expect(b2.status).not.toBe("blocked");
    expect(b2.w).toMatch(/Chủ đề CEO giao/);
  });
});

describe("Lead nặng hơn lượt xem", () => {
  it("bài ít lượt xem nhưng có 1 lead cao điểm hơn bài nhiều lượt xem không có lead", () => {
    const units = [
      { id: "nhieu-xem", metrics: { ga4_views: 400, gsc_clicks: 10, crm_leads: 0 } },
      { id: "co-lead", metrics: { ga4_views: 60, gsc_clicks: 2, crm_leads: 1 } },
      { id: "a", metrics: { ga4_views: 100, gsc_clicks: 4, crm_leads: 0 } },
      { id: "b", metrics: { ga4_views: 90, gsc_clicks: 3, crm_leads: 0 } },
    ];
    const s = scoreUnits(units, ["ga4_views", "gsc_clicks", "crm_leads"]);
    expect(s.get("co-lead")!).toBeGreaterThan(s.get("nhieu-xem")!);
  });
  it("link CTA mang mã bài để lead tính về đúng bài", () => {
    expect(articleTag("Cáp tín hiệu chống cháy cho tủ báo cháy")).toBe("bai-cap-tin-hieu-chong-chay-cho-tu-bao-chay");
    expect(withArticleTag("https://kavix.vn/bao-gia/?utm_source=kavix.vn&utm_campaign=x", "cáp A")).toBe("https://kavix.vn/bao-gia/?utm_source=kavix.vn&utm_campaign=x&utm_content=bai-cap-a");
    expect(withArticleTag("https://kavix.vn/bao-gia/", "cáp A")).toBe("https://kavix.vn/bao-gia/?utm_content=bai-cap-a");
    expect(withArticleTag(null, "x")).toBeNull();
  });
});
