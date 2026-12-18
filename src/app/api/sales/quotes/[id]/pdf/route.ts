import { NextResponse } from "next/server";
import { requireAction, db } from "@/lib/session";
import { errorResponse } from "@/lib/api";
import { AppError } from "@/lib/util";
import { quotePdf, quotePdfName, type PdfItem } from "@/v41/quote_pdf";
import { quoteSettings } from "@/v41/sales_quotes";
import { registerQuotePdf } from "@/v41/zalo/access";
import { describeGoods } from "@/pricing/describe";

/** GET /api/sales/quotes/:id/pdf — PDF báo giá theo mẫu chung Kavix. Chỉ báo giá form chung đã chốt/duyệt (approved/sent/accepted).
    Mỗi lượt tải đăng ký dấu vân tay PDF (kmc.quote_files) để KMC nhận ra khi Sales gửi tệp qua Zalo; cùng báo giá → cùng tệp. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  try {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new AppError("BAD_ID", "ID không hợp lệ", 400);
    const u = await requireAction("crm.read");
    if (!["ceo", "admin", "sales"].includes(u.role)) throw new AppError("FORBIDDEN", "Không có quyền", 403);
    const out = await db(u, async (c) => {
      const q = (await c.query(
        `select q.*, l.contact_name, l.contact_phone, l.sales_owner, co.legal_name company_name, co.address company_address,
                us.full_name sales_name, us.email sales_email
           from kmc.quotes q join kmc.leads l on l.id = q.lead_id left join kmc.companies co on co.id = l.company_id
           left join kmc.users us on 'user:' || us.id::text = q.created_by where q.id = $1`, [id])).rows[0];
      if (!q) throw new AppError("NOT_FOUND", "Không thấy báo giá", 404);
      if (q.computed_by !== "sales_form") throw new AppError("NO_PDF", "Báo giá lập ngoài KMC không có PDF mẫu", 409);
      if (!["approved", "sent", "accepted"].includes(q.status)) throw new AppError("NOT_READY", q.status === "pending_approval" ? "Báo giá đang chờ quản lý duyệt" : "Báo giá chưa chốt", 409);
      if (u.role === "sales" && q.sales_owner && q.sales_owner !== u.userId && q.created_by !== `user:${u.userId}`
          && !(await c.query("select kmc.is_senior_manager($1) ok", [u.userId])).rows[0].ok) throw new AppError("FORBIDDEN", "Khách này do Sales khác phụ trách", 403);
      const specs = new Map<string, { sales_name: string | null; spec: Record<string, unknown> | null }>(
        (await c.query("select code, sales_name, spec from kmc.mes_products where code = any($1)", [(q.items ?? []).map((i: PdfItem) => i.sku)])).rows.map((r) => [r.code, r]));
      const items: PdfItem[] = (q.items ?? []).map((i: PdfItem) => {
        const m = specs.get(i.sku); const g = describeGoods(i.sku, m?.sales_name ?? i.name ?? null, m?.spec ?? null);
        return { ...i, title: g.title, structure: g.structure.includes("chưa xác định") ? null : g.structure, packing: g.packing === "chưa xác định" ? null : g.packing };
      });
      const st = await quoteSettings(c);
      const bytes = Buffer.from(await quotePdf({ ...q, items }, { customer: q.contact_name, company: q.company_name, address: q.company_address, phone: q.contact_phone,
        sales: q.sales_name, salesPhone: null, salesEmail: q.sales_email }, st.company));
      const name = quotePdfName(q.quote_ref);
      await registerQuotePdf(c, { userId: u.userId, role: u.role, orgId: u.orgId }, id, name, bytes);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'quote.pdf','quote',$3)", [u.orgId, `user:${u.userId}`, id]);
      return { bytes, name };
    });
    return new NextResponse(new Uint8Array(out.bytes), { headers: {
      "content-type": "application/pdf", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(out.name)}`,
      "x-content-type-options": "nosniff", "cache-control": "private, no-store" } });
  } catch (e) {
    return errorResponse(e);
  }
}
