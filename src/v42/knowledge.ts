/* KMC V4.2 — Sales AI và AI chăm sóc CRM đọc kho tri thức ĐÃ DUYỆT (/knowledge), cờ v42.sales_knowledge (mặc định tắt).
   - Chỉ tài liệu approved, còn hiệu lực, đã xác minh; lọc theo mảng TRƯỚC khi xếp hạng; KHÔNG có mảng đối thủ (dữ liệu đối thủ chỉ cho
     người trong kmc.pricing_access — CLAUDE.md), không chính sách giá.
   - Bỏ "phiếu việc" lẫn trong kho (tech_note "CEO duyệt: …", "Kỹ thuật: Sửa: …") — đó là việc cần làm, không phải tri thức.
   - Tối đa 3 đoạn ngắn, có nguồn. Tri thức này để AI HIỂU và hỏi đúng; thông số/tiêu chuẩn nói với khách vẫn chỉ lấy từ claim đã duyệt
     (rule engine Sales AI không coi đoạn tri thức là dữ liệu được phép nêu) → không mở rộng phạm vi claim.
   - Truy xuất bằng SQL full-text (0 đ, không gọi AI) → không làm chậm Sales AI. */
import type { PoolClient } from "pg";
import { withOrg } from "@/lib/db";
import { retrieveKnowledge, TASK_DOMAINS } from "@/core/ai/context";
import { v42Flags } from "./settings";

export const SALES_SAFE_DOMAINS = TASK_DOMAINS.sales_safe;

/** Tiêu đề kiểu phiếu việc/yêu cầu sửa (không phải tri thức). Câu hỏi – trả lời kỹ thuật thật ("Kỹ thuật: Nhà thầu hỏi …") được giữ. */
const TICKET_TITLE = /^\s*(CEO duyệt\s*:|Kỹ thuật\s*:\s*(Sửa\s*:|Lỗi\b|Số liệu không có|Không có spec|Lập\b|Bổ sung\b))/iu;
export const isTicketLike = (title: string) => TICKET_TITLE.test(title);

export interface SalesKnowledge { id: string; title: string; source_ref: string; text: string }

export async function salesKnowledgeWith(c: PoolClient, query: string, k = 3): Promise<SalesKnowledge[]> {
  if (!(await v42Flags(c)).sales_knowledge || !query.trim()) return [];
  const rows = await retrieveKnowledge(c, query, null, k + 4, 500, "sales_safe");
  return rows.filter((r) => !isTicketLike(r.title) && !/\(chưa xác minh\)$/.test(r.title)).slice(0, k)
    .map((r) => ({ id: r.doc_id, title: r.title, source_ref: r.source_ref, text: r.text }));
}

export async function salesKnowledge(orgId: string, query: string, k = 3): Promise<SalesKnowledge[]> {
  return withOrg({ orgId, actor: "agent:A01S", role: "kmc_worker" }, (c) => salesKnowledgeWith(c, query, k));
}

/** Đưa vào prompt: có nhãn rõ "tham khảo nội bộ", kèm nguồn. */
export const knowledgeForPrompt = (kb: SalesKnowledge[]) => kb.length ? {
  huong_dan: "Tri thức nội bộ đã duyệt để hiểu đúng và hỏi đúng. Thông số, tiêu chuẩn, chứng nhận nói với khách CHỈ lấy từ du_lieu_da_duyet; thiếu thì nói sẽ gửi Kỹ thuật xác nhận.",
  tai_lieu: kb.map((x) => ({ nguon: `${x.title} [${x.source_ref}]`, noi_dung: x.text })),
} : undefined;
