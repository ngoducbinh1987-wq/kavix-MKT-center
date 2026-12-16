"use server";
import { randomBytes } from "node:crypto";
import { recordTest, testIntegration } from "@/core/integration-test";
import { requireAction, db } from "@/lib/session";
import { AppError, sha256 } from "@/lib/util";
import { hashPassword } from "@/lib/auth-core";
import { can, ROLES, type Role } from "@/lib/rbac";
import { addVersion, latestVersion, runContentQa } from "@/core/content";
import { requestApproval, enqueueWpDraft } from "@/core/approvals";
import { resumeAfterReconcile } from "@/core/autonomy";
import { mergeCompanies, parseCsv } from "@/core/dealer/import";
import { changeLeadStage, pickSalesOwner } from "@/core/leads";
import { normalizeProvince } from "@/core/dealer/provinces";
import { normalizePhone } from "@/core/dealer/normalize";
import { runAction, str, num, dec, safeBack } from "./run";
import { rescoreOne } from "@/crm/customers";

// ------------------------------------------------------------------ content
export async function saveVersionAction(f: FormData) {
  const u = await requireAction("content.edit");
  const id = str(f, "id", 40);
  return runAction(`/content/${id}`, async () => {
    const v = await db(u, async (c) => {
      const cur = await latestVersion(c, id);
      if (!cur) throw new AppError("NOT_FOUND", "Không tìm thấy nội dung", 404);
      return addVersion(c, u.orgId, id, {
        title: str(f, "title", 200), body: str(f, "body", 60000),
        meta: { ...cur.meta, meta_title: str(f, "meta_title", 120), meta_description: str(f, "meta_description", 300), slug: str(f, "slug", 100), edited_by: u.userId },
        claim_ids: cur.claim_ids,
      }, `user:${u.userId}`);
    });
    return `Đã lưu phiên bản v${v.version}. Phê duyệt cũ (nếu có) đã mất hiệu lực — cần QA và gửi duyệt lại.`;
  }, u);
}

export async function runQaAction(f: FormData) {
  const u = await requireAction("content.edit");
  const id = str(f, "id", 40);
  return runAction(`/content/${id}`, async () => {
    const qa = await db(u, async (c) => {
      const v = await latestVersion(c, id);
      return runContentQa(c, u.orgId, v.id, `user:${u.userId}`);
    });
    return qa.verdict === "pass" ? "QA PASS" : `QA FAIL — ${qa.findings.filter((x: { severity: string }) => x.severity === "fail").length} lỗi`;
  }, u);
}

export async function requestContentApprovalAction(f: FormData) {
  const u = await requireAction("content.request_approval");
  const id = str(f, "id", 40);
  return runAction(`/content/${id}`, async () => {
    const r = await db(u, async (c) => {
      const v = await latestVersion(c, id);
      const ch = (await c.query("select channel from kmc.content_items where id = $1", [id])).rows[0]?.channel;
      if (ch === "facebook") throw new AppError("CHANNEL", "Bài Facebook không đưa lên website. Muốn sửa: từ chối ở Hộp phê duyệt và ghi ý cần sửa.", 422);
      return requestApproval(c, { orgId: u.orgId, actionType: "publish_website", targetType: "content_item", targetId: id, hash: v.hash, scope: { channel: "wordpress", env: "staging", wp_status: "draft", once: true }, summary: `Duyệt "${v.title}" v${v.version} → bản nháp WordPress (không đăng live)`, requestedByUser: u.userId });
    });
    return r.duplicate ? "Đã có yêu cầu duyệt cho phiên bản này" : "Đã gửi duyệt";
  }, u);
}

export async function publishStagingAction(f: FormData) {
  const u = await requireAction("content.request_approval");
  const id = str(f, "id", 40);
  return runAction(`/content/${id}`, async () => {
    await db(u, async (c) => {
      await enqueueWpDraft(c, u.orgId, `user:${u.userId}`, id);
    });
    return "Đã đưa vào hàng đợi tạo bản nháp WordPress (không đăng live)";
  }, u);
}

export async function markPublishedManuallyAction(f: FormData) {
  const u = await requireAction("content.request_approval");
  const id = str(f, "id", 40);
  return runAction(`/content/${id}`, async () => {
    const url = str(f, "url", 400);
    if (!/^https:\/\/(www\.)?kavix\.vn\//.test(url)) throw new AppError("BAD_URL", "URL phải là trang thật trên kavix.vn");
    await db(u, async (c) => {
      const v = await latestVersion(c, id);
      const ap = (await c.query("select id from kmc.approvals where target_id = $1 and artifact_hash = $2 and status = 'approved' limit 1", [id, v.hash])).rows[0];
      if (!ap) throw new AppError("APPROVAL_REQUIRED", "Chỉ ghi nhận đăng cho phiên bản đã duyệt");
      await c.query(`insert into kmc.publications (org_id, content_item_id, version_id, channel, environment, approval_id, status, external_id, url, idempotency_key, published_at)
        values ($1,$2,$3,'wordpress','manual_export',$4,'published',$5,$5,$6, now())`, [u.orgId, id, v.id, ap.id, url, `manual:${id}:${v.hash.slice(0, 16)}`]);
      await c.query("update kmc.content_items set status = 'published' where id = $1", [id]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'publication.manual','content_item',$3,$4)", [u.orgId, `user:${u.userId}`, id, JSON.stringify({ url, hash: v.hash })]);
    });
    return "Đã ghi nhận URL đăng thủ công";
  }, u);
}

// ------------------------------------------------------------------ knowledge
export async function submitClaimAction(f: FormData) {
  const u = await requireAction("claim.submit");
  return runAction("/knowledge", async () => {
    const statement = str(f, "statement", 1000);
    const evidence = str(f, "evidence_ref", 500);
    if (!statement || !evidence) throw new AppError("EMPTY", "Cần nội dung claim và chứng cứ (số biên bản/chứng nhận/datasheet)");
    await db(u, async (c) => {
      const code = str(f, "code", 60) || `CLM-${Date.now().toString(36).toUpperCase()}`;
      const cl = (await c.query(
        `insert into kmc.claims (org_id, code, product_id, claim_type, statement, standard_ref, evidence_ref, submitted_by, valid_until)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
        [u.orgId, code, str(f, "product_id", 40) || null, str(f, "claim_type", 20) || "spec", statement, str(f, "standard_ref", 100) || null, evidence, `user:${u.userId}`, str(f, "valid_until", 10) || null],
      )).rows[0];
      await requestApproval(c, { orgId: u.orgId, actionType: "claim_new", targetType: "claim", targetId: cl.id, hash: sha256(statement + "|" + evidence), scope: {}, summary: `Claim mới: ${statement.slice(0, 120)}`, requestedByUser: u.userId, ttlHours: 24 * 14 });
    });
    return "Đã gửi claim cho Kỹ thuật/QC duyệt";
  }, u);
}

export async function addProductAction(f: FormData) {
  const u = await requireAction("knowledge.upload");
  return runAction("/knowledge", async () => {
    const sku = str(f, "sku", 80);
    if (!sku) throw new AppError("EMPTY", "Cần mã SKU");
    let specs = {};
    const raw = str(f, "specs", 8000);
    if (raw) {
      try { specs = JSON.parse(raw); } catch { specs = { ghi_chu: raw }; }
    }
    await db(u, (c) => c.query("insert into kmc.products (org_id, sku, product_line, name, specs, source_ref) values ($1,$2,$3,$4,$5,$6)", [u.orgId, sku, str(f, "product_line", 80), str(f, "name", 200), JSON.stringify(specs), str(f, "source_ref", 300) || null]));
    return "Đã thêm SKU (trạng thái nháp — Kỹ thuật duyệt)";
  }, u);
}

export async function approveProductAction(f: FormData) {
  const u = await requireAction("knowledge.approve");
  return runAction("/knowledge", async () => {
    await db(u, async (c) => {
      await c.query("update kmc.products set status = 'approved', approved_by = $2, approved_at = now() where id = $1", [str(f, "id", 40), u.userId]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'product.approve','product',$3)", [u.orgId, `user:${u.userId}`, str(f, "id", 40)]);
    });
    return "Đã duyệt SKU";
  }, u);
}

export async function uploadDocAction(f: FormData) {
  const u = await requireAction("knowledge.upload");
  return runAction("/knowledge", async () => {
    let body = str(f, "body_text", 200000);
    const file = f.get("file");
    if (file && typeof file === "object" && "size" in file && file.size > 0) {
      if (file.size > 3_000_000) throw new AppError("TOO_BIG", "Tối đa 3 MB");
      const name = (file as File).name.toLowerCase();
      if (!/\.(txt|md|csv|html?)$/.test(name)) throw new AppError("TYPE", "Hiện hỗ trợ .txt/.md/.csv/.html (PDF: dán nội dung văn bản)");
      body = (await (file as File).text()).slice(0, 200000);
    }
    if (!body) throw new AppError("EMPTY", "Cần nội dung tài liệu");
    await db(u, (c) => c.query(
      "insert into kmc.knowledge_docs (org_id, doc_type, title, sku, body_text, source_ref, hash, uploaded_by, effective_from, effective_to) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
      [u.orgId, KNOWLEDGE_TYPES.includes(str(f, "doc_type", 20)) ? str(f, "doc_type", 20) : "guideline", str(f, "title", 200), str(f, "sku", 80) || null, body, str(f, "source_ref", 300) || "upload", sha256(body), `user:${u.userId}`, str(f, "effective_from", 10) || null, str(f, "effective_to", 10) || null],
    ));
    return "Đã tải tài liệu (chờ duyệt — chưa dùng cho Agent)";
  }, u);
}

export async function decideDocAction(f: FormData) {
  const u = await requireAction("knowledge.approve");
  return runAction("/knowledge", async () => {
    const raw = str(f, "decision", 10);
    if (raw !== "approve" && raw !== "reject") throw new AppError("DECISION_MISSING", "Không nhận được lựa chọn Duyệt/Từ chối — hãy bấm lại", 422);
    const ok = raw === "approve";
    await db(u, async (c) => {
      await c.query("update kmc.knowledge_docs set status = $2, approved_by = $3, approved_at = now() where id = $1", [str(f, "id", 40), ok ? "approved" : "rejected", u.userId]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,$3,'knowledge_doc',$4)", [u.orgId, `user:${u.userId}`, ok ? "doc.approve" : "doc.reject", str(f, "id", 40)]);
    });
    return ok ? "Đã duyệt tài liệu" : "Đã từ chối tài liệu";
  }, u);
}

// ------------------------------------------------------------------ CRM
export async function companyVerifyAction(f: FormData) {
  const u = await requireAction("company.verify");
  const id = str(f, "id", 40);
  return runAction(`/crm/companies/${id}`, async () => {
    const what = str(f, "what", 20);
    await db(u, async (c) => {
      if (what === "verify") await c.query("update kmc.companies set status = 'verified', verified_at = now(), verified_by = $2, verify_method = 'manual', needs_verification = false where id = $1", [id, u.userId]);
      else if (what === "reject") await c.query("update kmc.companies set status = 'rejected' where id = $1", [id]);
      else if (what === "outreach") {
        const co = (await c.query("select status from kmc.companies where id = $1", [id])).rows[0];
        if (co?.status !== "verified") throw new AppError("NOT_VERIFIED", "Xác minh doanh nghiệp trước khi duyệt tiếp cận");
        await c.query("update kmc.companies set outreach_approved = true where id = $1", [id]);
      } else throw new AppError("BAD", "Thao tác không hợp lệ");
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,$3,'company',$4)", [u.orgId, `user:${u.userId}`, `company.${what}`, id]);
    });
    return what === "outreach" ? "Đã duyệt tiếp cận (Sales tự liên hệ; hệ thống không tự gửi)" : "Đã cập nhật";
  }, u);
}

export async function companyAssignAction(f: FormData) {
  const u = await requireAction("company.assign");
  const id = str(f, "id", 40);
  return runAction(`/crm/companies/${id}`, async () => {
    await db(u, async (c) => {
      let owner = str(f, "owner", 40) || null;
      let reason = "Gán thủ công";
      if (owner === "auto") {
        const co = (await c.query("select province, category from kmc.companies where id = $1", [id])).rows[0];
        const p = await pickSalesOwner(c, co.province, co.category);
        owner = p.userId; reason = p.reason;
      }
      await c.query("update kmc.companies set owner_user_id = $2, owner_reason = $3 where id = $1", [id, owner, reason]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'company.assign','company',$3,$4)", [u.orgId, `user:${u.userId}`, id, JSON.stringify({ owner, reason })]);
    });
    return "Đã phân công";
  }, u);
}

export async function dedupeDecideAction(f: FormData) {
  const u = await requireAction("dedupe.decide");
  return runAction("/crm?tab=review", async () => {
    const id = str(f, "id", 40);
    const decision = str(f, "decision", 20);
    if (decision !== "merge" && decision !== "keep") throw new AppError("DECISION_MISSING", "Không nhận được lựa chọn — chưa ghi nhận gì, hãy bấm lại", 422);
    await db(u, async (c) => {
      const r = (await c.query("select * from kmc.dedupe_reviews where id = $1 and status = 'open'", [id])).rows[0];
      if (!r) throw new AppError("NOT_FOUND", "Không còn mục cần xem");
      if (decision === "merge") await mergeCompanies(c, r.candidate_id, r.company_id, u.userId);
      else {
        await c.query("update kmc.dedupe_reviews set status = 'kept_separate', decided_by = $2, decided_at = now() where id = $1", [id, u.userId]);
        await c.query("update kmc.companies set status = 'new' where id in ($1,$2) and status = 'in_review' and not exists (select 1 from kmc.dedupe_reviews d where d.status = 'open' and (d.company_id = kmc.companies.id or d.candidate_id = kmc.companies.id))", [r.company_id, r.candidate_id]);
      }
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'dedupe.decide','dedupe_review',$3,$4)", [u.orgId, `user:${u.userId}`, id, JSON.stringify({ decision })]);
    });
    return decision === "merge" ? "Đã gộp (giữ toàn bộ nguồn)" : "Đã giữ riêng";
  }, u);
}

export async function createLeadAction(f: FormData) {
  const u = await requireAction("lead.create");
  return runAction("/crm/leads", async () => {
    const province = normalizeProvince(str(f, "province", 80));
    // Chống trùng hồ sơ (CRM 15/12/2026): cùng số điện thoại đã có hồ sơ chưa gộp → không tạo mới, mở hồ sơ cũ (nếu được quyền xem).
    const ph = normalizePhone(str(f, "phone", 30));
    if (ph) {
      const dup = await db(u, async (c) => (await c.query(
        "select id, sales_owner from kmc.leads where contact_phone = $1 and merged_into is null order by created_at limit 1", [ph])).rows[0]);
      if (dup) {
        if (u.role === "sales" && dup.sales_owner !== u.userId) throw new AppError("DUPLICATE", "Số điện thoại này đã có hồ sơ do người khác phụ trách — báo quản lý kinh doanh để giao lại", 409);
        return { msg: "Số điện thoại đã có hồ sơ — mở hồ sơ hiện có, không tạo trùng", to: `/crm/leads/${dup.id}` };
      }
    }
    const id = await db(u, async (c) => {
      const l = (await c.query(
        `insert into kmc.leads (org_id, contact_name, contact_phone, contact_email, need, product_interest, province, lead_type, source, consent_state, company_id)
         values ($1,$2,$3,$4,$5,$6,$7,$8,'manual:' || $9,$10,$11) returning id`,
        [u.orgId, str(f, "contact_name", 120) || null, normalizePhone(str(f, "phone", 30)) ?? (str(f, "phone", 30) || null), str(f, "email", 160).toLowerCase() || null,
          str(f, "need", 2000) || null, str(f, "product_interest", 300) || null, province, str(f, "lead_type", 30) || "manual", u.email, str(f, "consent", 10) === "given" ? "given" : "unknown", str(f, "company_id", 40) || null],
      )).rows[0].id;
      await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, to_stage, actor, note) values ($1,$2,'created','new',$3,'Nhập tay')", [u.orgId, l, `user:${u.userId}`]);
      if (str(f, "lead_type", 30) === "rfq") await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'rfq',$3,$4)", [u.orgId, l, `user:${u.userId}`, str(f, "need", 500)]);
      const own = u.role === "sales" ? { userId: u.userId, reason: "Sales tự nhập" } : await pickSalesOwner(c, province, null);
      if (own.userId) {
        await c.query("update kmc.leads set sales_owner = $2, owner_reason = $3, stage = 'assigned' where id = $1", [l, own.userId, own.reason]);
        await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, from_stage, to_stage, actor, note) values ($1,$2,'assigned','new','assigned',$3,$4)", [u.orgId, l, `user:${u.userId}`, `${own.userId} — ${own.reason}`]);
      }
      return l;
    });
    return { msg: "Đã tạo lead", to: `/crm/leads/${id}` };
  }, u);
}

export async function leadStageAction(f: FormData) {
  const u = await requireAction("lead.stage");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, `/crm/leads/${id}`), async () => {
    const r = await db(u, async (c) => {
      const x = await changeLeadStage(c, { userId: u.userId, role: u.role, orgId: u.orgId }, id, str(f, "to", 20), str(f, "note", 1000));
      await rescoreOne(c, id);   // CRM 15/12/2026: điểm khách cập nhật ngay theo giai đoạn mới
      return x;
    });
    return `Đã chuyển ${r.from} → ${r.to}`;
  }, u);
}

export async function leadNoteAction(f: FormData) {
  const u = await requireAction("lead.stage");
  const id = str(f, "id", 40);
  return runAction(safeBack(f, `/crm/leads/${id}`), async () => {
    await db(u, async (c) => {
      const l = (await c.query("select sales_owner from kmc.leads where id = $1", [id])).rows[0];
      if (u.role === "sales" && l?.sales_owner !== u.userId) throw new AppError("FORBIDDEN", "Lead này không được giao cho bạn", 403);
      const na = str(f, "next_action", 300);
      const at = str(f, "next_action_at", 20);
      await c.query("update kmc.leads set next_action = coalesce(nullif($2,''), next_action), next_action_at = coalesce(nullif($3,'')::timestamptz, next_action_at) where id = $1", [id, na, at ? at + "+07:00" : ""]);
      await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'note',$3,$4)", [u.orgId, id, `user:${u.userId}`, str(f, "note", 1000) || `Việc tiếp theo: ${na}`]);
    });
    return "Đã ghi chú";
  }, u);
}

export async function confirmOrderAction(f: FormData) {
  const u = await requireAction("order.confirm");
  const id = str(f, "lead_id", 40);
  return runAction(`/crm/leads/${id}`, async () => {
    const revenue = num(f, "revenue");
    const gp = num(f, "gross_profit");
    const ref = str(f, "order_ref", 60);
    if (!ref || revenue === null || revenue <= 0) throw new AppError("EMPTY", "Cần số đơn hàng và doanh thu thực tế");
    await db(u, async (c) => {
      const l = (await c.query("select company_id, sales_owner from kmc.leads where id = $1", [id])).rows[0];
      if (u.role === "sales" && l?.sales_owner !== u.userId) throw new AppError("FORBIDDEN", "Lead này không được giao cho bạn", 403);
      const first = l?.company_id ? !(await c.query("select 1 from kmc.orders where company_id = $1 and status = 'confirmed'", [l.company_id])).rowCount : null;
      await c.query(
        `insert into kmc.orders (org_id, order_ref, lead_id, company_id, actual_revenue, gross_profit, status, is_first_order, confirmed_by, confirmed_at, attribution_method)
         values ($1,$2,$3,$4,$5,$6,'confirmed',$7,$8, now(),'lead_link')`,
        [u.orgId, ref, id, l?.company_id ?? null, revenue, gp, first, u.userId],
      );
      await c.query("insert into kmc.lead_events (org_id, lead_id, event_type, actor, note) values ($1,$2,'order_confirmed',$3,$4)", [u.orgId, id, `user:${u.userId}`, `Đơn ${ref}`]);
    });
    return "Đã xác nhận đơn hàng (doanh thu tính vào báo cáo)";
  }, u);
}

const KNOWLEDGE_TYPES = ["catalogue", "datasheet", "guideline", "policy", "price_list", "faq", "market_note", "competitor_note", "sales_note", "brand_guideline", "sales_policy", "dealer_policy", "customer_profile", "campaign_report", "experiment", "decision"];
const SPEND_COLUMNS = ["spend", "cost", "spend_vnd", "chi_phi", "chi phí"];

/** KMC V2: tạo chiến dịch (khóa UTM + KPI mục tiêu). Ngân sách trả phí > 0 chỉ CEO đặt được (budget_approved_by). */
export async function createCampaignAction(f: FormData) {
  const u = await requireAction("campaign.manage");
  return runAction("/analytics", async () => {
    const name = str(f, "name", 160), objective = str(f, "objective", 300), channel = str(f, "channel", 30);
    const utm = str(f, "utm_campaign", 100).toLowerCase();
    if (!name || !objective) throw new AppError("EMPTY", "Nhập tên và mục tiêu chiến dịch");
    if (utm && !/^[a-z0-9][a-z0-9_.-]{1,99}$/.test(utm)) throw new AppError("BAD", "Mã UTM chỉ gồm chữ thường không dấu, số, -, _, .");
    const nn = (k: string) => { const v = num(f, k); if (v !== null && (Number.isNaN(v) || v < 0)) throw new AppError("BAD", `Giá trị không hợp lệ: ${k}`); return v; };
    const budget = nn("budget_vnd") ?? 0;
    if (budget > 0 && u.role !== "ceo") throw new AppError("FORBIDDEN", "Ngân sách quảng cáo trả phí chỉ CEO đặt được", 403);
    const start = str(f, "start_date", 10) || null, end = str(f, "end_date", 10) || null;
    await db(u, async (c) => {
      const r = await c.query(
        `insert into kmc.campaigns (org_id, name, objective, channel, utm_campaign, product_line, start_date, end_date, target_leads, target_cpl_vnd, target_revenue_vnd, budget_vnd, budget_approved_by, status, created_by)
         values ($1,$2,$3,$4,nullif($5,''),nullif($6,''),$7,$8,$9,$10,$11,$12,$13,$14,$15) returning id`,
        [u.orgId, name, objective, channel || null, utm, str(f, "product_line", 20), start, end, nn("target_leads"), nn("target_cpl_vnd"), nn("target_revenue_vnd"),
          budget, budget > 0 ? u.userId : null, str(f, "status", 10) === "active" ? "active" : "draft", `user:${u.userId}`]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'campaign.create','campaign',$3,$4)",
        [u.orgId, `user:${u.userId}`, r.rows[0].id, JSON.stringify({ name, utm, budget })]);
    });
    return `Đã tạo chiến dịch "${name}"${utm ? ` — gắn link bằng ?utm_campaign=${utm}` : ""}`;
  }, u);
}

export async function campaignStatusAction(f: FormData) {
  const u = await requireAction("campaign.manage");
  return runAction("/analytics", async () => {
    const id = str(f, "id", 40), to = str(f, "status", 12);
    if (!["active", "paused", "done", "cancelled"].includes(to)) throw new AppError("BAD", "Trạng thái không hợp lệ");
    await db(u, async (c) => {
      const cur = (await c.query("select status, budget_vnd from kmc.campaigns where id = $1 for update", [id])).rows[0];
      if (!cur) throw new AppError("NOT_FOUND", "Không tìm thấy chiến dịch", 404);
      // Bật lại/chạy chiến dịch trả phí là chi tiền → chỉ CEO.
      if (Number(cur.budget_vnd) > 0 && to === "active" && u.role !== "ceo") throw new AppError("FORBIDDEN", "Chạy chiến dịch trả phí cần CEO", 403);
      await c.query("update kmc.campaigns set status = $2, updated_at = now() where id = $1", [id, to]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'campaign.status','campaign',$3,$4)",
        [u.orgId, `user:${u.userId}`, id, JSON.stringify({ from: cur.status, to })]);
    });
    return "Đã cập nhật trạng thái chiến dịch";
  }, u);
}

/** Nhập tay chi tiêu một ngày cho chiến dịch (bắt buộc ghi nguồn). */
export async function campaignSpendAction(f: FormData) {
  const u = await requireAction("metrics.import");
  return runAction("/analytics", async () => {
    const id = str(f, "id", 40), date = str(f, "date", 10), source = str(f, "source_ref", 300);
    const amount = num(f, "amount_vnd");
    if (!date || isNaN(Date.parse(date))) throw new AppError("BAD", "Chọn ngày");
    if (amount === null || Number.isNaN(amount) || amount < 0) throw new AppError("BAD", "Nhập số tiền ≥ 0");
    if (!source) throw new AppError("EMPTY", "Ghi rõ nguồn (hóa đơn, báo cáo tài khoản QC, người nhập)");
    await db(u, async (c) => {
      const camp = (await c.query("select channel from kmc.campaigns where id = $1", [id])).rows[0];
      if (!camp) throw new AppError("NOT_FOUND", "Không tìm thấy chiến dịch", 404);
      await c.query(
        `insert into kmc.metrics_daily (org_id, date, channel, campaign_id, metric_name, dimension, value, source_ref, synced_at, coverage) values ($1,$2,$3,$4,$7,'',$5,$6, now(),'full')
         on conflict (org_id, date, channel, coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid), metric_name, dimension) do update set value = excluded.value, source_ref = excluded.source_ref, synced_at = now()`,
        [u.orgId, date, camp.channel || "manual", id, amount, `${source} (nhập tay: user ${u.userId})`,
          ["google_ads", "meta_ads", "zalo", "tiktok"].includes(camp.channel) ? "ad_spend_vnd" : "spend"]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'campaign.spend','campaign',$3,$4)",
        [u.orgId, `user:${u.userId}`, id, JSON.stringify({ date, amount, source })]);
    });
    return "Đã ghi chi tiêu";
  }, u);
}

export async function importMetricsAction(f: FormData) {
  const u = await requireAction("metrics.import");
  return runAction("/analytics", async () => {
    const file = f.get("csv");
    if (!file || typeof file !== "object" || !("size" in file) || !file.size) throw new AppError("EMPTY", "Chọn file CSV");
    const channel = str(f, "channel", 20);
    if (!["gsc", "ga4", "google_ads", "meta_ads"].includes(channel)) throw new AppError("BAD", "Nguồn không hợp lệ");
    const source = str(f, "source_ref", 300);
    if (!source) throw new AppError("EMPTY", "Ghi rõ nguồn file (tên báo cáo, người xuất, ngày)");
    const rows = parseCsv(await (file as File).text());
    let n = 0;
    await db(u, async (c) => {
      for (const r of rows.slice(0, 20000)) {
        const date = r.date ?? r["ngày"] ?? r.ngay;
        if (!date || isNaN(Date.parse(date))) continue;
        // Cột chiến dịch (utm_campaign / campaign) → gắn chi phí vào chiến dịch theo khóa UTM. Không khớp → để trống, không đoán.
        const campKey = (r.utm_campaign ?? r.campaign ?? "").trim().toLowerCase();
        const campaignId = campKey ? ((await c.query("select id from kmc.campaigns where lower(utm_campaign) = $1", [campKey])).rows[0]?.id ?? null) : null;
        for (const [k0, v] of Object.entries(r)) {
          if (["date", "ngày", "ngay", "dimension", "utm_campaign", "campaign"].includes(k0)) continue;
          const k = SPEND_COLUMNS.includes(k0.toLowerCase()) ? "ad_spend_vnd" : k0;
          const val = v === "" ? null : Number(String(v).replace(/[%,]/g, ""));
          if (val !== null && Number.isNaN(val)) continue;
          await c.query(
            `insert into kmc.metrics_daily (org_id, date, channel, campaign_id, metric_name, dimension, value, source_ref, synced_at, coverage) values ($1,$2,$3,$9,$4,$5,$6,$7, now(), $8)
             on conflict (org_id, date, channel, coalesce(campaign_id, '00000000-0000-0000-0000-000000000000'::uuid), metric_name, dimension) do update set value = excluded.value, source_ref = excluded.source_ref, synced_at = now(), coverage = excluded.coverage`,
            [u.orgId, date, channel, k, r.dimension ?? "", val, source, val === null ? "missing" : "full", campaignId],
          );
          n++;
        }
      }
      await c.query("update kmc.integrations set mode = 'csv_import', health = 'ok', last_sync_at = now(), last_error = null where provider = $1", [channel]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'metrics.import','integration',$3,$4)", [u.orgId, `user:${u.userId}`, channel, JSON.stringify({ values: n, source })]);
    });
    return `Đã nhập ${n} giá trị từ ${channel.toUpperCase()} (ghi nguồn: ${source})`;
  }, u);
}

// ------------------------------------------------------------------ settings
export async function setBudgetAction(f: FormData) {
  const u = await requireAction("budget.set");
  return runAction("/settings#budget", async () => {
    const scope = str(f, "scope", 80);
    if (!/^(ai:(day|month)|ai:agent:A(0[1-9]|10):day|ai:campaign:[0-9a-f-]{36}:month|ads:(day|month))$/.test(scope)) throw new AppError("BAD", "Phạm vi ngân sách không hợp lệ");
    const limit = num(f, "limit");
    if (limit === null || limit < 0) throw new AppError("BAD", "Hạn mức không hợp lệ");
    await db(u, async (c) => {
      await c.query(
        `insert into kmc.budgets (org_id, scope, limit_amount, period_start, approved_by) values ($1,$2,$3,kmc.budget_period($2),$4)
         on conflict (org_id, scope, period_start) do update set limit_amount = excluded.limit_amount, approved_by = excluded.approved_by, updated_at = now()`,
        [u.orgId, scope, limit, `user:${u.userId}`],
      );
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'budget.set','budget',$3,$4)", [u.orgId, `user:${u.userId}`, scope, JSON.stringify({ limit })]);
    });
    return `CEO đã duyệt hạn mức ${scope}: ${new Intl.NumberFormat("vi-VN").format(limit)} đ`;
  }, u);
}

export async function reconcileCostAction(f: FormData) {
  const u = await requireAction("agent.config");
  return runAction("/settings#budget", async () => {
    const actual = num(f, "actual");
    if (actual === null) throw new AppError("EMPTY", "Nhập chi phí thực tế theo hóa đơn/usage của nhà cung cấp");
    await db(u, async (c) => {
      await c.query("select kmc.reconcile_reservation($1, $2)", [str(f, "id", 40), actual]);
      await resumeAfterReconcile(c);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'cost.reconcile','cost_reservation',$3,$4)", [u.orgId, `user:${u.userId}`, str(f, "id", 40), JSON.stringify({ actual })]);
    });
    return "Đã đối soát chi phí — các việc bị tạm dừng sẽ tự chạy tiếp";
  }, u);
}

function price(f: FormData, k: string, required: boolean): number | null {
  const v = dec(f, k);
  if (v === null) { if (required) throw new AppError("BAD", "Thiếu giá model"); return null; }
  if (!(v >= 0 && v < 1000)) throw new AppError("BAD", `Giá không hợp lệ: ${String(f.get(k))} (USD / 1 triệu token)`);
  return v;
}

function batchDiscount(f: FormData): number | null {
  const v = dec(f, "batch_discount");
  if (v === null) return null;
  if (!(v > 0 && v <= 1)) throw new AppError("BAD", "Hệ số Batch phải trong (0; 1], ví dụ 0,5 nếu nhà cung cấp giảm 50%");
  return v;
}

export async function setModelPriceAction(f: FormData) {
  const u = await requireAction("agent.config");
  return runAction("/settings/agents", async () => {
    const provider = str(f, "provider", 20);
    const model = str(f, "model", 100);
    const src = str(f, "source_ref", 300);
    if (!["anthropic", "openai"].includes(provider) || !model || !src) throw new AppError("BAD", "Cần provider, model và link bảng giá chính thức");
    const rate = num(f, "usd_vnd");
    if (rate === null || !(rate > 1000 && rate < 100000)) throw new AppError("BAD", "Tỷ giá USD→VND không hợp lệ (vd 26.000)");
    await db(u, async (c) => {
      await c.query(
        `insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by, cache_read_usd_per_mtok, cache_write_usd_per_mtok, batch_discount)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,coalesce($11,1))
         on conflict (org_id, provider, model) do update set input_usd_per_mtok = excluded.input_usd_per_mtok, output_usd_per_mtok = excluded.output_usd_per_mtok, usd_vnd = excluded.usd_vnd, source_ref = excluded.source_ref, verified_by = excluded.verified_by,
           cache_read_usd_per_mtok = excluded.cache_read_usd_per_mtok, cache_write_usd_per_mtok = excluded.cache_write_usd_per_mtok, batch_discount = excluded.batch_discount, updated_at = now()`,
        [u.orgId, provider, model, price(f, "input", true), price(f, "output", true), num(f, "usd_vnd"), src, `user:${u.userId}`, price(f, "cache_read", false), price(f, "cache_write", false), batchDiscount(f)],
      );
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'model_price.set','model',$3,$4)", [u.orgId, `user:${u.userId}`, `${provider}/${model}`, JSON.stringify({ src })]);
    });
    return "Đã lưu giá model";
  }, u);
}

/** Model route per tier (cheap default, strong = escalation). Model must have a verified price first. */
export async function modelRouteAction(f: FormData) {
  const u = await requireAction("agent.config");
  return runAction("/settings/agents#routes", async () => {
    const tier = str(f, "tier", 10);
    const provider = str(f, "provider", 20);
    const model = str(f, "model", 100);
    if (!["cheap", "strong"].includes(tier)) throw new AppError("BAD", "Tầng không hợp lệ");
    await db(u, async (c) => {
      if (!provider || !model) {
        await c.query("update kmc.model_routes set enabled = false, updated_by = $2, updated_at = now() where tier = $1", [tier, `user:${u.userId}`]);
      } else {
        if (!["anthropic", "openai"].includes(provider)) throw new AppError("BAD", "Provider không hợp lệ");
        const price = (await c.query("select 1 from kmc.model_prices where provider = $1 and model = $2", [provider, model])).rowCount;
        if (!price) throw new AppError("NO_PRICE", "Nhập giá model (có link nguồn) trước khi đặt tuyến");
        await c.query(`insert into kmc.model_routes (org_id, tier, provider, model, enabled, note, updated_by) values ($1,$2,$3,$4,true,$5,$6)
          on conflict (org_id, tier) do update set provider = excluded.provider, model = excluded.model, enabled = true, note = excluded.note, updated_by = excluded.updated_by, updated_at = now()`,
          [u.orgId, tier, provider, model, str(f, "note", 300) || null, `user:${u.userId}`]);
      }
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'model_route.set','model_route',$3,$4)", [u.orgId, `user:${u.userId}`, tier, JSON.stringify({ provider, model })]);
    });
    return provider ? `Tầng ${tier}: ${provider}/${model}` : `Đã tắt tầng ${tier}`;
  }, u);
}

/** Switch optional AI steps (rules are always the default) and Batch API on/off. */
export async function aiFeaturesAction(f: FormData) {
  const u = await requireAction("agent.config");
  return runAction("/settings/agents#features", async () => {
    const features = { brief_outline: str(f, "brief_outline", 5) === "on", ceo_narrative: str(f, "ceo_narrative", 5) === "on", qa_ai_review: str(f, "qa_ai_review", 5) === "on" };
    const batch = { enabled: str(f, "batch", 5) === "on" };
    await db(u, async (c) => {
      for (const [key, value] of [["ai_features", features], ["ai_batch", batch]] as const) {
        await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,'approved',$4)
          on conflict (org_id, key) do update set value = excluded.value, status = 'approved', updated_by = excluded.updated_by, updated_at = now()`, [u.orgId, key, JSON.stringify(value), `user:${u.userId}`]);
      }
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'setting.update','org_setting','ai_features',$3)", [u.orgId, `user:${u.userId}`, JSON.stringify({ features, batch })]);
    });
    return "Đã lưu công tắc AI";
  }, u);
}

/** New immutable version of an agent config (model/provider/enable/limits). */
export async function agentConfigAction(f: FormData) {
  const u = await requireAction("agent.config");
  return runAction("/settings/agents", async () => {
    const agent = str(f, "agent_id", 3);
    await db(u, async (c) => {
      const cur = (await c.query("select * from kmc.agent_configs where agent_id = $1 and is_current", [agent])).rows[0];
      if (!cur) throw new AppError("NOT_FOUND", "Không tìm thấy Agent");
      const provider = str(f, "provider", 20) || null;
      const model = str(f, "model", 100) || null;
      const enabled = str(f, "enabled", 5) === "on";
      if (cur.priority !== "P0" && enabled && u.role !== "ceo") throw new AppError("FORBIDDEN", "Bật Agent P1/P2 cần CEO", 403);
      if (!f.has("limits") && provider === cur.provider && model === cur.model && cur.enabled !== enabled) {
        await c.query("update kmc.agent_configs set enabled = $2 where id = $1", [cur.id, enabled]);
      } else {
        await c.query("update kmc.agent_configs set is_current = false where id = $1", [cur.id]);
        const lim = (k: string, cap: number) => { const v = num(f, k); return v === null ? cur[k] : Math.max(0, Math.min(cap, Math.round(v))); };
        const maxTier = ["cheap", "strong"].includes(str(f, "max_tier", 10)) ? str(f, "max_tier", 10) : cur.max_tier;
        await c.query(
          `insert into kmc.agent_configs (org_id, agent_id, version, name, priority, mission, system_prompt, prompt_version, model_tier, provider, model, tools, max_tokens, daily_cap_vnd, enabled, created_by,
             start_tier, max_tier, max_input_tokens, max_llm_calls, max_escalations, cache_ttl_hours, batch_allowed)
           values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)`,
          [u.orgId, agent, cur.version + 1, cur.name, cur.priority, cur.mission, cur.system_prompt, cur.prompt_version, cur.model_tier, provider, model, cur.tools,
            lim("max_tokens", 8000), lim("daily_cap_vnd", 10_000_000), enabled, `user:${u.userId}`,
            cur.start_tier, maxTier, lim("max_input_tokens", 50000), lim("max_llm_calls", 20), maxTier === "cheap" ? 0 : lim("max_escalations", 3), lim("cache_ttl_hours", 24 * 90),
            f.has("limits") ? str(f, "batch_allowed", 5) === "on" : cur.batch_allowed],
        );
      }
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'agent.config','agent',$3,$4)", [u.orgId, `user:${u.userId}`, agent, JSON.stringify({ provider, model, enabled })]);
    });
    return `Đã cập nhật ${agent}`;
  }, u);
}

export async function scheduleToggleAction(f: FormData) {
  const u = await requireAction("agent.config");
  return runAction("/settings/agents", async () => {
    const id = str(f, "id", 40);
    const params = str(f, "params", 4000);
    let p: unknown = undefined;
    if (params) { try { p = JSON.parse(params); } catch { throw new AppError("BAD", "Tham số phải là JSON"); } }
    await db(u, async (c) => {
      await c.query("update kmc.schedules set enabled = $2, params = coalesce($3::jsonb, params) where id = $1", [id, str(f, "enabled", 5) === "on", p === undefined ? null : JSON.stringify(p)]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'schedule.update','schedule',$3)", [u.orgId, `user:${u.userId}`, id]);
    });
    return "Đã cập nhật lịch";
  }, u);
}

export async function orgSettingAction(f: FormData) {
  const u = await requireAction("settings.read");
  return runAction("/settings", async () => {
    const key = str(f, "key", 40);
    if (!["dealer_targets", "lead_sla"].includes(key)) throw new AppError("BAD", "Khóa không hợp lệ");
    if (!can(u.role, "budget.set") && str(f, "approve", 5) === "on") throw new AppError("FORBIDDEN", "Chỉ CEO chốt cấu hình này", 403);
    let value: Record<string, unknown>;
    if (key === "dealer_targets") {
      const list = (k: string) => str(f, k, 1000).split(",").map((s) => normalizeProvince(s.trim())).filter(Boolean);
      value = { primary: list("primary"), secondary: list("secondary") };
    } else value = { first_contact_hours: num(f, "first_contact_hours") ?? 24 };
    await db(u, async (c) => {
      await c.query(`insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,$2,$3,$4,$5)
        on conflict (org_id, key) do update set value = excluded.value, status = excluded.status, updated_by = excluded.updated_by, updated_at = now()`,
        [u.orgId, key, JSON.stringify(value), str(f, "approve", 5) === "on" ? "approved" : "draft", `user:${u.userId}`]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'setting.update','org_setting',$3,$4)", [u.orgId, `user:${u.userId}`, key, JSON.stringify(value)]);
    });
    return "Đã lưu cấu hình";
  }, u);
}

export async function dlqReplayAction(f: FormData) {
  const u = await requireAction("dlq.replay");
  return runAction("/settings#dlq", async () => {
    await db(u, async (c) => {
      const d = (await c.query("select * from kmc.dead_letters where id = $1 and replayed_at is null", [str(f, "id", 40)])).rows[0];
      if (!d) throw new AppError("NOT_FOUND", "Không tìm thấy");
      if (d.source_type === "task") await c.query("update kmc.tasks set status = 'queued', attempts = 0, next_run_at = now(), last_error = 'replay' where id = $1 and status = 'failed'", [d.source_id]);
      if (d.source_type === "outbox") await c.query("update kmc.outbox set status = 'unknown', attempts = 0, next_retry_at = now() where id = $1", [d.source_id]); // reconcile first
      await c.query("update kmc.dead_letters set replayed_at = now(), replayed_by = $2 where id = $1", [d.id, u.userId]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,'dlq.replay','dead_letter',$3)", [u.orgId, `user:${u.userId}`, d.id]);
    });
    return "Đã đưa lại vào hàng đợi (kiểm tra trạng thái bên ngoài trước khi gửi lại)";
  }, u);
}

export async function createUserAction(_prev: unknown, f: FormData): Promise<{ ok?: string; error?: string; password?: string }> {
  try {
    const u = await requireAction("user.manage");
    const role = str(f, "role", 20) as Role;
    if (!ROLES.includes(role)) return { error: "Vai trò không hợp lệ" };
    if (role === "ceo" && u.role !== "ceo") return { error: "Chỉ CEO tạo tài khoản CEO" };
    const email = str(f, "email", 160).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Email không hợp lệ" };
    const password = randomBytes(12).toString("base64url");
    const provinces = str(f, "provinces", 500).split(",").map((s) => normalizeProvince(s.trim())).filter(Boolean);
    await db(u, async (c) => {
      await c.query(
        `insert into kmc.users (org_id, email, full_name, role, password_hash, provinces, is_sales_lead) values ($1,$2,$3,$4,$5,$6,$7)`,
        [u.orgId, email, str(f, "full_name", 120) || email, role, await hashPassword(password), provinces, str(f, "sales_lead", 5) === "on"],
      );
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'user.create','user',$3,$4)", [u.orgId, `user:${u.userId}`, email, JSON.stringify({ role })]);
    });
    return { ok: `Đã tạo ${email}. Gửi mật khẩu một lần qua kênh riêng; người dùng đổi mật khẩu sau khi đăng nhập.`, password };
  } catch (e) {
    const m = e instanceof Error ? e.message : String(e);
    return { error: /duplicate key/.test(m) ? "Email đã tồn tại" : e instanceof AppError ? e.message : "Lỗi hệ thống" };
  }
}

export async function userStatusAction(f: FormData) {
  const u = await requireAction("user.manage");
  return runAction("/settings/users", async () => {
    const id = str(f, "id", 40);
    if (id === u.userId) throw new AppError("SELF", "Không tự khóa tài khoản của mình");
    const active = str(f, "status", 10) === "active";
    await db(u, async (c) => {
      await c.query("update kmc.users set status = $2 where id = $1", [id, active ? "active" : "disabled"]);
      if (!active) await c.query("update kmc.sessions set revoked_at = now() where user_id = $1 and revoked_at is null", [id]);
      await c.query("update kmc.users set provinces = $2 where id = $1 and $3", [id, str(f, "provinces", 500).split(",").map((s) => normalizeProvince(s.trim())).filter(Boolean), f.has("provinces")]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,$3,'user',$4)", [u.orgId, `user:${u.userId}`, active ? "user.enable" : "user.disable", id]);
    });
    return "Đã cập nhật người dùng";
  }, u);
}

export async function integrationTestAction(f: FormData) {
  const u = await requireAction("integration.manage");
  return runAction(safeBack(f, "/settings#integrations"), async () => {
    const provider = str(f, "provider", 30);
    const result = await db(u, (c) => testIntegration(c, provider));
    await db(u, (c) => recordTest(c, u.orgId, `user:${u.userId}`, provider, result));
    if (!result.ok) throw new AppError("TEST_FAILED", `${provider}: ${result.detail}`);
    return `${provider}: ${result.detail}`;
  }, u);
}

export async function integrationModeAction(f: FormData) {
  const u = await requireAction("integration.manage");
  return runAction(safeBack(f, "/settings#integrations"), async () => {
    const mode = str(f, "mode", 30);
    if (mode === "write_production" && u.role !== "ceo") throw new AppError("FORBIDDEN", "Chỉ CEO bật ghi production", 403);
    await db(u, async (c) => {
      await c.query("update kmc.integrations set mode = $2, updated_at = now() where provider = $1", [str(f, "provider", 30), mode]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'integration.mode','integration',$3,$4)", [u.orgId, `user:${u.userId}`, str(f, "provider", 30), JSON.stringify({ mode })]);
    });
    return "Đã cập nhật kết nối";
  }, u);
}

// ------------------------------------------------------------------ V2.3 điều hành: sổ mâu thuẫn thông số, tín hiệu thị trường
export async function specConflictDecideAction(f: FormData) {
  const u = await requireAction("claim.review");
  const id = str(f, "id", 40);
  return runAction("/director#conflicts", async () => {
    const src = str(f, "source", 10);
    if (!["catalog", "mes", "other"].includes(src)) throw new AppError("BAD", "Chọn nguồn giá trị đúng");
    const note = str(f, "note", 500);
    await db(u, async (c) => {
      const x = (await c.query("select sku, field, catalog_value, mes_value from kmc.spec_conflicts where id = $1 and status = 'open' for update", [id])).rows[0];
      if (!x) throw new AppError("NOT_FOUND", "Mâu thuẫn không còn mở", 404);
      const value = src === "catalog" ? x.catalog_value : src === "mes" ? x.mes_value : str(f, "value", 60);
      if (!value) throw new AppError("BAD", "Nhập giá trị đúng khi chọn 'khác'");
      if (src === "other" && note.length < 5) throw new AppError("BAD", "Ghi nguồn/căn cứ của giá trị khác");
      await c.query("update kmc.spec_conflicts set status = 'resolved', decided_value = $2, decided_source = $3, decided_by = $4, decided_at = now(), note = coalesce(nullif($5,''), note) where id = $1",
        [id, value, src, `user:${u.userId}`, note]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'spec_conflict.decide','spec_conflict',$3,$4)",
        [u.orgId, `user:${u.userId}`, id, JSON.stringify({ sku: x.sku, field: x.field, value, source: src })]);
    });
    return "Đã chốt thông số. Bài viết được dùng giá trị đã chốt; nhớ cập nhật nguồn còn lại (catalogue hoặc MES) cho khớp.";
  }, u);
}

export async function signalStatusAction(f: FormData) {
  const u = await requireAction("task.review");
  const id = str(f, "id", 40);
  return runAction("/director#signals", async () => {
    const st = str(f, "status", 12);
    if (!["done", "dismissed"].includes(st)) throw new AppError("BAD", "Trạng thái không hợp lệ");
    await db(u, async (c) => {
      const r = await c.query("update kmc.market_signals set status = $2, outcome = $3, updated_at = now() where id = $1 and status in ('new','in_progress')", [id, st, str(f, "outcome", 300) || (st === "done" ? "Đã xử lý" : "Bỏ qua")]);
      if (!r.rowCount) throw new AppError("NOT_FOUND", "Tín hiệu đã đóng", 404);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id) values ($1,$2,$3,'market_signal',$4)", [u.orgId, `user:${u.userId}`, `signal.${st}`, id]);
    });
    return "Đã cập nhật tín hiệu";
  }, u);
}
