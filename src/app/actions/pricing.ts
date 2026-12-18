"use server";
/* Bảng giá — thao tác giao diện. Quyền: requireAction (vai trò) + pricing_has (ID) trong src/pricing/store + RLS/trigger DB. */
import { requireAction, db } from "@/lib/session";
import { AppError, ictDate } from "@/lib/util";
import { runAction, str, num, dec } from "./run";
import {
  createKavixDraft, setKavixStatus, createDoc, updateDoc, addDocFile, upsertLine, confirmDoc, voidDoc, addIndex, voidIndex, addRule, runComparison, assertIntel,
  type DocInput, type LineInput, type Viewer,
} from "@/pricing/store";
import { refreshIndices } from "@/pricing/indices";
import { runModel, submitFromModel, decideFromModel } from "@/pricing/modelStore";
import { parsePastedRows, normalizeCompetitor, weekStartOf, parseAmount, type Material } from "@/pricing/f120";

type U = Awaited<ReturnType<typeof requireAction>>;
const who = (u: U): Viewer => ({ userId: u.userId, orgId: u.orgId, role: u.role });
const K = "/pricing/kavix";
const F = "/pricing/f120";
const id = (f: FormData, k = "id") => { const v = str(f, k, 60); if (!/^[0-9a-f-]{36}$/.test(v)) throw new AppError("BAD_ID", "ID không hợp lệ", 400); return v; };
const bool = (f: FormData, k: string): boolean | null => { const v = str(f, k, 10); return v === "yes" ? true : v === "no" ? false : null; };
const pct = (f: FormData, k: string) => { const v = dec(f, k); return v === null || Number.isNaN(v) ? null : v / 100; };
/** Số tiền / số lượng: "19.403" = 19403 (dấu chấm nghìn kiểu Việt), "12,5" = 12.5. */
const amt = (f: FormData, k: string) => { const t = str(f, k, 40); if (!t) return null; const v = parseAmount(t); if (v === null) throw new AppError("BAD_NUMBER", `Số không hợp lệ: ${t}`, 422); return v; };
const decN = (f: FormData, k: string) => { const v = dec(f, k); if (Number.isNaN(v)) throw new AppError("BAD_NUMBER", `Số không hợp lệ: ${k}`, 422); return v; };

// ---------------------------------------------------------------- giá Kavix
export async function kavixDraft(f: FormData) {
  const u = await requireAction("pricing.edit");
  return runAction(K, async () => {
    await db(u, (c) => createKavixDraft(c, who(u), { sku: str(f, "sku", 60), price: amt(f, "price") ?? 0, effectiveFrom: str(f, "effective_from", 10), note: str(f, "note", 500) }));
    return "Đã tạo bản nháp giá. Gửi duyệt để BoD ban hành.";
  }, u);
}

export async function kavixStatus(f: FormData) {
  const to = str(f, "to", 10) as "pending" | "draft" | "approved" | "rejected";
  if (!["pending", "draft", "approved", "rejected"].includes(to)) throw new AppError("BAD", "Thao tác không hợp lệ", 400);
  const u = await requireAction(to === "approved" || to === "rejected" ? "pricing.read" : "pricing.edit");
  return runAction(K, async () => {
    await db(u, (c) => setKavixStatus(c, who(u), id(f), to, str(f, "note", 500)));
    return { pending: "Đã gửi chờ BoD duyệt", draft: "Đã rút về nháp", approved: "Đã ban hành giá (bản cũ tự hết hiệu lực từ ngày trước ngày hiệu lực mới)", rejected: "Đã từ chối" }[to];
  }, u);
}

// ---------------------------------------------------------------- chứng từ đối thủ
function docInput(f: FormData): DocInput {
  const comp = str(f, "competitor", 40);
  if (!normalizeCompetitor(comp)) throw new AppError("BAD_COMPETITOR", "Hãng không thuộc phạm vi (Việt Hàn, SPL, Hotion)", 422);
  return {
    competitor: comp, title: str(f, "title", 200), doc_no: str(f, "doc_no", 80), issued_on: str(f, "issued_on", 10), valid_until: str(f, "valid_until", 10) || null,
    currency: ["VND", "USD", "CNY"].includes(str(f, "currency", 3)) ? str(f, "currency", 3) : "VND", vat_included: bool(f, "vat_included"), vat_rate: pct(f, "vat_rate_pct"),
    vat_note: str(f, "vat_note", 300), delivery_terms: str(f, "delivery_terms", 300), payment_terms: str(f, "payment_terms", 300), adjustment_clause: str(f, "adjustment_clause", 2000),
    copper_series: str(f, "copper_series", 40) || null, copper_mode: str(f, "copper_mode", 20) || null, copper_base_value: amt(f, "copper_base_value"),
    copper_base_unit: str(f, "copper_base_unit", 20) || null, copper_note: str(f, "copper_note", 300),
    source_kind: ["pdf", "image", "excel", "manual", "other"].includes(str(f, "source_kind", 10)) ? str(f, "source_kind", 10) : "manual", note: str(f, "note", 1000),
  };
}
async function fileOf(f: FormData) {
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return null;
  return { name: file.name, type: file.type, bytes: Buffer.from(await file.arrayBuffer()) };
}

export async function newCompetitorDoc(f: FormData) {
  const u = await requireAction();
  return runAction(`${F}/import`, async () => {
    const a = docInput(f);
    const file = await fileOf(f);
    const docId = await db(u, async (c) => {
      const d = await createDoc(c, who(u), a);
      if (file) await addDocFile(c, who(u), d, file);
      return d;
    });
    return { msg: "Đã lưu chứng từ nháp. Nhập/dán dòng hàng, xem trước rồi bấm Xác nhận.", to: `${F}/doc/${docId}` };
  }, u);
}

export async function editCompetitorDoc(f: FormData) {
  const u = await requireAction();
  const d = id(f);
  return runAction(`${F}/doc/${d}`, async () => {
    const a = docInput(f);
    const file = await fileOf(f);
    await db(u, async (c) => { await updateDoc(c, who(u), d, a); if (file) await addDocFile(c, who(u), d, file); });
    return "Đã lưu thông tin chứng từ";
  }, u);
}

function materials(f: FormData): Material[] {
  const out: Material[] = [];
  const cu = decN(f, "kg_copper");
  if (cu !== null) out.push({ material: "copper", kg_per_m: cu, source: str(f, "norm_source", 200) || null });
  for (const m of ["xlpo", "silicone", "lszh", "pvc", "pe"]) {
    const v = decN(f, `kg_${m}`);
    if (v !== null) out.push({ material: m, kg_per_m: v, source: str(f, "norm_source", 200) || null });
  }
  const other = str(f, "kg_other_material", 20).toLowerCase();
  const ov = decN(f, "kg_other");
  if (other && ov !== null) out.push({ material: other.replace(/[^a-z_]/g, ""), kg_per_m: ov, series: str(f, "kg_other_series", 40) || null, source: str(f, "norm_source", 200) || null });
  return out;
}

export async function saveCompetitorLine(f: FormData) {
  const u = await requireAction();
  const d = id(f, "doc_id");
  return runAction(`${F}/doc/${d}`, async () => {
    const cur = str(f, "currency", 3);
    const a: LineInput = {
      spec_text: str(f, "spec_text", 500), kavix_sku: str(f, "kavix_sku", 60) || null, cores: num(f, "cores"), section_mm2: decN(f, "section_mm2"), shielded: bool(f, "shielded"),
      fire_rating: str(f, "fire_rating", 40) || null, fire_confirmed: str(f, "fire_confirmed", 5) === "on", fire_note: str(f, "fire_note", 300),
      price_kind: str(f, "price_kind", 10), raw_price: amt(f, "raw_price"), raw_price_max: amt(f, "raw_price_max"), raw_price_text: str(f, "raw_price_text", 100),
      currency: ["VND", "USD", "CNY"].includes(cur) ? cur : null, price_unit: ["m", "roll", "km"].includes(str(f, "price_unit", 4)) ? str(f, "price_unit", 4) : "m",
      m_per_roll: amt(f, "m_per_roll"), qty: amt(f, "qty"), qty_unit: str(f, "qty_unit", 20), vat_included: bool(f, "vat_included"), vat_rate: pct(f, "vat_rate_pct"),
      fx_rate: amt(f, "fx_rate"), fx_note: str(f, "fx_note", 200), materials: materials(f), fuel_cost_per_m: amt(f, "fuel_cost_per_m"), fuel_note: str(f, "fuel_note", 300),
      note: str(f, "note", 500),
    };
    const lineId = str(f, "line_id", 60);
    await db(u, (c) => upsertLine(c, who(u), d, /^[0-9a-f-]{36}$/.test(lineId) ? lineId : null, a));
    return "Đã lưu dòng hàng";
  }, u);
}

/** Dán bảng từ Excel → dòng nháp (giá nguyên văn, quy cách tự nhận diện) để người xem trước và sửa từng dòng. */
export async function pasteCompetitorLines(f: FormData) {
  const u = await requireAction();
  const d = id(f, "doc_id");
  return runAction(`${F}/doc/${d}`, async () => {
    const rows = parsePastedRows(str(f, "rows", 20000));
    if (!rows.length) throw new AppError("EMPTY", "Không đọc được dòng nào (mỗi dòng: quy cách<TAB>đơn giá[<TAB>số lượng])", 422);
    const kind = str(f, "price_kind", 10);
    const unit = ["m", "roll", "km"].includes(str(f, "price_unit", 4)) ? str(f, "price_unit", 4) : "m";
    const mpr = amt(f, "m_per_roll");
    let n = 0;
    await db(u, async (c) => {
      for (const r of rows) {
        if (!r.raw_price) continue;
        await upsertLine(c, who(u), d, null, {
          spec_text: r.spec_text, kavix_sku: null, cores: r.parsed.cores, section_mm2: r.parsed.section_mm2, shielded: r.parsed.shielded, fire_rating: null, fire_confirmed: false,
          price_kind: kind, raw_price: r.raw_price, raw_price_max: null, raw_price_text: r.raw_price_text, currency: null, price_unit: unit, m_per_roll: mpr, qty: r.qty,
          vat_included: null, vat_rate: null, fx_rate: null, materials: [], fuel_cost_per_m: null,
        });
        n++;
      }
    });
    return `Đã thêm ${n}/${rows.length} dòng nháp. Kiểm tra quy cách, ghép SKU, cấp chịu lửa từng dòng trước khi xác nhận.`;
  }, u);
}

export async function confirmCompetitorDoc(f: FormData) {
  const u = await requireAction();
  const d = id(f);
  return runAction(`${F}/doc/${d}`, async () => {
    await db(u, (c) => confirmDoc(c, who(u), d));
    const ix = await autoIndices(u);
    const r = await db(u, (c) => runComparison(c, u.orgId, { today: ictDate(), trigger: "data_change" }));
    return `Đã xác nhận chứng từ và tính ngay tuần ${r.week}: ${r.written} kết quả mới, ${r.unchanged} không đổi${r.errors.length ? `, ${r.errors.length} lỗi` : ""}${ix}`;
  }, u);
}

export async function voidCompetitorDoc(f: FormData) {
  const u = await requireAction();
  const d = id(f);
  return runAction(`${F}/doc/${d}`, async () => { await db(u, (c) => voidDoc(c, who(u), d, str(f, "note", 300))); return "Đã hủy chứng từ (giữ lịch sử)"; }, u);
}

// ---------------------------------------------------------------- chỉ số, quy tắc, chạy lại
export async function addMarketIndex(f: FormData) {
  const u = await requireAction();
  return runAction(`${F}/data`, async () => {
    await db(u, (c) => addIndex(c, who(u), {
      series: str(f, "series", 40), period_kind: ["day", "month_avg", "week_avg"].includes(str(f, "period_kind", 10)) ? str(f, "period_kind", 10) : "day",
      as_of: str(f, "as_of", 10), value: amt(f, "value") ?? 0, unit: str(f, "unit", 20), source: str(f, "source", 200), source_url: str(f, "source_url", 500), note: str(f, "note", 300),
    }));
    return "Đã lưu chỉ số. Bấm \"Tính lại\" để cập nhật kết quả.";
  }, u);
}

export async function voidMarketIndex(f: FormData) {
  const u = await requireAction();
  return runAction(`${F}/data`, async () => { await db(u, (c) => voidIndex(c, who(u), id(f))); return "Đã hủy số liệu (giữ lịch sử)"; }, u);
}

export async function addCompetitorRule(f: FormData) {
  const u = await requireAction();
  return runAction(`${F}/data`, async () => {
    const factors = str(f, "factors", 300).split(/\n|;/).map((x) => x.trim()).filter(Boolean).map((x) => {
      const m = /^(.*?)[:=]\s*([\d.,]+)$/.exec(x);
      if (!m) throw new AppError("BAD", `Hệ số "${x}" sai dạng (Tên: 1,05)`, 422);
      return { label: m[1].trim(), k: Number(m[2].replace(",", ".")) };
    });
    const pt = (k: string) => { const v = decN(f, k); if (v === null) throw new AppError("BAD", "Nhập đủ tỷ lệ chuyển giá", 422); return v; };
    await db(u, (c) => addRule(c, who(u), {
      competitor: str(f, "competitor", 20), effective_from: str(f, "effective_from", 10), price_kind: str(f, "price_kind", 10), factors,
      pass_through: { copper: pt("pt_copper"), plastic: pt("pt_plastic"), fuel: pt("pt_fuel") }, confirmed: str(f, "confirmed", 5) === "on",
      copper_series: str(f, "copper_series", 40) || null, copper_mode: str(f, "copper_mode", 20) || null, note: str(f, "note", 500),
    }));
    return "Đã thêm quy tắc mới (quy tắc cũ giữ cho các kỳ trước)";
  }, u);
}

export async function rerunComparison(f: FormData) {
  const u = await requireAction();
  const w = str(f, "week", 10);
  return runAction(`${F}${w ? `?week=${w}` : ""}`, async () => {
    await db(u, (c) => assertIntel(c, who(u)));
    const ix = await autoIndices(u);
    const r = await db(u, (c) => runComparison(c, u.orgId, { week: w ? weekStartOf(w) : undefined, today: ictDate(), trigger: "manual" }));
    return `Đã tính lại tuần ${r.week}: ${r.written} kết quả mới, ${r.unchanged} không đổi, ${r.retired} hạ khỏi hiện tại${r.errors.length ? `, ${r.errors.length} lỗi (kết quả hợp lệ cũ giữ nguyên)` : ""}${ix}`;
  }, u);
}

/** Bổ sung tỷ giá VCB + đồng LME còn thiếu trước khi tính. Lỗi nguồn ngoài không chặn việc tính (kết quả ghi thiếu số liệu). */
async function autoIndices(u: Awaited<ReturnType<typeof requireAction>>): Promise<string> {
  try {
    const r = await db(u, (c) => refreshIndices(c, u.orgId, ictDate()));
    return `${r.added ? `; tự cập nhật ${r.added} chỉ số` : ""}${r.errors.length ? `; nguồn chỉ số lỗi: ${r.errors.join("; ")}` : ""}`;
  } catch (e) { return `; không cập nhật được chỉ số (${e instanceof Error ? e.message : String(e)})`.slice(0, 200); }
}

// ---------------------------------------------------------------- bảng giá theo mô hình Excel CEO duyệt (0062)
const M = "/pricing/model";
export async function modelRerun() {
  const u = await requireAction();
  return runAction(M, async () => {
    await db(u, (c) => assertIntel(c, who(u)));
    const ix = await autoIndices(u);
    const r = await db(u, (c) => runModel(c, u.orgId, "manual", ictDate()));
    return `Đã tính lại bảng giá ngày ${r.calc_date}${r.errors.length ? ` (${r.errors.length} lưu ý)` : ""}${ix}`;
  }, u);
}

/** Trình duyệt giá bán lẻ từ Bảng so sánh (đồng bộ mục Giá Kavix). */
export async function modelSubmitPrices() {
  const u = await requireAction("pricing.edit");
  return runAction(M, async () => {
    const n = await db(u, async (c) => { await assertIntel(c, who(u)); return submitFromModel(c, who(u), ictDate()); });
    return n ? `Đã trình duyệt ${n} giá bán lẻ theo Bảng so sánh` : "Giá Kavix đã khớp Bảng so sánh, không có gì để trình";
  }, u);
}

/** Giám đốc (CEO hoặc ID có quyền BoD) duyệt/từ chối ngay trên Bảng so sánh. */
export async function modelDecidePrices(f: FormData) {
  const to = str(f, "to", 10) as "approved" | "rejected";
  if (to !== "approved" && to !== "rejected") throw new AppError("BAD", "Thao tác không hợp lệ", 400);
  const ids = f.getAll("pid").map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x));
  const u = await requireAction("pricing.read");
  return runAction(M, async () => {
    if (!ids.length) throw new AppError("EMPTY", "Chưa chọn giá nào", 422);
    const n = await db(u, async (c) => { await assertIntel(c, who(u)); return decideFromModel(c, who(u), ids, to, str(f, "note", 300)); });
    return to === "approved" ? `Đã duyệt ban hành ${n} giá Kavix (đồng bộ mục Giá Kavix)` : `Đã từ chối ${n} giá`;
  }, u);
}

/** Giám đốc duyệt/từ chối giá chờ duyệt ngay tại mục Giá Kavix (dùng cho dây đơn HOMESAFE và mọi mã không thuộc Bảng so sánh F120). */
export async function kavixDecidePrices(f: FormData) {
  const to = str(f, "to", 10) as "approved" | "rejected";
  if (to !== "approved" && to !== "rejected") throw new AppError("BAD", "Thao tác không hợp lệ", 400);
  const ids = f.getAll("pid").map(String).filter((x) => /^[0-9a-f-]{36}$/.test(x));
  const u = await requireAction("pricing.read");
  return runAction("/pricing/kavix", async () => {
    if (!ids.length) throw new AppError("EMPTY", "Chưa chọn giá nào", 422);
    const n = await db(u, (c) => decideFromModel(c, who(u), ids, to, str(f, "note", 300)));
    return to === "approved" ? `Đã duyệt ban hành ${n} giá Kavix` : `Đã từ chối ${n} giá`;
  }, u);
}
