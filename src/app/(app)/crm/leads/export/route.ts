/* Xuất danh sách khách đang lọc (CSV, mở bằng Excel). Cùng phạm vi quyền như màn hình: Sales chỉ khách được giao. Ghi nhật ký kiểm toán. */
import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { audit } from "@/lib/audit";
import { toCsv } from "@/core/dealer/import";
import { STAGE_LABEL } from "@/core/leads";
import { gradeOf } from "@/core/crm/score";
import { CUSTOMER_TYPE_VI } from "@/crm/customers";
import { loadRows, applyFilters, channelOf, interactionDays, dueDays, sourceVi, CHANNEL_VI, type Filters } from "@/crm/screen";

const COLS = ["Khách hàng", "Công ty", "Chức vụ", "Điện thoại", "Email", "Tỉnh", "Loại khách", "Điểm", "Hạng", "Sản phẩm / nhu cầu", "Số lượng", "Dự án",
  "Giai đoạn", "Giá trị dự kiến (đ)", "Sales", "Kênh", "Nguồn", "Tương tác cuối (ngày)", "Chăm sóc", "Chế độ", "Việc tiếp theo"];

export async function GET(req: Request) {
  try {
    const u = await requireAction("crm.read");
    const p = new URL(req.url).searchParams;
    const g = (k: string) => (p.get(k) ?? "").slice(0, 80);
    const f: Filters = { q: g("q"), quick: g("quick") || "all", owner: g("owner"), group: g("group"), type: g("type"), grade: g("grade"), channel: g("channel"), mode: g("mode"), age: g("age"), sort: g("sort"), page: 1, size: 10_000 };
    const v = { userId: u.userId, role: u.role, orgId: u.orgId };
    const d = await db(u, (c) => loadRows(c, v));
    if (!d.scope.mgr) f.owner = "";
    const now = Date.now();
    const rows = applyFilters(d.rows, f, now).map((r) => {
      const due = dueDays(r, now);
      return {
        "Khách hàng": r.contact_name, "Công ty": r.company, "Chức vụ": r.contact_title, "Điện thoại": r.contact_phone, "Email": r.contact_email, "Tỉnh": r.province,
        "Loại khách": r.segment ? CUSTOMER_TYPE_VI[r.segment] ?? r.segment : "Chưa phân loại", "Điểm": r.lead_score ?? "chưa chấm", "Hạng": gradeOf(r.lead_score) ?? "",
        "Sản phẩm / nhu cầu": r.product_interest ?? r.need, "Số lượng": r.qty_estimate ?? "chưa xác định", "Dự án": r.project_name ?? "chưa xác định",
        "Giai đoạn": STAGE_LABEL[r.stage] ?? r.stage, "Giá trị dự kiến (đ)": r.expected_value_vnd ?? "chưa xác định", "Sales": r.owner_name ?? "Chưa giao",
        "Kênh": CHANNEL_VI[channelOf(r)], "Nguồn": sourceVi(r.source), "Tương tác cuối (ngày)": interactionDays(r, now) ?? "chưa tương tác",
        "Chăm sóc": r.care_mode === "paused" ? "Tạm dừng" : due === null ? "Chưa lên lịch" : due > 0 ? `Quá hạn ${due} ngày` : due === 0 ? "Hôm nay" : `Còn ${-due} ngày`,
        "Chế độ": r.care_mode, "Việc tiếp theo": r.task_title ?? r.next_action,
      };
    });
    await audit({ orgId: u.orgId, actor: `user:${u.userId}` }, "crm.export", "lead", null, "ok", { rows: rows.length, filters: Object.fromEntries(p.entries()) });
    const day = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
    return new NextResponse(toCsv(rows, COLS), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="kavix-khach-hang-${day}.csv"`, "cache-control": "no-store" } });
  } catch (e) {
    const st = e instanceof AppError ? e.status : 500;
    return NextResponse.json({ error: e instanceof AppError ? e.code : "ERROR" }, { status: st });
  }
}
