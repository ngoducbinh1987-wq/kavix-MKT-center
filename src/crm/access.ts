/* CRM — phân quyền phía server theo hồ sơ khách (yêu cầu CEO 15/12/2026, mục 2):
   - Sales: chỉ xem/sửa khách được giao (leads.sales_owner = mình).
   - Quản lý kinh doanh (users.is_sales_lead), CEO, Quản trị: xem toàn bộ, giao Sales, gộp trùng, xem hiệu quả từng Sales.
   - Marketing/Chỉ xem: xem (giữ hành vi cũ để đo nguồn lead), không sửa.
   Mọi trang và thao tác CRM đều gọi assertLeadAccess; UI ẩn nút chỉ là phụ. */
import type { PoolClient } from "pg";
import { AppError } from "@/lib/util";
import type { Role } from "@/lib/rbac";
import { isSalesManager } from "@/v41/zalo/access";

export interface Viewer { userId: string; role: Role; orgId: string }
export interface Scope { mgr: boolean; salesOnly: boolean }

export async function crmScope(c: PoolClient, v: Viewer): Promise<Scope> {
  const mgr = await isSalesManager(c, v);
  return { mgr, salesOnly: !mgr && v.role === "sales" };
}

/** Điều kiện SQL: $userParam = userId, $onlyParam = salesOnly (boolean). */
export const leadVisibleSql = (alias: string, onlyParam: string, userParam: string) =>
  `(not ${onlyParam}::boolean or ${alias}.sales_owner = ${userParam}::uuid)`;

export async function assertLeadAccess(c: PoolClient, v: Viewer, leadId: string, write = false) {
  if (!/^[0-9a-f-]{36}$/.test(leadId)) throw new AppError("NOT_FOUND", "Không tìm thấy khách", 404);
  const l = (await c.query("select id, sales_owner, merged_into, stage from kmc.leads where id = $1", [leadId])).rows[0];
  if (!l) throw new AppError("NOT_FOUND", "Không tìm thấy khách", 404);
  const s = await crmScope(c, v);
  const own = l.sales_owner === v.userId;
  if (s.mgr) return { lead: l, scope: s, own };
  if (v.role === "sales") {
    if (!own) throw new AppError("FORBIDDEN", "Khách này không được giao cho bạn", 403);
    return { lead: l, scope: s, own };
  }
  if (write) throw new AppError("FORBIDDEN", "Chỉ Sales phụ trách hoặc quản lý kinh doanh được sửa hồ sơ khách", 403);
  if (!["marketing", "viewer"].includes(v.role)) throw new AppError("FORBIDDEN", "Không có quyền xem khách hàng", 403);
  return { lead: l, scope: s, own };
}

export async function assertManager(c: PoolClient, v: Viewer) {
  if (!(await isSalesManager(c, v))) throw new AppError("FORBIDDEN", "Chỉ quản lý kinh doanh/CEO được thực hiện", 403);
}
