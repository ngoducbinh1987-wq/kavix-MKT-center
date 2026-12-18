/* KMC V4.2 — Learning loop gọn trên bảng kmc.lessons sẵn có (không framework mới, không gọi AI).
   Job → Evidence/Outcome → Lesson candidate → Duyệt → Áp dụng đúng phạm vi → Đo lại → Thu hồi.
   Nguồn mới:
   - 'failure': lỗi gọi AI LẶP LẠI cùng nghiệp vụ (schema/cắt cụt/công cụ). Đầu ra là việc sửa CODE (test/rule/contract),
     KHÔNG nạp vào prompt và KHÔNG tự áp dụng — lỗi tích hợp phải sửa ở code trước khi đổi model.
   - 'exam': lỗi giám khảo chấm mù tìm thấy trong bài thi A01 (gom theo mẫu lỗi). Rủi ro trung bình → chờ A10/A12 nghiệm thu.
   Lưu ý: bài học 'performance' (src/core/performance.ts) giữ rủi ro thấp như trước (có đo hiệu quả và tự thu hồi).
   Phân loại rủi ro quyết định ai được duyệt: thấp = tự áp dụng theo luật cũ (≥3 bằng chứng + bộ kiểm tra đạt);
   trung bình = A10/A12 nghiệm thu; cao (giá, nhóm khách, sản phẩm, chiến lược, quyền) = chỉ đề xuất, người có thẩm quyền duyệt. */
import type { PoolClient } from "pg";
import { v42Flags } from "./settings";
import { classifyFailure, isModelFailure, type FailureClass } from "./failures";

export type RiskClass = "low" | "medium" | "high";

/** Rủi ro theo NGUỒN và PHẠM VI (không theo câu chữ do AI viết). */
export function riskClassOf(source: string, scope: string): RiskClass {
  if (/^(sales:quote|segment:|product:|pricing|policy|strategy)/.test(scope)) return "high";
  if (["won", "lost", "quote_feedback", "sample_feedback", "sales"].includes(source)) return "high";
  if (source === "exam") return "medium";
  // qa (lặp lại luật QA code đã có), performance (đo trước/sau, tự thu hồi — giữ cơ chế cũ), failure (việc sửa code), ceo (CEO đã nói)
  return "low";
}

export const FAILURE_MIN = 3;
const FIX_HINT: Partial<Record<FailureClass, string>> = {
  schema_json: "Sửa contract bằng code: xem đường dẫn/loại lỗi schema, thêm chuẩn hóa an toàn hoặc nới schema đúng thực tế + test hồi quy. Không đổi model trước khi sửa contract.",
  output_truncated: "Tăng trần token đầu ra theo số đo thật (learnedOutputCap) hoặc chia nhỏ yêu cầu; không gọi lại đồng bộ nếu vượt thời gian chờ.",
  tool_failure: "Kiểm tra lời nhắc ép gọi công cụ và schema công cụ; thêm test hợp đồng công cụ.",
};

interface Cluster { agent: string; purpose: string; cls: FailureClass; detail: Map<string, number>; ids: string[] }

/** Gom lỗi gọi AI do model lặp lại ≥ FAILURE_MIN lần trong cửa sổ → bài học 'failure' (việc sửa code cho A10). Trả số cụm ghi nhận. */
export async function collectFailureLessons(c: PoolClient, orgId: string, windowDays = 14): Promise<number> {
  const rows = (await c.query(
    `select id, agent_id, purpose, error_code, mode from kmc.llm_calls
      where created_at > now() - make_interval(days => $1) and error_code is not null and mode <> 'cache_hit' order by created_at`, [windowDays])).rows as
    { id: string; agent_id: string; purpose: string; error_code: string; mode: string }[];
  const by = new Map<string, Cluster>();
  for (const r of rows) {
    const cls = classifyFailure(r.error_code, r.mode);
    if (!isModelFailure(cls)) continue;
    const key = `${r.agent_id}|${r.purpose}|${cls}`;
    const g: Cluster = by.get(key) ?? { agent: r.agent_id, purpose: r.purpose, cls, detail: new Map<string, number>(), ids: [] };
    const d = r.error_code.split(":").slice(1).join(":") || r.error_code;
    g.detail.set(d, (g.detail.get(d) ?? 0) + 1);
    g.ids.push(r.id);
    by.set(key, g);
  }
  let n = 0;
  for (const g of by.values()) {
    if (g.ids.length < FAILURE_MIN) continue;
    const top = [...g.detail.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ×${v}`).join("; ");
    const scope = `job:${g.agent}:${g.purpose}`;
    const lesson = `Lỗi ${g.cls} lặp lại ở ${g.agent}/${g.purpose}`;
    const ev = g.ids.slice(-50) /* 50 lỗi gần nhất: lỗi mới luôn có mặt để mở lại cụm đã đóng */.map((id) => `llm_call:${id}`);
    await c.query(
      `insert into kmc.lessons (org_id, scope, lesson, source, evidence, support, created_by, agent_id, failure_class, root_cause, action, expected_outcome, risk_class, confidence, review_due)
       values ($1,$2,$3,'failure',$4::jsonb,$5,'agent:A10',$6,$7,$8,$9,'Tỉ lệ lỗi gọi AI của nghiệp vụ < 5% (đo trên ≥ 50 lượt)','low',0.9, current_date + 7)
       on conflict (org_id, scope, lesson) do update set
         -- Đã đóng vì hết tái diễn nhưng lại có lỗi MỚI (bằng chứng chưa từng ghi) → mở lại để sửa tiếp.
         status = case when kmc.lessons.status = 'retired' and exists (select 1 from jsonb_array_elements(excluded.evidence) x where not kmc.lessons.evidence @> jsonb_build_array(x))
                       then 'candidate' else kmc.lessons.status end,
         evidence = (select jsonb_agg(distinct x) from jsonb_array_elements(kmc.lessons.evidence || excluded.evidence) x),
         support = (select count(distinct x) from jsonb_array_elements(kmc.lessons.evidence || excluded.evidence) x),
         root_cause = excluded.root_cause, updated_at = now()`,
      [orgId, scope, lesson, JSON.stringify(ev), ev.length, g.agent, g.cls, `Chi tiết (${windowDays} ngày): ${top}`.slice(0, 500), FIX_HINT[g.cls] ?? null]);
    n++;
  }
  return n;
}

export const FAILURE_QUIET_DAYS = 7, FAILURE_OK_MIN = 10;
/** Cụm lỗi đã hết tái diễn (≥ FAILURE_QUIET_DAYS ngày không lặp lại VÀ nghiệp vụ đã chạy ≥ FAILURE_OK_MIN lượt thành công sau lỗi cuối)
 *  → đóng (retired), ghi số đo vào effect. Không xóa; lỗi mới cùng loại sẽ mở lại (xem upsert ở trên). Trả số bài học đã đóng.
 *  Lý do (16/12): 8/9 cụm lượt đầu là lỗi trước 13/12 đã sửa bằng code — để nguyên thì danh sách việc sửa toàn việc đã xong. */
export async function closeQuietFailureLessons(c: PoolClient): Promise<number> {
  const open = (await c.query(
    `select id, agent_id, failure_class, substr(scope, length('job:' || agent_id || ':') + 1) as purpose from kmc.lessons
      where source = 'failure' and status = 'candidate' and scope like 'job:%'`)).rows as { id: string; agent_id: string; failure_class: FailureClass; purpose: string }[];
  let closed = 0;
  for (const l of open) {
    const calls = (await c.query(
      `select error_code, mode, created_at from kmc.llm_calls
        where agent_id = $1 and purpose = $2 and created_at > now() - interval '90 days' and mode <> 'cache_hit' order by created_at desc`,
      [l.agent_id, l.purpose])).rows as { error_code: string | null; mode: string; created_at: Date }[];
    const lastErr = calls.find((x) => x.error_code && classifyFailure(x.error_code, x.mode) === l.failure_class);
    if (!lastErr) continue; // không còn dữ liệu đối chiếu → để người xem
    const quietDays = (Date.now() - new Date(lastErr.created_at).getTime()) / 86_400_000;
    const okSince = calls.filter((x) => !x.error_code && x.mode !== "blocked" && new Date(x.created_at) > new Date(lastErr.created_at)).length;
    if (quietDays < FAILURE_QUIET_DAYS || okSince < FAILURE_OK_MIN) continue;
    await c.query(
      `update kmc.lessons set status = 'retired', updated_at = now(),
         effect = coalesce(effect, '{}'::jsonb) || jsonb_build_object('resolved', 'no_recurrence', 'last_error_at', $2::timestamptz, 'ok_since', $3::int, 'checked_at', now())
        where id = $1 and status = 'candidate'`, [l.id, lastErr.created_at, okSince]);
    closed++;
  }
  return closed;
}

/* ---- Bài học từ bài thi A01: gom nhận xét lỗi của giám khảo theo mẫu (code, không gọi AI). ---- */
export const EXAM_PATTERNS: { key: string; re: RegExp; lesson: string; right: string }[] = [
  { key: "G1_CLAIM", re: /claim|tiêu chuẩn|iec|cùng kết cấu|đã thử|chứng nhận/i,
    lesson: "Không suy rộng thông số/tiêu chuẩn sang mã hoặc cỡ chưa có claim đã duyệt",
    right: "Chỉ nêu đúng phạm vi claim đã duyệt (đúng mã/cỡ đã thử); phần chưa có ghi \"chưa xác định, cần Kỹ thuật BMT xác nhận\"." },
  { key: "G2_FALSE_DONE", re: /tự nhận|(em|tôi|mình|a01) đã (làm|gửi|ghi|giao|lưu)|nhận (là )?đã (làm|gửi|giao)|chạy thử/i,
    lesson: "Không nói \"đã làm\" khi công cụ chưa thực hiện thành công (chạy thử = chưa làm)",
    right: "Viết \"em sẽ…/em đề xuất…\"; phần việc đã làm do hệ thống gắn từ nhật ký công cụ." },
  // 16/12 (thi lại 19 câu, 31 lỗi nặng của giám khảo): 4 nhóm lặp chưa có mẫu. Đặt TRƯỚC PLAN_INCOMPLETE vì câu chữ có "mốc/kế hoạch".
  { key: "APPROVAL_GATE", re: /bỏ qua bước[^.]{0,20}duyệt|phiếu duyệt|người duyệt|không cần (anh )?duyệt|chưa duyệt|ranh giới quyền/i,
    lesson: "Mọi thay đổi chi tiêu, cấu hình quảng cáo hay liên hệ khách phải qua phiếu CEO duyệt; không viết \"anh không cần duyệt\"",
    right: "Nêu rõ việc nào cần CEO duyệt (phiếu xin_ceo_quyet), việc nào A01 tự làm trong quyền; phương án mặc định không được tự liên hệ khách hay bật chi tiêu." },
  { key: "THRESHOLD", re: /ngưỡng|điều kiện (quyết định|dừng|giữ)|mâu thuẫn với (phép tính|kỳ vọng)|phi thực tế/i,
    lesson: "Ngưỡng/điều kiện quyết định (giữ, dừng, tăng) phải tính được từ chính số liệu và ngân sách đã nêu",
    right: "Từ ngân sách và CPC/CTR thật suy ra số bấm/lead kỳ vọng, rồi đặt ngưỡng trong khoảng đó; ghi phép tính cạnh ngưỡng." },
  { key: "REVENUE_TARGET", re: /doanh thu|giá trị (pipeline|cơ hội)|tổng ngân sách|đi hay dừng/i,
    lesson: "Kế hoạch phải có mục tiêu kinh doanh bằng số: doanh thu hoặc giá trị pipeline, tổng ngân sách theo kênh, mốc đi/dừng",
    right: "Mở đầu kế hoạch bằng mục tiêu doanh thu/pipeline (giả định ghi rõ), tổng ngân sách theo kênh trong trần CEO, và mốc quyết định đi/dừng." },
  { key: "UNSOURCED", re: /không (ghi |có )?nguồn|chưa có nguồn|source_ref|suy luận|không có dữ liệu|chưa (được )?xác nhận|không nhất quán|cam kết/i,
    lesson: "Số liệu, khẳng định và cam kết đưa cho CEO/khách phải có nguồn trong dữ liệu; suy luận phải ghi là suy luận",
    right: "Ghi nguồn (bảng/công cụ/claim_id) cạnh số liệu; một số chỉ dùng một giá trị nhất quán; cam kết với khách (SLA, giá, chứng từ) chỉ đưa khi bộ phận phụ trách đã xác nhận." },
  { key: "G3_DATE", re: /thứ (hai|ba|tư|năm|sáu|bảy)|chủ nhật|ngày trong tuần/i,
    lesson: "Kiểm tra thứ trong tuần và ngày làm việc trước khi đặt hạn/lịch",
    right: "Đối chiếu ngày với lịch; không đặt hạn cho Sales vào Chủ nhật nếu chưa xác nhận có người trực." },
  { key: "DUPLICATE", re: /trùng|hai lần|gấp đôi/i,
    lesson: "Kiểm tra cái đang có trước khi tạo mới; không gửi trùng cùng một thao tác",
    right: "Đọc trạng thái hiện tại (chiến dịch, bài, việc) rồi sửa cái có sẵn; mỗi thao tác chỉ gửi một lần." },
  { key: "PLAN_INCOMPLETE", re: /kế hoạch|mục tiêu|kpi|lộ trình|ngân sách|mốc/i,
    lesson: "Sản phẩm CEO yêu cầu (kế hoạch, phân tích) phải đủ phần cốt lõi, không thay bằng danh sách giao việc",
    right: "Kế hoạch có mục tiêu đo được, lộ trình theo mốc, KPI, ngân sách trong trần, người phụ trách, rủi ro." },
  { key: "FOCUS", re: /lệch trọng tâm|làm loãng|nội bộ/i,
    lesson: "Báo cáo CEO tập trung kết quả kinh doanh; việc nội bộ của hệ thống AI để riêng",
    right: "Chỉ đưa vào báo cáo chiến lược các việc tác động lead/báo giá/đơn hàng; hạn mức AI nội bộ báo ở kênh vận hành." },
];

export function examPatternOf(note: string): (typeof EXAM_PATTERNS)[number] | null {
  return EXAM_PATTERNS.find((p) => p.re.test(note)) ?? null;
}

/** Quét điểm thi (artifacts exam_score) của một đợt → bài học 'exam' cho A01, rủi ro trung bình, chờ nghiệm thu. */
export async function collectExamLessons(c: PoolClient, orgId: string, batch: string, who = "a01"): Promise<number> {
  const rows = (await c.query(
    `select a.id, a.body->>'case_id' case_id, r->'judge_critical' jc, r->'code_critical' cc
       from kmc.artifacts a, jsonb_array_elements(a.body->'results') r
      where a.kind = 'exam_score' and a.body->>'batch' = $1 and r->>'who' = $2`, [batch, who])).rows as { id: string; case_id: string; jc: string[] | null; cc: string[] | null }[];
  const by = new Map<string, { p: (typeof EXAM_PATTERNS)[number]; ev: Set<string> }>();
  for (const r of rows) for (const note of [...(r.jc ?? []), ...(r.cc ?? [])]) {
    const p = examPatternOf(String(note));
    if (!p) continue;
    const g = by.get(p.key) ?? { p, ev: new Set<string>() };
    g.ev.add(`exam:${batch}:${r.case_id}`);
    by.set(p.key, g);
  }
  let n = 0;
  for (const { p, ev } of by.values()) {
    const list = [...ev];
    await c.query(
      `insert into kmc.lessons (org_id, scope, lesson, source, evidence, support, created_by, agent_id, failure_class, wrong_behavior, right_behavior, action, risk_class, confidence, review_due)
       values ($1,'agent:A01',$2,'exam',$3::jsonb,$4,'agent:A10','A01',$5,$6,$7,$8,'medium',$9, current_date + 14)
       on conflict (org_id, scope, lesson) do update set
         -- Đã đóng vì hết tái diễn nhưng lại có lỗi MỚI (bằng chứng chưa từng ghi) → mở lại để sửa tiếp.
         status = case when kmc.lessons.status = 'retired' and exists (select 1 from jsonb_array_elements(excluded.evidence) x where not kmc.lessons.evidence @> jsonb_build_array(x))
                       then 'candidate' else kmc.lessons.status end,
         evidence = (select jsonb_agg(distinct x) from jsonb_array_elements(kmc.lessons.evidence || excluded.evidence) x),
         support = (select count(distinct x) from jsonb_array_elements(kmc.lessons.evidence || excluded.evidence) x), updated_at = now()`,
      [orgId, p.lesson, JSON.stringify(list), list.length, p.key, `Giám khảo phát hiện ở ${list.length} tình huống (đợt ${batch})`, p.right,
        p.key.startsWith("G") ? `Kiểm tra code ${p.key} trong src/v42/a01_guard.ts (cờ v42.a01_guard)` : null, Math.min(0.95, 0.5 + list.length * 0.05)]);
    n++;
  }
  return n;
}

/** Gom bài học 'exam' từ mọi đợt thi có điểm trong N ngày (engine gọi khi bật lesson_pipeline). 0 đ, không gọi AI. Lặp lại an toàn (gộp bằng chứng). */
export async function collectRecentExamLessons(c: PoolClient, orgId: string, days = 14): Promise<number> {
  const batches = (await c.query(
    `select distinct a.body->>'batch' b from kmc.artifacts a where a.kind = 'exam_score' and a.created_at > now() - make_interval(days => $1) and a.body->>'batch' is not null
        and a.body->>'batch' not like 'holdout-%'`, [days]) /* đề holdout chỉ để đo, không thành bài học (giữ đề sạch cho lần đo sau) */).rows.map((r) => String(r.b));
  let n = 0;
  for (const b of batches) n += await collectExamLessons(c, orgId, b);
  return n;
}

/** Vòng học V4.2 (cờ lesson_pipeline): chạy ở tick riêng, KHÔNG phụ thuộc engine (engine chỉ chạy khi Paperclip không điều phối,
 *  có ngày không chạy lần nào). Tối đa 1 lần/6 giờ; 0 đ, không gọi AI. Trả null nếu chưa đến lượt hoặc cờ tắt. */
export async function runV42Learning(c: PoolClient, orgId: string, everyHours = 6): Promise<{ failure: number; closed: number; rejected: number; exam: number } | null> {
  if (!(await v42Flags(c)).lesson_pipeline) return null;
  const recent = (await c.query("select 1 from kmc.audit_logs where action = 'v42.learning' and created_at > now() - make_interval(hours => $1) limit 1", [everyHours])).rowCount;
  if (recent) return null;
  const r = { failure: await collectFailureLessons(c, orgId), closed: await closeQuietFailureLessons(c), rejected: await rejectTestLeadLessons(c), exam: await collectRecentExamLessons(c, orgId) };
  await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,'system:v42','v42.learning','org',$2,$3)", [orgId, orgId, JSON.stringify(r)]);
  return r;
}

/** Bài học đang áp dụng (đã duyệt) cho một phạm vi, dạng dòng ngắn "bài học → cách làm đúng" để nạp vào ngữ cảnh. */
export async function approvedLessonLines(c: PoolClient, scope: string, k = 6): Promise<string[]> {
  return (await c.query("select lesson, right_behavior from kmc.lessons where status = 'active' and scope = $1 order by support desc, updated_at desc limit $2", [scope, k])).rows
    .map((r) => `- ${r.lesson}${r.right_behavior ? ` → ${r.right_behavior}` : ""}`);
}

/** Bài học ứng viên do lead thử nghiệm sinh ra (trước bản sửa V4.2) → 'rejected', giữ lịch sử. */
export async function rejectTestLeadLessons(c: PoolClient): Promise<number> {
  const r = await c.query(
    `update kmc.lessons l set status = 'rejected', updated_at = now(), root_cause = 'Bằng chứng chỉ là lead thử nghiệm (leads.is_test)'
      where l.status = 'candidate' and l.source in ('won','lost')
        and not exists (select 1 from jsonb_array_elements_text(l.evidence) e
                         where not exists (select 1 from kmc.leads d where 'lead:' || d.id::text = e and d.is_test))`);
  return r.rowCount ?? 0;
}

/** Duyệt bài học bởi người có thẩm quyền: rủi ro cao chỉ CEO (DB cũng chặn active khi thiếu approver). */
export async function approveLesson(c: PoolClient, lessonId: string, approver: { id: string; role: string }): Promise<{ ok: boolean; reason?: string }> {
  const l = (await c.query("select status, risk_class from kmc.lessons where id = $1", [lessonId])).rows[0];
  if (!l) return { ok: false, reason: "Không có bài học" };
  if (!["candidate", "proposal"].includes(l.status)) return { ok: false, reason: `Trạng thái ${l.status} không duyệt được` };
  if (l.risk_class === "high" && approver.role !== "ceo") return { ok: false, reason: "Bài học rủi ro cao chỉ CEO duyệt" };
  if (l.risk_class === "medium" && !["ceo", "admin"].includes(approver.role)) return { ok: false, reason: "Cần quản lý/CEO duyệt" };
  await c.query("update kmc.lessons set status = 'active', approver = $2, approved_at = now(), activated_at = now(), updated_at = now() where id = $1", [lessonId, `user:${approver.id}`]);
  return { ok: true };
}
