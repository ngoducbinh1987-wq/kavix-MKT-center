"use server";
/* Creative Studio V4.3 — thao tác của người dùng. Quyền dùng lại ma trận RBAC hiện có (không thêm quyền):
   xem content.read · tạo/sửa/gửi duyệt/dùng ảnh content.edit · duyệt ảnh sản phẩm gốc, Playbook knowledge.approve ·
   cờ có chi phí + giá nhà cung cấp + duyệt bộ nhận diện budget.set (CEO) · cờ không chi phí agent.config. */
import { requireAction, db } from "@/lib/session";
import { AppError } from "@/lib/util";
import { runAction, str } from "./run";
import { startDesign, variantsFromDoc, processBatch, docFromAsset } from "@/creative/flow";
import { submitForReview, humanDecision, useForContent } from "@/creative/store";
import { FLAGS, creativeSettings, setFlag, type Flag } from "@/creative/settings";
import { MODES, CATEGORIES, type Mode } from "@/creative/types";
import sharp from "sharp";
import { inspectImage, normalizeOriginal, autoMask, dhash } from "@/creative/imaging";
import { putBytes, getBytes } from "@/creative/storage";
import { proposeBacklog, previewBatch, stageBatch, confirmStagedBatch, type BatchItem } from "@/creative/backlog";
import { proposePlaybook, decidePlaybook, syncPerformance } from "@/creative/learning";
import { decidePlan } from "@/creative/plan";

const BACK = "/creative";
const back = (tab: string, extra = "") => `${BACK}?tab=${tab}${extra}`;
const actorOf = (u: { userId: string }) => `user:${u.userId}`;
const uuid = (v: string, what = "ID") => { if (!/^[0-9a-f-]{36}$/.test(v)) throw new AppError("BAD_ID", `${what} không hợp lệ`); return v; };

/** Tạo ảnh (mode 01–07): yêu cầu → brief + 3 concept → dựng concept tốt nhất (hoặc cả 3). */
export async function createCreativeAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("create"), async () => {
    const mode = str(f, "mode", 20) as Mode;
    if (!MODES.includes(mode) || mode === "batch" || mode === "edit") throw new AppError("BAD_MODE", "Chế độ không hợp lệ");
    const format = str(f, "format", 12) === "custom" ? `${str(f, "w", 4)}x${str(f, "h", 4)}` : str(f, "format", 12);
    let article = str(f, "article", 12000) || null;
    const contentItemId = str(f, "content_item_id", 40) || null;
    if (contentItemId) {
      uuid(contentItemId, "Bài viết");
      const ci = await db(u, async (c) => (await c.query("select i.title, v.body from kmc.content_items i left join kmc.content_versions v on v.content_item_id = i.id and v.version = i.current_version where i.id = $1", [contentItemId])).rows[0]);
      if (!ci) throw new AppError("NOT_FOUND", "Không tìm thấy bài viết");
      article = `${ci.title ?? ""}\n\n${String(ci.body ?? "")}`.slice(0, 12000);
    }
    if (mode === "from_article" && !article) throw new AppError("BAD_INPUT", "Chế độ 'Thiết kế từ bài viết' cần dán nội dung hoặc chọn bài viết");
    const r = await startDesign({ orgId: u.orgId, actor: actorOf(u), role: "kmc_web" }, {
      request: str(f, "request", 4000), mode, sku: str(f, "sku", 40) || null, channel: str(f, "channel", 30) || null, article, format,
      concepts: str(f, "concepts", 4) === "all" ? "all" : "best", contentItemId,
    });
    if (r.status === "needs_input") return { msg: `Cần chọn thêm: ${r.needs_input!.reason}`, to: back("create", `&brief=${r.brief_id}`) };
    const first = r.designs[0];
    const msg = `Đã tạo ${r.designs.length} thiết kế (${r.engine === "claude" ? "AI Designer" : "quy tắc, 0 đ"}${r.cost_vnd ? `, ${Math.round(r.cost_vnd).toLocaleString("vi-VN")} đ` : ""})${r.reason ? ` — ${r.reason}` : ""}${r.ai_background.note ? ` · ${r.ai_background.note}` : ""}`;
    return { msg, to: back("create", `&brief=${r.brief_id}&doc=${first.doc_id}`) };
  }, u);
}

/** Tạo biến thể từ brief/concept đã lưu (không gọi lại AI). */
export async function variantsAction(f: FormData) {
  const u = await requireAction("content.edit");
  const doc = str(f, "doc", 40);
  return runAction(back("edit", `&doc=${doc}`), async () => {
    uuid(doc);
    const formats = f.getAll("formats").map(String).filter(Boolean);
    const cRaw = str(f, "concept", 2);
    const out = await variantsFromDoc({ orgId: u.orgId, actor: actorOf(u), role: "kmc_web" }, doc, { formats, concept: cRaw === "" ? null : Number(cRaw) });
    return { msg: `Đã tạo ${out.length} biến thể: ${out.map((o) => o.format).join(", ")}`, to: back("edit", `&doc=${out[0].doc_id}`) };
  }, u);
}

/** Gửi GPT Art Director (A14) kiểm duyệt: code kiểm trước, GPT chấm 100 điểm, tự sửa tối đa 2 lần, rồi người. */
export async function submitReviewAction(f: FormData) {
  const u = await requireAction("content.edit");
  const doc = str(f, "doc", 40);
  return runAction(str(f, "back", 200).startsWith("/creative") ? str(f, "back", 200) : back("review", `&doc=${doc}`), async () => {
    uuid(doc);
    const o = await submitForReview(u.orgId, actorOf(u), doc);
    const label: Record<string, string> = { APPROVED: "ĐẠT", REVISION_REQUIRED: "Cần sửa", REJECTED: "Không đạt", HUMAN_REVIEW_REQUIRED: "Cần người duyệt", PENDING_GPT_REVIEW: "Chờ GPT (chưa bật/không gọi được)" };
    return `Kiểm duyệt: ${label[o.decision] ?? o.decision}${o.total !== null ? ` — ${o.total}/100` : ""}${o.auto_revised ? ` · tự sửa ${o.auto_revised} lần` : ""}${o.cost_vnd ? ` · ${Math.round(o.cost_vnd).toLocaleString("vi-VN")} đ` : ""}${o.notes.length ? ` · ${o.notes.slice(0, 2).join("; ")}` : ""}`;
  }, u);
}

/** Người duyệt cuối (CEO/Marketing). Duyệt chỉ hợp lệ khi đã có GPT ≥ 90 trên đúng tệp (ràng buộc DB). Duyệt ảnh ≠ quyền đăng. */
export async function humanDecisionAction(f: FormData) {
  const u = await requireAction("content.edit");
  const doc = str(f, "doc", 40);
  return runAction(back("review", `&doc=${doc}`), async () => {
    uuid(doc);
    const d = str(f, "decision", 20);
    if (!["APPROVED", "REJECTED", "REVISION_REQUIRED"].includes(d)) throw new AppError("BAD_INPUT", "Quyết định không hợp lệ");
    await db(u, (c) => humanDecision(c, u.orgId, doc, d as "APPROVED", str(f, "note", 900), u.role === "ceo" ? "ceo" : "marketing"));
    return d === "APPROVED" ? "Đã duyệt ảnh (vào nguồn ảnh cho bài đăng; việc đăng vẫn theo quy trình duyệt hiện có)" : "Đã ghi quyết định";
  }, u);
}

/** Lưu bản nháp: đặt tên + ghi chú (không đổi nội dung, không duyệt). */
export async function saveDraftAction(f: FormData) {
  const u = await requireAction("content.edit");
  const doc = str(f, "doc", 40);
  return runAction(back("edit", `&doc=${doc}`), async () => {
    uuid(doc);
    const title = str(f, "title", 120);
    if (!title) throw new AppError("BAD_INPUT", "Nhập tên thiết kế");
    await db(u, (c) => c.query("update kmc.creative_docs set title = $2 where id = $1", [doc, title]));
    return "Đã lưu bản nháp";
  }, u);
}

/** Lưu thư viện: cập nhật nhóm ảnh, mô tả, từ khóa của ảnh (KHÔNG duyệt; ảnh chưa duyệt không vào nguồn đăng tự động). */
export async function saveToLibraryAction(f: FormData) {
  const u = await requireAction("content.edit");
  const asset = str(f, "asset", 40);
  return runAction(str(f, "back", 200).startsWith("/creative") ? str(f, "back", 200) : back("library"), async () => {
    uuid(asset);
    const category = str(f, "category", 30);
    if (category && !(CATEGORIES as readonly string[]).includes(category)) throw new AppError("BAD_INPUT", "Nhóm ảnh không hợp lệ");
    const kw = str(f, "keywords", 300).split(/[,;]+/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
    await db(u, (c) => c.query(
      `update kmc.media_assets set category = coalesce(nullif($2,''), category), description = coalesce(nullif($3,''), description), keywords = case when $4::text[] = '{}' then keywords else $4 end,
          search_text = lower(coalesce(search_text,'') || ' ' || $5) where id = $1`,
      [asset, category, str(f, "description", 500), kw, [str(f, "description", 500), ...kw].join(" ").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d")]));
    return "Đã lưu vào thư viện";
  }, u);
}

/** Dùng ảnh cho bài viết: chỉ ảnh đã duyệt + qua chính sách đa dạng (30 ngày/kênh, không lặp template liên tiếp). */
export async function useForContentAction(f: FormData) {
  const u = await requireAction("content.edit");
  const asset = str(f, "asset", 40);
  return runAction(str(f, "back", 200).startsWith("/creative") ? str(f, "back", 200) : back("library"), async () => {
    uuid(asset);
    const ci = str(f, "content_item_id", 40) || null;
    if (ci) uuid(ci, "Bài viết");
    const channel = str(f, "channel", 30) || "facebook";
    await db(u, (c) => useForContent(c, u.orgId, asset, ci, channel));
    return `Đã gắn ảnh cho ${ci ? "bài viết" : `kênh ${channel}`} (ghi lịch sử sử dụng)`;
  }, u);
}

/** Tải ảnh lên thư viện: kiểm định dạng/kích thước/giải mã, xóa EXIF/GPS, chống trùng SHA-256. Ảnh tải lên chờ người xác nhận quyền + duyệt. */
export async function uploadAssetAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("library"), async () => {
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) throw new AppError("BAD_INPUT", "Chọn tệp ảnh (PNG/JPEG/WebP)");
    const category = str(f, "category", 30) || "original";
    if (!(CATEGORIES as readonly string[]).includes(category)) throw new AppError("BAD_INPUT", "Nhóm ảnh không hợp lệ");
    const origin = str(f, "origin", 20) || "real_photo";
    if (!["real_photo", "licensed", "reference", "technical"].includes(origin)) throw new AppError("BAD_INPUT", "Nguồn gốc không hợp lệ (ảnh AI chỉ tạo trong Studio)");
    const buf = Buffer.from(await file.arrayBuffer());
    await inspectImage(buf);
    const n = await normalizeOriginal(buf);
    const codes = [...new Set(str(f, "product_codes", 200).toUpperCase().split(/[,;\s]+/).filter(Boolean))].slice(0, 10);
    const title = str(f, "title", 120) || file.name.slice(0, 120);
    const r = await db(u, async (c) => {
      const s = await creativeSettings(c);
      if (codes.length) {
        const known = (await c.query("select code from kmc.mes_products where code = any($1::text[])", [codes])).rows.map((x) => x.code as string);
        const bad = codes.filter((x) => !known.includes(x));
        if (bad.length) throw new AppError("BAD_SKU", `Mã SP không có trong MES: ${bad.join(", ")}`);
      }
      const stored = await putBytes(c, u.orgId, n.bytes, n.mime, s.storage, s.db_storage_cap_mb);
      const dup = (await c.query("select id, title from kmc.media_assets where sha256 = $1", [stored.sha256])).rows[0];
      if (dup) return { dup: true, id: dup.id as string, title: dup.title as string };
      const subject = ({ factory: "factory", quality: "test", application: "project", product: "product", branding: "brand", brand_asset: "brand" } as Record<string, string>)[category] ?? "other";
      const id = (await c.query(
        `insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage, storage_path, source, rights, approved, subject, product_codes, width, height, status, category, origin, description, search_text)
         values ($1,'image',$2,$3,$4,$5,$6,$7,'upload',$8,false,$9,$10,$11,$12,'ready',$13,$14,$15,$16) returning id`,
        [u.orgId, title, stored.sha256, stored.mime_type, stored.size_bytes, stored.storage, stored.storage_path, origin === "licensed" ? "licensed" : "needs_review", subject, codes, n.width, n.height, category, origin,
          str(f, "description", 500) || null, `${title} ${str(f, "description", 500)} ${codes.join(" ")} ${category}`.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").toLowerCase()])).rows[0].id as string;
      await c.query("update kmc.media_assets set phash = $2 where id = $1", [id, await dhash(n.bytes)]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.upload','media_asset',$3,$4)", [u.orgId, actorOf(u), id, JSON.stringify({ category, origin, bytes: stored.size_bytes })]);
      return { dup: false, id, title };
    });
    return r.dup ? `Ảnh đã có trong thư viện ("${r.title}") — không tạo bản trùng` : `Đã tải lên "${r.title}" — chờ xác nhận quyền sử dụng + duyệt`;
  }, u);
}

/** Xác nhận quyền + duyệt ảnh tải lên (ảnh thật). Ảnh do Studio/AI tạo không duyệt ở đây (phải qua GPT ≥ 90). */
export async function approveUploadAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("library"), async () => {
    const id = uuid(str(f, "asset", 40));
    const ok = str(f, "decision", 10) === "approve";
    const rights = str(f, "rights", 20) || "owned";
    if (!["owned", "licensed", "forbidden"].includes(rights)) throw new AppError("BAD_INPUT", "Quyền không hợp lệ");
    await db(u, async (c) => {
      const a = (await c.query("select source from kmc.media_assets where id = $1", [id])).rows[0];
      if (!a) throw new AppError("NOT_FOUND", "Không tìm thấy ảnh");
      if (["creative", "ai"].includes(a.source)) throw new AppError("FORBIDDEN", "Ảnh do Studio/AI tạo phải qua GPT Art Director (≥ 90) — dùng tab Kiểm duyệt");
      // Ảnh thật tải lên: duyệt = xác nhận quyền + cờ approved (review_status chỉ dành cho kiểm duyệt GPT của ảnh Studio).
      await c.query("update kmc.media_assets set approved = $2, rights = $3 where id = $1", [id, ok && rights !== "forbidden", ok ? rights : "forbidden"]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.asset_review','media_asset',$3,$4)", [u.orgId, actorOf(u), id, JSON.stringify({ ok, rights })]);
    });
    return ok ? "Đã duyệt ảnh" : "Đã đánh dấu không được dùng";
  }, u);
}

/** Đăng ký ảnh sản phẩm gốc cho Product Lock (chờ Kỹ thuật/CEO duyệt). Tự tách nền nếu nền đồng màu; có thể kèm mặt nạ PNG. */
export async function productRefAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("brand"), async () => {
    const asset = uuid(str(f, "asset", 40), "Ảnh");
    const sku = str(f, "sku", 40).toUpperCase();
    const mask = f.get("mask");
    const msg = await db(u, async (c) => {
      if (!(await c.query("select 1 from kmc.mes_products where code = $1", [sku])).rowCount) throw new AppError("BAD_SKU", `Mã ${sku} không có trong MES`);
      const a = (await c.query("select id, storage, storage_path, sha256, mime_type from kmc.media_assets where id = $1 and kind = 'image' and source in ('upload','drive','repo','brand_asset')", [asset])).rows[0];
      if (!a) throw new AppError("NOT_FOUND", "Chỉ dùng ảnh chụp thật đã tải lên (không dùng ảnh AI/ảnh Studio)");
      const bytes = await getBytes(c, a);
      let maskId: string | null = null, method: string | null = null, bbox: unknown = null, note = "";
      if (mask instanceof File && mask.size) {
        const mb = Buffer.from(await mask.arrayBuffer());
        const mi = await inspectImage(mb);
        const ai = await inspectImage(bytes);
        if (Math.abs(mi.width / mi.height - ai.width / ai.height) > 0.01) throw new AppError("BAD_MASK", "Mặt nạ phải cùng tỉ lệ khung với ảnh gốc");
        const s = await creativeSettings(c);
        const st = await putBytes(c, u.orgId, await sharp(mb).greyscale().png().toBuffer(), "image/png", s.storage, s.db_storage_cap_mb);
        maskId = (await c.query(`insert into kmc.media_assets (org_id, kind, title, sha256, mime_type, size_bytes, storage, storage_path, source, rights, approved, subject, product_codes, width, height, status, category, origin)
          values ($1,'image',$2,$3,$4,$5,$6,$7,'upload','owned',false,'product',$8,$9,$10,'ready','original','reference') on conflict do nothing returning id`,
          [u.orgId, `Mặt nạ ${sku}`, st.sha256, st.mime_type, st.size_bytes, st.storage, st.storage_path, [sku], mi.width, mi.height])).rows[0]?.id
          ?? (await c.query("select id from kmc.media_assets where sha256 = $1", [st.sha256])).rows[0].id;
        method = "uploaded";
      } else {
        const m = await autoMask(bytes);
        if (m && m.confidence >= 0.6) { method = m.method; bbox = m.bbox; note = ` · tự tách nền (độ tin cậy ${Math.round(m.confidence * 100)}%)`; }
        else note = " · KHÔNG tự tách được nền (nền không đồng màu) → tải thêm mặt nạ PNG, nếu không ảnh sẽ cần người kiểm (HUMAN_REVIEW)";
      }
      const ver = Number((await c.query("select coalesce(max(version),0)+1 v from kmc.product_references where sku = $1", [sku])).rows[0].v);
      await c.query(`insert into kmc.product_references (org_id, sku, version, asset_id, mask_asset_id, mask_method, bbox, view, notes) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [u.orgId, sku, ver, asset, maskId, method, bbox ? JSON.stringify(bbox) : null, str(f, "view", 60) || null, str(f, "notes", 300) || null]);
      await c.query("update kmc.media_assets set product_codes = (select array(select distinct unnest(product_codes || array[$2::text]))) where id = $1", [asset, sku]);
      return `Đã đăng ký ảnh gốc ${sku} v${ver}${note} — chờ Kỹ thuật/CEO duyệt`;
    });
    return msg;
  }, u);
}

export async function approveProductRefAction(f: FormData) {
  const u = await requireAction("knowledge.approve");
  return runAction(back("brand"), async () => {
    const id = uuid(str(f, "ref", 40));
    const ok = str(f, "decision", 10) === "approve";
    await db(u, async (c) => {
      const r = (await c.query("update kmc.product_references set status = $2, approved_by = case when $2 = 'approved' then $3 else null end, approved_at = case when $2 = 'approved' then now() else null end where id = $1 and status <> $2 returning asset_id", [id, ok ? "approved" : "retired", actorOf(u)])).rows[0];
      if (!r) throw new AppError("STATE", "Ảnh gốc đã ở trạng thái này");
      if (ok) await c.query("update kmc.media_assets set approved = true, rights = case when rights = 'needs_review' then 'owned' else rights end where id = $1 and source <> 'creative' and source <> 'ai'", [r.asset_id]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.product_ref','product_reference',$3,$4)", [u.orgId, actorOf(u), id, JSON.stringify({ ok })]);
    });
    return ok ? "Đã duyệt ảnh sản phẩm gốc (Product Lock dùng ảnh này)" : "Đã ngừng dùng ảnh gốc";
  }, u);
}

/** Bộ nhận diện: CEO nhập mã màu CHÍNH THỨC (từ tài liệu nhận diện gốc) → phiên bản nháp mới; CEO duyệt → active. Không tự quy đổi RAL → HEX. */
export async function brandColorsAction(f: FormData) {
  const u = await requireAction("budget.set");
  return runAction(back("brand"), async () => {
    const dark = str(f, "dark", 7), accent = str(f, "accent", 7), source = str(f, "source", 200);
    if (!/^#[0-9a-fA-F]{6}$/.test(dark) || !/^#[0-9a-fA-F]{6}$/.test(accent)) throw new AppError("BAD_INPUT", "Mã màu dạng #RRGGBB");
    if (source.length < 5) throw new AppError("BAD_INPUT", "Ghi nguồn mã màu (vd: Brand guideline KAVIX 2025 trang 4) — không nhập màu đoán");
    await db(u, async (c) => {
      const cur = (await c.query("select version, spec from kmc.creative_brand_versions order by version desc limit 1")).rows[0];
      if (!cur) throw new AppError("STATE", "Chưa có bộ nhận diện");
      const spec = { ...cur.spec, colors: { ...cur.spec.colors, brand_official: { dark, accent }, brand_official_note: `Nguồn: ${source} (nhập bởi ${actorOf(u)})` } };
      await c.query("insert into kmc.creative_brand_versions (org_id, version, spec, status) values ($1,$2,$3,'draft')", [u.orgId, cur.version + 1, JSON.stringify(spec)]);
    });
    return "Đã tạo bộ nhận diện bản nháp mới với màu chính thức — duyệt để áp dụng";
  }, u);
}

export async function approveBrandAction(f: FormData) {
  const u = await requireAction("budget.set");
  return runAction(back("brand"), async () => {
    const v = Number(str(f, "version", 4));
    await db(u, async (c) => {
      const r = (await c.query("select status from kmc.creative_brand_versions where version = $1", [v])).rows[0];
      if (!r || r.status !== "draft") throw new AppError("STATE", "Chỉ duyệt được bản nháp");
      await c.query("update kmc.creative_brand_versions set status = 'retired' where status = 'active'");
      await c.query("update kmc.creative_brand_versions set status = 'active', approved_by = $2, approved_at = now() where version = $1", [v, actorOf(u)]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.brand_approve','brand_version',$3,'{}')", [u.orgId, actorOf(u), String(v)]);
    });
    return `Đã duyệt bộ nhận diện v${v}`;
  }, u);
}

/** Cờ tính năng. Cờ có chi phí (AI) chỉ CEO; cờ không chi phí: CEO/Quản trị. */
export async function setFlagAction(f: FormData) {
  const flag = str(f, "flag", 20) as Flag;
  const paid = ["ai_generation", "ai_editing", "gpt_review"].includes(flag);
  const u = await requireAction(paid ? "budget.set" : "agent.config");
  return runAction(back("brand"), async () => {
    if (!FLAGS.includes(flag)) throw new AppError("BAD_INPUT", "Cờ không hợp lệ");
    const on = str(f, "on", 3) === "1";
    await db(u, (c) => setFlag(c, u.orgId, actorOf(u), flag, on));
    return `${on ? "Đã bật" : "Đã tắt"} cờ ${flag}${paid && on ? " — lượt gọi AI vẫn cần ngân sách đã duyệt (Ngân sách & chi phí); thiếu → tự chặn" : ""}`;
  }, u);
}

/** Nhà cung cấp tạo ảnh: model + giá/ảnh do NGƯỜI xác minh (CEO). Không có giá → không gọi. */
export async function imageProviderAction(f: FormData) {
  const u = await requireAction("budget.set");
  return runAction(back("brand"), async () => {
    const id = str(f, "id", 10);
    if (!["openai", "gemini"].includes(id)) throw new AppError("BAD_INPUT", "Nhà cung cấp không hợp lệ");
    const model = str(f, "model", 80) || null;
    if (model && !/^[a-z0-9][a-z0-9._-]{1,79}$/i.test(model)) throw new AppError("BAD_INPUT", "Tên model không hợp lệ");
    const price = Number(str(f, "price", 12).replace(/[.\s]/g, "")) || null;
    const enabled = str(f, "enabled", 3) === "1";
    const capRaw = str(f, "max_per_day", 4).trim();
    const max_per_day = capRaw === "" ? null : Number(capRaw);
    if (max_per_day !== null && (!Number.isInteger(max_per_day) || max_per_day < 0 || max_per_day > 500)) throw new AppError("BAD_INPUT", "Lượt/ngày phải là số nguyên 0–500 (để trống = mặc định)");
    if (enabled && (!model || !price)) throw new AppError("BAD_INPUT", "Bật nhà cung cấp cần model + giá/ảnh (VNĐ) đã xác minh trên trang giá chính thức");
    await db(u, async (c) => {
      const s = await creativeSettings(c);
      const list = s.image_providers.map((p) => (p.id === id ? { ...p, enabled, model, price_vnd_per_image: price, price_verified_by: price ? actorOf(u) : null, price_verified_at: price ? new Date().toISOString() : null, max_per_day } : p));
      await c.query(`update kmc.org_settings set value = value || $1, updated_by = $2, updated_at = now() where key = 'creative_studio'`, [JSON.stringify({ image_providers: list }), actorOf(u)]);
      await c.query("insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'creative.image_provider','org_setting','creative_studio',$3)", [u.orgId, actorOf(u), JSON.stringify({ id, enabled, model, price, max_per_day })]);
    });
    return "Đã lưu nhà cung cấp ảnh";
  }, u);
}

/** Creative Backlog: đề xuất việc từ kế hoạch nội dung 7–30 ngày + khoảng trống thư viện (không tự sản xuất). */
export async function proposeBacklogAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("create"), async () => {
    const days = Math.min(30, Math.max(7, Number(str(f, "days", 2)) || 30));
    const r = await db(u, async (c) => proposeBacklog(c, u.orgId, await creativeSettings(c), days));
    return `Backlog: thêm ${r.created} việc, bỏ qua ${r.skipped} việc đã có`;
  }, u);
}

export async function backlogJobAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("create"), async () => {
    const id = uuid(str(f, "job", 40));
    const act = str(f, "act", 10);
    if (act === "cancel") { await db(u, (c) => c.query("update kmc.creative_jobs set status = 'cancelled' where id = $1 and status in ('proposed','needs_confirmation','queued')", [id])); return "Đã hủy việc"; }
    if (act !== "make") throw new AppError("BAD_INPUT", "Thao tác không hợp lệ");
    const j = await db(u, async (c) => (await c.query("select job_type, params, required_provider from kmc.creative_jobs where id = $1 and status = 'proposed'", [id])).rows[0]);
    if (!j) throw new AppError("STATE", "Việc không còn ở trạng thái đề xuất");
    if (j.required_provider === "human_photo") throw new AppError("REAL_PHOTO", "Việc này cần ẢNH CHỤP THẬT (nhà máy/thử nghiệm/công trình) — chụp và tải lên tab Thư viện, không tạo bằng AI");
    const p = j.params as { request?: string; sku?: string; channel?: string; format?: string; mode?: Mode; article?: string };
    const r = await startDesign({ orgId: u.orgId, actor: actorOf(u), role: "kmc_web" }, { request: p.request ?? "Ảnh theo kế hoạch nội dung", mode: p.mode ?? "ad_design", sku: p.sku ?? null, channel: p.channel ?? null, article: p.article ?? null, format: p.format ?? "1080x1350" });
    await db(u, (c) => c.query("update kmc.creative_jobs set status = $2, result = $3, doc_id = $4 where id = $1", [id, r.status === "created" ? "succeeded" : "needs_confirmation", JSON.stringify({ brief_id: r.brief_id, status: r.status }), r.designs[0]?.doc_id ?? null]));
    return { msg: r.status === "created" ? "Đã tạo ảnh cho việc backlog" : "Cần chọn thêm thông tin", to: back("create", `&brief=${r.brief_id}${r.designs[0] ? `&doc=${r.designs[0].doc_id}` : ""}`) };
  }, u);
}

/** Lô (mode 08): mỗi dòng "yêu cầu | SKU | khổ | kênh". Bước 1 xem trước (chưa chạy) → bước 2 xác nhận → chạy từng phần, lỗi mục nào chỉ hỏng mục đó. */
export async function stageBatchAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("create"), async () => {
    const lines = str(f, "lines", 20000).split(/\n/).map((x) => x.trim()).filter(Boolean).slice(0, 50);
    const mode = (str(f, "mode", 20) || "ad_design") as BatchItem["mode"];
    const items: BatchItem[] = lines.map((l) => { const [request, sku, format, channel] = l.split("|").map((x) => x?.trim()); return { request: request ?? "", sku: sku || null, format: format || str(f, "format", 12) || "1080x1350", channel: channel || null, mode }; });
    const s = await db(u, creativeSettings);
    const useAi = s.enabled && s.ai_editing;
    const p = previewBatch(items, { maxItems: 50, designerCostVnd: useAi ? null : 0, useAi });
    const id = await db(u, (c) => stageBatch(c, u.orgId, items, p));
    const bad = p.items.filter((x) => !x.ok);
    return { msg: `Xem trước lô: ${p.count} ảnh hợp lệ${bad.length ? `, loại ${bad.length} dòng (${bad.slice(0, 3).map((b) => `dòng ${b.index + 1}: ${b.problem}`).join("; ")})` : ""} · chi phí ${p.estimated_cost_vnd === null ? "chưa xác định" : `${p.estimated_cost_vnd.toLocaleString("vi-VN")} đ`}`, to: back("create", `&batch=${id}`) };
  }, u);
}

export async function confirmBatchAction(f: FormData) {
  const u = await requireAction("content.edit");
  const id = str(f, "batch", 40);
  return runAction(back("create", `&batch=${id}`), async () => {
    uuid(id);
    const n = await db(u, (c) => confirmStagedBatch(c, id, actorOf(u)));
    return `Đã xác nhận ${n} ảnh — bấm "Chạy tiếp" để sản xuất (tối đa 5 ảnh mỗi lần)`;
  }, u);
}

export async function runBatchAction(f: FormData) {
  const u = await requireAction("content.edit");
  const id = str(f, "batch", 40);
  return runAction(back("create", `&batch=${id}`), async () => {
    uuid(id);
    const r = await processBatch({ orgId: u.orgId, actor: actorOf(u), role: "kmc_web" }, id, { maxItems: 5 });
    return `Lô: xong ${r.done}, cần chọn thêm ${r.needs_input}, lỗi ${r.failed}, còn ${r.remaining}`;
  }, u);
}

/** Học sáng tạo: đồng bộ hiệu quả bài đăng → đề xuất Playbook (≥ 3 bằng chứng/quy tắc) → người duyệt. Không tự đổi brand/sản phẩm/chứng nhận. */
export async function syncLearningAction() {
  const u = await requireAction("content.edit");
  return runAction(back("performance"), async () => {
    const n = await db(u, (c) => syncPerformance(c, u.orgId));
    return `Đã đồng bộ hiệu quả ${n} ảnh`;
  }, u);
}
export async function proposePlaybookAction() {
  const u = await requireAction("content.edit");
  return runAction(back("performance"), async () => {
    const s = await db(u, creativeSettings);
    if (!s.learning) throw new AppError("CREATIVE_LEARNING_OFF", "Cờ 'Học tập sáng tạo' đang tắt");
    const r = await db(u, (c) => proposePlaybook(c, u.orgId));
    return r.version ? `Đề xuất Playbook v${r.version} (${r.rules.length} quy tắc) — chờ duyệt` : r.reason ?? "Chưa đủ bằng chứng";
  }, u);
}
export async function decidePlaybookAction(f: FormData) {
  const u = await requireAction("knowledge.approve");
  return runAction(back("performance"), async () => {
    const v = Number(str(f, "version", 4));
    await db(u, (c) => decidePlaybook(c, v, str(f, "decision", 10) === "approve", actorOf(u)));
    return "Đã ghi quyết định Playbook";
  }, u);
}


/** Mode 02 — chỉnh sửa ảnh có sẵn trong thư viện (ảnh gốc giữ nguyên, tạo tài liệu lớp mới). */
export async function editAssetAction(f: FormData) {
  const u = await requireAction("content.edit");
  return runAction(back("library"), async () => {
    const asset = uuid(str(f, "asset", 40));
    const r = await docFromAsset({ orgId: u.orgId, actor: actorOf(u), role: "kmc_web" }, asset, { headline: str(f, "headline", 140) || null });
    return { msg: "Đã mở ảnh trong trình chỉnh sửa (ảnh gốc giữ nguyên)", to: back("edit", `&doc=${r.doc_id}`) };
  }, u);
}

/** Kế hoạch sáng tạo tuần (V4.3 P14): người duyệt/loại bản A01 đề xuất. */
export async function decideCreativePlanAction(f: FormData) {
  const u = await requireAction("knowledge.approve");
  return runAction(back("overview"), async () => {
    const week = str(f, "week", 10);
    if (!/^\d{4}-W\d{2}$/.test(week)) throw new AppError("BAD_WEEK", "Tuần không hợp lệ");
    const approve = str(f, "decision", 10) === "approve";
    const p = await db(u, (c) => decidePlan(c, u.orgId, actorOf(u), week, approve, str(f, "note", 400) || undefined));
    return approve ? `Đã duyệt kế hoạch ${week}: ${p.topics.length} chủ đề — video vào lịch, ảnh dựng theo ngày` : `Đã loại kế hoạch ${week}`;
  }, u);
}
