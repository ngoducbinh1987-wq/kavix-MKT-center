import { appUrl } from "@/core/mailer";
import { importCompanies, parseCsv, rescoreCompany, getScoreTargets, toCsv } from "@/core/dealer/import";
import type { RawCompany } from "@/core/dealer/normalize";
import { normalizeProvince } from "@/core/dealer/provinces";
import { pickSalesOwner } from "@/core/leads";
import { safeFetch } from "@/core/research/fetch";
import { out, saveArtifact, runArtifact, notifyRoles, type Handler } from "./ctx";
import { hashJson } from "@/lib/util";

const COLS: Record<keyof RawCompany, string[]> = {
  legal_name: ["legal_name", "ten_doanh_nghiep", "ten", "name", "company", "tên doanh nghiệp"],
  tax_code: ["tax_code", "mst", "ma_so_thue", "mã số thuế"],
  website: ["website", "web"],
  email: ["email"],
  business_phone: ["business_phone", "phone", "dien_thoai", "điện thoại"],
  address: ["address", "dia_chi", "địa chỉ"],
  province: ["province", "tinh", "tỉnh"],
  category: ["category", "nhom", "nhóm"],
  description: ["description", "mo_ta", "mô tả", "nganh_nghe"],
  source_url: ["source_url", "nguon", "nguồn", "url"],
  source_name: ["source_name", "ten_nguon"],
  captured_at: ["captured_at", "ngay_thu_thap"],
};

export function rowsFromCsv(text: string): RawCompany[] {
  return parseCsv(text).map((r) => {
    const o: Record<string, string | null> = {};
    for (const [k, alts] of Object.entries(COLS)) o[k] = alts.map((a) => r[a]).find((v) => v !== undefined && v !== "") ?? null;
    return o as unknown as RawCompany;
  });
}

/** Concrete ways to get dealer sources — A07 never just says "no data". */
function sourceProposals(provinces: string[]) {
  const where = provinces.join(", ");
  const base = appUrl();
  return [
    { type: "create_task", owner_role: "sales", due_in_hours: 48, description: `Sales tải CSV doanh nghiệp PCCC/M&E/điện tại ${where} (cột: tên, tỉnh, website hoặc URL nguồn, SĐT công ty) tại ${base}/crm?tab=import — A07 tự chuẩn hóa, gộp trùng, chấm điểm.` },
    { type: "create_task", owner_role: "ceo", due_in_hours: 48, description: `Hoặc giao kèm website doanh nghiệp: «Phát triển đại lý tại ${provinces[0] ?? "Hà Nội"}: https://… , https://…» — A07 tự đọc trang và lập hồ sơ.` },
    { type: "create_task", owner_role: "marketing", due_in_hours: 72, description: `Hoặc nghiên cứu nguồn trước (A02): «Nghiên cứu thị trường đại lý điện/PCCC tại ${where}: <URL danh bạ, hiệp hội, sàn B2B>».` },
  ];
}

/** A07 — import / verify / dedupe / score. Never contacts anyone. */
export const a07Prospect: Handler = async (h) => {
  const inp = h.task.input_json as { rows?: RawCompany[]; csv_text?: string; company_urls?: string[]; provinces?: string[]; source_name?: string };
  let rows: RawCompany[] = [...(inp.rows ?? []), ...(inp.csv_text ? rowsFromCsv(inp.csv_text) : [])];
  const warnings: string[] = [];
  const evidence: { source_ref: string; captured_at: string; fact: string; confidence: number; is_inference: boolean }[] = [];
  for (const url of (inp.company_urls ?? []).slice(0, 30)) {
    await h.checkpoint();
    try {
      const p = await safeFetch(url);
      rows.push({ legal_name: p.title.split(/[|–-]/)[0].trim(), website: p.finalUrl, description: p.text.slice(0, 600), source_url: p.finalUrl, source_name: new URL(p.finalUrl).hostname, captured_at: p.capturedAt });
      evidence.push({ source_ref: p.finalUrl, captured_at: p.capturedAt, fact: `Trang doanh nghiệp: ${p.title}`, confidence: 0.6, is_inference: false });
      warnings.push(`${url}: tên lấy từ tiêu đề trang — cần Sales xác minh tên pháp lý`);
    } catch (e) {
      warnings.push(`Không thu thập được ${url}: ${(e as Error).message}`);
    }
  }
  const provinces = (inp.provinces ?? []).map((p) => normalizeProvince(p)).filter(Boolean) as string[];
  rows = rows.slice(0, 2000);

  return h.db(async (c) => {
    if (!rows.length) {
      if (!provinces.length) {
        return out({ status: "blocked", summary: "Không có nguồn doanh nghiệp và chưa có tỉnh để lọc CRM.", missing_inputs: ["CSV doanh nghiệp từ Sales hoặc nguồn công khai được phép (cột bắt buộc: tên, URL nguồn)", "Hoặc danh sách website doanh nghiệp"],
          proposed_actions: sourceProposals(["các tỉnh mục tiêu"]) });
      }
      // No new source: re-score and prioritise what is already in CRM for those provinces.
      const targets = await getScoreTargets(c);
      const ids = (await c.query("select id from kmc.companies where province = any($1) and status not in ('merged','rejected') order by created_at desc limit 500", [provinces])).rows.map((r) => r.id as string);
      for (const id of ids) await rescoreCompany(c, id, targets);
      const body = { stats: { received: 0, created: 0, merged_exact: 0, sent_to_review: 0, rejected: [], company_ids: ids }, provinces, mode: "existing_only" };
      const aid = await saveArtifact(c, h, "prospect_batch", `Đại lý sẵn có tại ${provinces.join(", ")}`, body);
      return out({
        status: ids.length ? "succeeded" : "blocked",
        summary: ids.length ? `Không có nguồn mới. Đã chấm lại ${ids.length} doanh nghiệp sẵn có tại ${provinces.join(", ")}.` : `Chưa có doanh nghiệp nào tại ${provinces.join(", ")} trong CRM.`,
        artifacts: [{ kind: "prospect_batch", title: "Danh sách", ref: aid }],
        missing_inputs: [`Nguồn doanh nghiệp mới cho ${provinces.join(", ")} (CSV từ Sales hoặc danh bạ công khai đã kiểm tra điều khoản)`],
        proposed_actions: sourceProposals(provinces),
        warnings,
      });
    }
    const stats = await importCompanies(c, h.orgId, rows, h.actor);
    const aid = await saveArtifact(c, h, "prospect_batch", `Lô ${stats.received} hồ sơ`, { stats, provinces, source_name: inp.source_name ?? null });
    const okRate = stats.received ? (stats.received - stats.rejected.length) / stats.received : 0;
    return out({
      status: okRate >= 0.95 ? "succeeded" : "needs_review",
      summary: `Nhận ${stats.received} dòng: tạo mới ${stats.created}, gộp trùng theo mã DN/domain/điện thoại ${stats.merged_exact}, đưa vào review ${stats.sent_to_review}, loại ${stats.rejected.length} (thiếu nguồn/tên).`,
      artifacts: [{ kind: "prospect_batch", title: "Kết quả nhập", ref: aid }],
      evidence,
      warnings: [...warnings, ...stats.rejected.slice(0, 20).map((r) => `Dòng ${r.row} (${r.name}): ${r.problems.join("; ")}`)],
    });
  });
};

/** A10 — QA of a prospect batch: sources, duplicates, missing data. */
export const a10ProspectQa: Handler = async (h) =>
  h.db(async (c) => {
    const batch = await runArtifact<{ stats: { company_ids: string[]; received: number; rejected: unknown[] } }>(c, h, "prospect_batch");
    if (!batch) return out({ status: "blocked", summary: "Không tìm thấy lô doanh nghiệp để QA" });
    const ids = batch.body.stats.company_ids;
    if (!ids.length) return out({ status: "needs_review", summary: "Lô rỗng — không có gì để QA" });
    const s = (await c.query(
      `select count(*)::int n,
              count(*) filter (where exists (select 1 from kmc.company_evidence e where e.company_id = co.id and e.source_url ~ '^https?://'))::int with_source,
              count(*) filter (where needs_verification)::int needs_ver,
              count(*) filter (where tier = 'A')::int a, count(*) filter (where tier = 'B')::int b, count(*) filter (where tier = 'C')::int c3
         from kmc.companies co where id = any($1) and status <> 'merged'`, [ids])).rows[0];
    const dup = (await c.query(
      `select count(*)::int d from (
         select tax_code k from kmc.companies where id = any($1) and status <> 'merged' and tax_code is not null group by tax_code having count(*) > 1
         union all select domain from kmc.companies where id = any($1) and status <> 'merged' and domain is not null group by domain having count(*) > 1
         union all select business_phone from kmc.companies where id = any($1) and status <> 'merged' and business_phone is not null group by business_phone having count(*) > 1) x`, [ids])).rows[0].d;
    const srcRate = s.n ? s.with_source / s.n : 0;
    const dupRate = s.n ? dup / s.n : 0;
    const findings = [
      { rule: "SOURCE_RATE", severity: srcRate >= 0.95 ? "warn" : "fail", message: `Tỷ lệ hồ sơ có URL nguồn: ${(srcRate * 100).toFixed(1)}% (yêu cầu ≥95%)` },
      { rule: "DUP_RATE", severity: dupRate < 0.02 ? "warn" : "fail", message: `Tỷ lệ trùng theo khóa sau dedupe: ${(dupRate * 100).toFixed(1)}% (yêu cầu <2%)` },
      { rule: "NEEDS_VERIFICATION", severity: "warn", message: `${s.needs_ver}/${s.n} hồ sơ thiếu dữ liệu, cần Sales xác minh` },
    ];
    const verdict = findings.some((f) => f.severity === "fail") ? "fail" : "pass";
    await c.query(
      "insert into kmc.qa_checks (org_id, artifact_type, artifact_ref, hash, rule_version, verdict, findings, mode, created_by) values ($1,'prospect_batch',$2,$3,'prospect-qa-v1',$4,$5,'rules',$6)",
      [h.orgId, batch.id, batch.hash, verdict, JSON.stringify(findings), h.actor],
    );
    return out({
      status: verdict === "pass" ? "succeeded" : "needs_review",
      summary: `QA lô: ${s.n} hồ sơ, nguồn ${(srcRate * 100).toFixed(1)}%, trùng ${(dupRate * 100).toFixed(1)}%. Hạng A/B/C: ${s.a}/${s.b}/${s.c3}. ${verdict === "pass" ? "PASS" : "FAIL — cần người xem"}`,
      warnings: findings.filter((f) => f.severity === "fail").map((f) => f.message),
    });
  });

/** A01 — W02 handoff: internal owner suggestion + Sales export. No outreach. */
export const a01DealerHandoff: Handler = async (h) =>
  h.db(async (c) => {
    const batch = await runArtifact<{ stats: { company_ids: string[] } }>(c, h, "prospect_batch");
    const ids = batch?.body.stats.company_ids ?? [];
    const rows = (await c.query(
      `select co.*, (select string_agg(e.source_url, ' ') from kmc.company_evidence e where e.company_id = co.id) as sources
         from kmc.companies co where id = any($1) and status not in ('merged','rejected') order by fit_score desc nulls last`, [ids])).rows;
    let assigned = 0;
    const owners = new Set<string>();
    for (const r of rows) {
      if ((r.tier === "A" || r.tier === "B") && !r.owner_user_id) {
        const o = await pickSalesOwner(c, r.province, r.category);
        if (o.userId) {
          await c.query("update kmc.companies set owner_user_id = $2, owner_reason = $3 where id = $1", [r.id, o.userId, o.reason]);
          r.owner_user_id = o.userId;
          owners.add(o.userId);
          assigned++;
        }
      }
    }
    const csv = toCsv(rows.map((r) => ({ ...r, outreach: r.outreach_approved ? "đã duyệt" : "chưa duyệt — Sales duyệt trước khi liên hệ" })),
      ["legal_name", "tax_code", "province", "category", "fit_score", "tier", "needs_verification", "domain", "business_phone", "address", "sources", "owner_reason", "outreach"]);
    const aid = await saveArtifact(c, h, "sales_export", `Danh sách cho Sales (${rows.length} DN)`, { csv, count: rows.length, hash: hashJson(csv) });
    for (const u of owners) {
      await c.query(
        "insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key) values ($1,$2,'prospects_assigned',$3,$4,$5,$6) on conflict do nothing",
        [h.orgId, u, "Danh sách đại lý tiềm năng mới", "Có doanh nghiệp hạng A/B được đề xuất cho bạn. Xác minh và duyệt trước khi liên hệ.", "/crm", `handoff:${h.task.root_id}:${u}`],
      );
    }
    if (!owners.size && rows.length) await notifyRoles(c, h.orgId, ["ceo"], "prospects_unassigned", "Đại lý tiềm năng chưa có Sales phụ trách", "Cần cấu hình tỉnh/ngành cho Sales", "/crm", `handoff:${h.task.root_id}`);
    return out({
      status: "succeeded",
      summary: `Đề xuất phụ trách ${assigned} doanh nghiệp hạng A/B cho ${owners.size} Sales. Xuất file ${rows.length} dòng. Không gửi liên hệ nào ra ngoài.`,
      artifacts: [{ kind: "sales_export", title: "CSV cho Sales", ref: aid }],
      proposed_actions: rows.length ? [{ type: "flag_for_review", description: "Sales xác minh hồ sơ và duyệt tiếp cận từng doanh nghiệp", owner_role: "sales", due_in_hours: 48 }] : [],
    });
  });
