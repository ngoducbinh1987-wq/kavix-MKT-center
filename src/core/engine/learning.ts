/* Tự cải tiến (KMC 2.0), toàn bộ bằng SQL/rule — không gọi AI.
   1. Thu kết quả thật: lead thắng/thua (lý do), phản hồi mẫu, phản hồi báo giá, lỗi QA lặp lại.
   2. Gom thành bài học "ứng viên" theo phạm vi (nhóm khách, quy trình) kèm bằng chứng và số lần lặp.
   3. Bài học có >= 3 trường hợp → chạy lại bộ kiểm tra năng lực; còn đạt >= 85 mới chuyển "đang áp dụng".
   4. Bài học đang áp dụng được đưa vào nhiệm vụ tiếp theo đúng phạm vi (vd A04 viết bài tránh lỗi QA hay gặp). */
import type { PoolClient } from "pg";
import { SUITES, runSuite, PASS_MARK } from "@/core/evals/suites";
import { riskClassOf } from "@/v42/learning";

export const MIN_SUPPORT = 3;

interface Obs { scope: string; lesson: string; source: string; ref: string }

async function upsert(c: PoolClient, orgId: string, o: Obs): Promise<boolean> {
  const r = await c.query(
    `insert into kmc.lessons (org_id, scope, lesson, source, evidence, support, created_by, risk_class) values ($1,$2,$3,$4,jsonb_build_array($5::text),1,'agent:A10',$6)
     on conflict (org_id, scope, lesson) do update set
       evidence = case when kmc.lessons.evidence ? $5 then kmc.lessons.evidence else kmc.lessons.evidence || jsonb_build_array($5::text) end,
       support = case when kmc.lessons.evidence ? $5 then kmc.lessons.support else kmc.lessons.support + 1 end, updated_at = now()
     returning (xmax = 0) inserted`, [orgId, o.scope, o.lesson.slice(0, 300), o.source, o.ref, riskClassOf(o.source, o.scope)]);
  return !!r.rowCount;
}

/** Quét kết quả 60 ngày gần nhất. Mỗi bằng chứng chỉ tính 1 lần (evidence chứa ref). */
export async function collectLessons(c: PoolClient, orgId: string): Promise<number> {
  const obs: Obs[] = [];
  for (const r of (await c.query(`select l.id, l.stage, l.lost_reason, coalesce(co.category, l.lead_type) seg from kmc.leads l left join kmc.companies co on co.id = l.company_id
                                   where l.stage in ('won','lost') and l.updated_at > now() - interval '60 days'
                                     and not coalesce(l.is_test, false) and l.merged_into is null`)).rows) { // V4.2: lead thử nghiệm/đã gộp không phải kết quả bán hàng
    if (r.stage === "lost" && r.lost_reason) obs.push({ scope: `segment:${r.seg}`, lesson: `Thua vì: ${String(r.lost_reason).trim().toLowerCase()}`, source: "lost", ref: `lead:${r.id}` });
    if (r.stage === "won") obs.push({ scope: `segment:${r.seg}`, lesson: "Nhóm khách này đã chốt được đơn — ưu tiên liên hệ nhóm tương tự", source: "won", ref: `lead:${r.id}` });
  }
  for (const r of (await c.query(`select s.id, s.product_code, s.result, s.feedback from kmc.samples s where s.result is not null and s.updated_at > now() - interval '60 days'`)).rows)
    obs.push({ scope: `product:${String(r.product_code).split("-")[0]}`, lesson: `Phản hồi mẫu ${r.result === "positive" ? "tốt" : r.result === "negative" ? "chưa đạt" : "trung bình"}${r.feedback ? `: ${String(r.feedback).trim().toLowerCase().slice(0, 120)}` : ""}`, source: "sample_feedback", ref: `sample:${r.id}` });
  for (const r of (await c.query(`select q.id, q.status, q.feedback from kmc.quotes q where q.status in ('rejected','accepted') and q.feedback is not null and q.updated_at > now() - interval '60 days'`)).rows)
    obs.push({ scope: "sales:quote", lesson: `Báo giá ${r.status === "accepted" ? "được chấp nhận" : "bị từ chối"}: ${String(r.feedback).trim().toLowerCase().slice(0, 120)}`, source: "quote_feedback", ref: `quote:${r.id}` });
  // Lỗi QA lặp lại trên bài viết → bài học cho A04 (viết đúng ngay từ đầu = bớt vòng sửa = bớt token).
  for (const r of (await c.query(`select q.id, f->>'rule' rule, f->>'message' msg from kmc.qa_checks q, jsonb_array_elements(q.findings) f
                                   where q.verdict = 'fail' and q.artifact_type = 'content_version' and f->>'severity' = 'fail' and q.reviewed_at > now() - interval '60 days'`)).rows) {
    const lesson = QA_LESSON[String(r.rule)];
    if (lesson) obs.push({ scope: "workflow:W03", lesson, source: "qa", ref: `qa:${r.id}:${r.rule}` });
  }
  let n = 0;
  for (const o of obs) if (await upsert(c, orgId, o)) n++;
  return n;
}

const QA_LESSON: Record<string, string> = {
  R1_STANDARD_NO_CLAIM: "Không nêu tiêu chuẩn/chứng nhận (IEC, TCVN, EN…) nếu không có claim đã duyệt cho đúng mã",
  R3_ABSOLUTE: "Không dùng từ tuyệt đối: tốt nhất, hàng đầu, số 1, tuyệt đối an toàn",
  R4_COMMITMENT: "Không hứa hẹn bảo hành, giao hàng, giá khi chưa có chính sách đã duyệt",
  R5_URL_UNVERIFIED: "Chỉ chèn link có thật trên kavix.vn (trang liên hệ, trang sản phẩm đã có)",
  R6_CTA_MISSING: "Luôn kết bài bằng lời mời nhận báo giá KAVIX có link liên hệ",
  R12_INTERNAL: "Không để câu chữ nội bộ (claim, SKU, cần xác minh, thiếu dữ liệu) lọt vào bài",
  AI_REVIEW: "Mọi thông số kỹ thuật của KAVIX phải lấy từ claim/tài liệu đã duyệt, không suy rộng sang mã khác",
};

/** Ứng viên đủ bằng chứng → kiểm thử (bộ năng lực phải còn đạt) → áp dụng. Trả về số bài học mới áp dụng.
 *  V4.2: chỉ bài học RỦI RO THẤP được tự áp dụng. Rủi ro cao (giá, nhóm khách, sản phẩm, chiến lược) → 'proposal' chờ người có thẩm quyền duyệt;
 *  rủi ro trung bình (hành vi Agent từ bài thi) → giữ 'candidate' chờ A10/A12 nghiệm thu. */
export async function promoteLessons(c: PoolClient, orgId: string): Promise<number> {
  await c.query("update kmc.lessons set status = 'proposal', updated_at = now() where status = 'candidate' and risk_class = 'high' and support >= $1", [MIN_SUPPORT]);
  const cand = (await c.query("select id, scope, lesson, support from kmc.lessons where status = 'candidate' and risk_class = 'low' and source <> 'failure' and support >= $1", [MIN_SUPPORT])).rows;
  if (!cand.length) return 0;
  const results = Object.keys(SUITES).map(runSuite);
  const worst = Math.min(...results.map((r) => r.score));
  let n = 0;
  for (const l of cand) {
    if (worst < PASS_MARK) { await c.query("update kmc.lessons set test_score = $2, updated_at = now() where id = $1", [l.id, worst]); continue; }
    await c.query("update kmc.lessons set status = 'active', test_score = $2, activated_at = now(), updated_at = now() where id = $1", [l.id, worst]);
    await c.query("insert into kmc.a01_decisions (org_id, agent_id, level, action, reason, detail) values ($1,'A01','a01','accept',$2,$3)",
      [orgId, `Áp dụng bài học (${l.support} trường hợp, kiểm tra năng lực thấp nhất ${worst}/100): ${l.lesson}`, JSON.stringify({ lesson_id: l.id, scope: l.scope })]);
    n++;
  }
  return n;
}

/** Bài học đang áp dụng cho một phạm vi (đưa vào nhiệm vụ tiếp theo). */
export async function activeLessons(c: PoolClient, scope: string, limit = 6): Promise<string[]> {
  return (await c.query("select lesson from kmc.lessons where status = 'active' and scope = $1 order by support desc limit $2", [scope, limit])).rows.map((r) => r.lesson as string);
}

/** V2.1: đo hiệu quả bài học trên ĐẦU RA THẬT (không chỉ bộ test cố định).
 *  Với bài học từ QA (phạm vi W03): tỉ lệ bản nháp đầu (version 1) bị chặn bởi đúng lỗi đó, trước và sau khi áp dụng.
 *  Đủ mẫu (≥ MIN_AFTER bản sau áp dụng): giảm → hiệu quả; tăng rõ → không hiệu quả → A01 thu hồi, ghi quyết định. */
export const MIN_AFTER = 5;
export async function measureLessonEffects(c: PoolClient, orgId: string): Promise<{ measured: number; retired: number }> {
  const rules = Object.entries(QA_LESSON);
  const ls = (await c.query("select id, lesson, activated_at from kmc.lessons where status = 'active' and source = 'qa' and scope = 'workflow:W03' and activated_at is not null")).rows;
  let measured = 0, retired = 0;
  for (const l of ls) {
    const codes = rules.filter(([, txt]) => txt === l.lesson).map(([code]) => code);
    if (!codes.length) continue;
    const r = (await c.query(`
      with first_drafts as (
        select q.id, q.reviewed_at, q.findings from kmc.qa_checks q join kmc.content_versions v on v.id = q.artifact_ref
          join kmc.content_items ci on ci.id = v.content_item_id
         where v.version = 1 and q.mode like 'rules%' and q.reviewed_at > $1::timestamptz - interval '30 days')
      select (reviewed_at >= $1) after, count(*)::int n,
             count(*) filter (where exists (select 1 from jsonb_array_elements(findings) f where f->>'rule' = any($2) and f->>'severity' = 'fail'))::int hit
        from first_drafts group by 1`, [l.activated_at, codes])).rows as { after: boolean; n: number; hit: number }[];
    const b = r.find((x) => !x.after) ?? { n: 0, hit: 0 }, a = r.find((x) => x.after) ?? { n: 0, hit: 0 };
    const rb = b.n ? b.hit / b.n : null, ra = a.n ? a.hit / a.n : null;
    let verdict = "measuring";
    if (a.n >= MIN_AFTER && rb !== null && ra !== null) verdict = ra < rb ? "effective" : ra > rb + 0.1 ? "ineffective" : "no_change";
    const effect = { rules: codes, before: { drafts: b.n, blocked: b.hit, rate: rb }, after: { drafts: a.n, blocked: a.hit, rate: ra }, verdict, measured_at: new Date().toISOString() };
    await c.query("update kmc.lessons set effect = $2, updated_at = now() where id = $1", [l.id, JSON.stringify(effect)]);
    measured++;
    if (verdict === "ineffective") {
      await c.query("update kmc.lessons set status = 'retired', updated_at = now() where id = $1", [l.id]);
      await c.query("insert into kmc.a01_decisions (org_id, agent_id, level, action, reason, detail) values ($1,'A01','a01','retire',$2,$3)",
        [orgId, `Thu hồi bài học không hiệu quả trên bài thật (lỗi ${codes.join(",")}: ${Math.round(rb! * 100)}% → ${Math.round(ra! * 100)}%): ${l.lesson}`, JSON.stringify({ lesson_id: l.id, effect })]);
      retired++;
    }
  }
  return { measured, retired };
}
