/* A01 điều phối Creative Studio (CEO 18/12/2026 "Làm cả hai"): 3 công cụ qua cổng công cụ A01, giống bộ video_*.
   Không thêm agent: A13 thiết kế, A14 (GPT) chấm; mọi cổng giữ nguyên (Product Lock, A14 ≥ 90, trần A13/A14/ngày, Gemini 3 lượt/ngày). */
import type { PoolClient } from "pg";
import type { AgentTool } from "@/core/ai/agent_loop";
import type { Evidence } from "@/v32/tools";
import { withOrg } from "@/lib/db";
import { creativeSettings } from "./settings";
import { startDesign } from "./flow";
import { submitForReview, useForContent } from "./store";
import { parseSearch, searchLibrary } from "./search";
import { CHANNEL_FORMATS, FORMATS, MODES, type Mode } from "./types";
import { PILLARS, isoWeek, loadPlans, proposePlan, type TopicInput } from "./plan";
import { learningSummary } from "./learning";
import { recentVideoStats } from "@/video/a01";
import { TEMPLATES } from "@/video/templates";

const ACTOR = "agent:A01";
const S = (props: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties: props, required, additionalProperties: false });
const CHANNELS = Object.keys(CHANNEL_FORMATS);
const A01_MODES = MODES.filter((m) => !["batch", "edit", "variant"].includes(m)) as Mode[];

export function creativeTools(orgId: string, db: <T>(fn: (c: PoolClient) => Promise<T>) => Promise<T>, ev: Evidence[]): AgentTool[] {
  return [
    { name: "anh_tao",
      description: `Đặt 1 ảnh marketing qua AI Creative Studio: A13 (Claude) thiết kế bằng template, sản phẩm là ẢNH THẬT đã duyệt theo mã (Product Lock), A14 (GPT) chấm ≥ 90 mới dùng được. ` +
        `Kênh: ${CHANNELS.join(", ")}. Khổ: ${Object.keys(FORMATS).join(", ")} (bỏ trống = khổ đầu của kênh). Chữ trên ảnh chỉ từ MES + claim đã duyệt; ảnh không gắn mã chỉ có tiêu đề. ` +
        `Truyền content_item_id để gắn ảnh vào bài khi A14 duyệt. Chi phí trừ trần ngày A13/A14 (CEO duyệt). Bị từ chối → đọc 'loi_a14', không đặt lại cùng yêu cầu trong lượt.`,
      input_schema: S({ yeu_cau: { type: "string", description: "mục tiêu ảnh, thông điệp chính (≤ 400 ký tự)" }, kenh: { type: "string", enum: CHANNELS }, kho: { type: "string", enum: Object.keys(FORMATS) },
        ma_san_pham: { type: "string" }, kieu: { type: "string", enum: A01_MODES }, bai_viet: { type: "string", description: "nội dung bài (khi kieu=from_article)" }, content_item_id: { type: "string" } }, ["yeu_cau", "kenh"]),
      run: async (i) => {
        const kenh = String(i.kenh);
        const kho = (i.kho as string) || CHANNEL_FORMATS[kenh]?.[0];
        if (!CHANNEL_FORMATS[kenh] || !kho) return { loi: `Kênh không hợp lệ: ${kenh}` };
        const s = await db((c) => creativeSettings(c));
        if (!s.enabled) return { loi: "Creative Studio đang tắt (cờ creative_studio.enabled)" };
        const ctx = { orgId, actor: ACTOR, role: "kmc_worker" as const };
        const kieu = (A01_MODES.includes(i.kieu as Mode) ? i.kieu : i.bai_viet ? "from_article" : i.ma_san_pham ? "product_studio" : "ad_design") as Mode;
        const d = await startDesign(ctx, { request: String(i.yeu_cau).slice(0, 400), mode: kieu, sku: (i.ma_san_pham as string) || null, channel: kenh,
          article: (i.bai_viet as string)?.slice(0, 6000) ?? null, format: kho, contentItemId: (i.content_item_id as string) || null });
        if (d.status === "needs_input") return { can_chon: d.needs_input, ghi_chu: "Gọi lại với ma_san_pham đúng" };
        const first = d.designs.find((x) => !x.blocking);
        if (!first) { ev.push({ tool: "anh_tao", status: "refused", detail: "Kiểm tra tự động chưa đạt" }); return { trang_thai: "kiem_tra_chua_dat", van_de: d.problems.slice(0, 5), chi_phi_vnd: d.cost_vnd }; }
        const rv = await submitForReview(orgId, ACTOR, first.doc_id);
        const cost = Math.round(d.cost_vnd + rv.cost_vnd);
        let gan: string | null = null;
        if (rv.decision === "APPROVED" && i.content_item_id) {
          gan = await db(async (c) => {
            const a = (await c.query("select v.render_asset_id from kmc.creative_docs d join kmc.creative_versions v on v.doc_id = d.id and v.version = d.current_version where d.id = $1", [first.doc_id])).rows[0];
            if (!a) return "không tìm thấy bản đã duyệt";
            try { await useForContent(c, orgId, a.render_asset_id, String(i.content_item_id), kenh); return null; } catch (e) { return (e as Error).message.slice(0, 200); }
          });
        }
        ev.push({ tool: "anh_tao", status: rv.decision === "APPROVED" ? "done" : "refused", detail: `Thiết kế ${first.doc_id}: A14 ${rv.decision} ${rv.total ?? "?"}/100` });
        return { doc_id: first.doc_id, a14: rv.decision, diem: rv.total, loi_a14: rv.decision === "APPROVED" ? [] : rv.notes.slice(0, 5), da_gan_bai: rv.decision === "APPROVED" && i.content_item_id ? (gan ?? "ok") : null,
          xem: `/creative?tab=edit&doc=${first.doc_id}`, chi_phi_vnd: cost, nen_ai: d.ai_background };
      } },
    { name: "ke_hoach_sang_tao",
      description: `Kế hoạch sáng tạo TUẦN (CEO 18/12/2026): chọn 2–3 chủ đề hấp dẫn người xem, lan tỏa tinh thần và sản phẩm KAVIX, theo 3 trụ: ${Object.entries(PILLARS).map(([k, v]) => `${k} = ${v}`).join("; ")}. ` +
        "Gọi KHÔNG có 'chu_de' để xem dữ liệu: kế hoạch các tuần trước + kết quả ảnh, hiệu quả video Fanpage gần đây, template/phong cách ảnh được A14 chấm cao, kho ảnh thật theo nhóm. " +
        "Gọi CÓ 'chu_de' để đề xuất: mỗi chủ đề {tru, chu_de, goc (câu chuyện/hook: vì sao người xem dừng lại, thông điệp), ma_san_pham?, ngay YYYY-MM-DD trong tuần, video_template?}. " +
        "Chỉ dùng dữ kiện đã duyệt (MES, claim); ưu tiên chủ đề có ảnh/cảnh quay thật. CEO duyệt trên /creative → hệ thống tự lên lịch video và dựng ảnh (A13 + A14) theo ngày; bài viết thì bạn giao W03 như thường.",
      input_schema: S({ chu_de: { type: "array", maxItems: 3, items: S({ tru: { type: "string", enum: Object.keys(PILLARS) }, chu_de: { type: "string" }, goc: { type: "string" },
        ma_san_pham: { type: "string" }, ngay: { type: "string" }, video_template: { type: "string", enum: Object.keys(TEMPLATES) } }, ["tru", "chu_de", "goc", "ngay"]) } }),
      run: (i) => db(async (c) => {
        if (Array.isArray(i.chu_de) && i.chu_de.length) {
          try {
            const p = await proposePlan(c, orgId, ACTOR, i.chu_de as TopicInput[]);
            ev.push({ tool: "ke_hoach_sang_tao", status: "done", detail: `Kế hoạch ${p.week}: ${p.topics.length} chủ đề chờ CEO duyệt` });
            return { tuan: p.week, trang_thai: "cho_ceo_duyet", chu_de: p.topics.map((t) => ({ tru: t.tru, chu_de: t.chu_de, ngay: t.ngay, video: t.video_template })), xem: "/creative?tab=overview" };
          } catch (e) { return { loi: (e as Error).message }; }
        }
        const sum = await learningSummary(c);
        return {
          tuan_nay: isoWeek(new Date()), tru: PILLARS, template_video: Object.fromEntries(Object.entries(TEMPLATES).map(([k, v]) => [k, (v as { name?: string }).name ?? k])),
          ke_hoach_gan_day: (await loadPlans(c)).slice(-4),
          video_fanpage_gan_day: await recentVideoStats(c),
          anh_template_tot: sum.templates.filter((t) => t.n >= 2).slice(0, 8), loi_anh_lap_lai: sum.repeated_issues.slice(0, 5),
          kho_anh_that: (await c.query("select coalesce(category,'chua_phan_loai') nhom, count(*)::int n from kmc.media_assets where kind = 'image' and approved and status <> 'archived' group by 1 order by 2 desc")).rows,
          anh_goc_san_pham: (await c.query("select sku, status from kmc.product_references order by sku limit 30")).rows,
        };
      }) },
    { name: "anh_thu_vien",
      description: "Tìm Thư viện ảnh bằng câu tiếng Việt (vd. 'ảnh F120 2x1.5 đã duyệt chưa dùng 30 ngày', 'ảnh nhà máy hiệu quả tốt nhất'). Trả mã ảnh, nhóm, ảnh thật/AI, điểm A14, số lần dùng, hiệu quả. Chỉ ảnh approved mới được đăng.",
      input_schema: S({ cau: { type: "string" } }, ["cau"]),
      run: (i) => db(async (c) => (await searchLibrary(c, parseSearch(String(i.cau)), 30))
        .map(({ id, title, category, origin, review_status, gpt_score, approved, width, height, product_codes, usage_count, last_used_at, performance }) =>
          ({ id, title, category, origin, review_status, gpt_score, approved, kho: width && height ? `${width}x${height}` : null, product_codes, usage_count, last_used_at, performance }))) },
    { name: "anh_xem",
      description: "Trạng thái thiết kế ảnh gần đây (hoặc 1 doc_id): kênh, mã SP, quyết định và điểm A14 mới nhất, chi phí brief; kèm trần ngày A13/A14 đã dùng.",
      input_schema: S({ doc_id: { type: "string" } }),
      run: (i) => db(async (c) => ({
        thiet_ke: (await c.query(
          `select d.id doc_id, d.title, b.channel, b.sku, b.cost_vnd, d.created_at, r.decision a14, r.total_score diem
             from kmc.creative_docs d left join kmc.creative_briefs b on b.id = d.brief_id
             left join lateral (select decision, total_score from kmc.creative_reviews x where x.doc_id = d.id order by x.created_at desc limit 1) r on true
            where ($1::uuid is null or d.id = $1) order by d.created_at desc limit 20`, [i.doc_id ?? null])).rows,
        ngan_sach_hom_nay: (await c.query(
          `select scope, limit_amount, spent, reserved from kmc.budgets where scope in ('ai:agent:A13:day','ai:agent:A14:day') and period_start = (now() at time zone 'Asia/Ho_Chi_Minh')::date`)).rows,
      })) },
  ];
}

/** Dùng trong test: chạy 1 công cụ với ngữ cảnh org (không cần phiên A01). */
export const creativeToolsForTest = (orgId: string, ev: Evidence[] = []) => creativeTools(orgId, (fn) => withOrg({ orgId, actor: ACTOR, role: "kmc_worker" }, fn), ev);
