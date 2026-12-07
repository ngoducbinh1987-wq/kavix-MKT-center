/** A11 — Kỹ thuật KAVIX (CEO 06/12/2026).
 *  Nguồn sự thật về sản phẩm: dữ liệu MES BMT (spec đã phát hành + kết quả tính toán), chép vào kmc.mes_products.
 *  - Trả lời câu hỏi kỹ thuật bằng số trong MES (ghi mã, phiên bản spec, ngày phát hành).
 *  - Tự lập claim CẤU TẠO từ spec MES đã phát hành (claim_type 'spec'); không bao giờ suy ra chống cháy/chứng nhận.
 *  - Phần MES không có → lập phương án đề xuất trình CEO (approval 'tech_proposal').
 *  - W12: ghi chú vật liệu (silicone, LSZH, PVC, AL/PET, đồng, drain) gắn số liệu MES, tách khỏi kiến thức chung. */
import type { PoolClient } from "pg";
import { z } from "zod";
import { sha256 } from "@/lib/util";
import { requestApproval } from "@/core/approvals";
import { requeueBlockedByClaim } from "@/core/workflows";
import { out, saveArtifact, type Handler } from "./ctx";

export interface MesProduct {
  code: string; group_code: string | null; group_name: string | null; sales_name: string | null; description: string | null; brand: string | null;
  spec_version: number | null; spec_status: string | null; released_at: string | Date | null; spec: Record<string, unknown>; results: Record<string, unknown>; synced_at: string | Date;
}

const MAT: Record<string, string> = {
  SIL: "cao su silicone", LSZH: "LSZH (ít khói, không halogen)", "FR-PVC": "PVC chậm cháy (FR-PVC)", PVC: "PVC", HDPE: "HDPE",
  BC: "đồng trần (BC)", TC: "đồng mạ thiếc (TC)", TCCA: "nhôm mạ đồng mạ thiếc (TCCA)",
};
const mat = (x: unknown) => (typeof x === "string" && x ? MAT[x] ?? x : null);
const vn = (x: unknown, digits = 2) => {
  const n = Number(x);
  if (x === null || x === undefined || x === "" || !Number.isFinite(n)) return null;
  return n.toLocaleString("vi-VN", { maximumFractionDigits: digits });
};
const day = (d: string | Date | null) => (d ? new Date(d).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" }) : "chưa phát hành");

/** Facts straight from MES (verbatim numbers, Vietnamese formatting only). Calculated values are labelled as such. */
export function mesFacts(p: MesProduct): string[] {
  const s = p.spec, r = p.results;
  const f: string[] = [];
  const src = `MES spec v${p.spec_version ?? "?"} (${p.spec_status ?? "?"}, ${day(p.released_at)})`;
  f.push(`${p.code} — ${p.sales_name ?? p.description ?? ""} [${src}]`);
  if (s.cores) f.push(`Số lõi: ${s.cores}${Number(s.pairs) ? ` (${s.pairs} cặp)` : ""}`);
  if (conductorOnHold(p)) f.push(`Ruột dẫn: ${mat(s.conductor_mat) ?? s.conductor_mat} (kết cấu sợi đang chờ chốt lại — xem LƯU Ý)`);
  else if (s.wire_count && s.wire_dia_mm) f.push(`Ruột dẫn: ${mat(s.conductor_mat) ?? s.conductor_mat}, ${s.wire_count} sợi × Ø${vn(s.wire_dia_mm)} mm (đường kính sợi)`);
  if (r.a_total_mm2) f.push(`Tiết diện tính theo số sợi: ${vn(r.a_total_mm2, 3)} mm² (giá trị tính toán)`);
  if (s.insulation) f.push(`Cách điện: ${mat(s.insulation)}, dày danh định ${vn(s.ins_thickness_mm)} mm`);
  if (s.shield) f.push(`Chống nhiễu: băng AL/PET${s.alpet_width_mm ? ` rộng ${vn(s.alpet_width_mm)} mm` : ""}${Number(s.drain_wires) ? ` + dây thoát nhiễu ${mat(s.drain_mat) ?? s.drain_mat} ${s.drain_wires} sợi × Ø${vn(s.drain_dia_mm)} mm` : ""}`);
  else f.push("Chống nhiễu: không");
  if (s.sheath) f.push(`Vỏ: ${mat(s.sheath)}, dày danh định ${vn(s.sheath_thickness_mm)} mm, màu ${s.sheath_color ?? "chưa ghi"}`);
  if (s.insulation_colors) f.push(`Màu lõi: ${s.insulation_colors}`);
  if (r.od_actual_mm) f.push(`Đường kính ngoài đo thực tế: ${vn(r.od_actual_mm)} mm`);
  else if (r.od_mm) f.push(`Đường kính ngoài: ${vn(r.od_mm)} mm (tính toán, chưa đo thực tế)`);
  if (r.rdc_limit) f.push(`Giới hạn điện trở DC thiết kế: ${vn(r.rdc_limit)} Ω/km ở 20 °C; tính toán ${vn(r.rdc_calc)} Ω/km (chưa phải kết quả đo)`);
  if (r.total_kgkm) f.push(`Khối lượng tính toán: ${vn(r.total_kgkm, 1)} kg/km`);
  if (s.m_per_pack) f.push(`Đóng gói: ${vn(s.m_per_pack, 0)} m/${s.pack_type ?? "cuộn"}`);
  if (r.tech_check) f.push(`Ghi chú kỹ thuật MES: ${r.tech_check}`);
  const hold = conductorOnHold(p);
  if (hold) f.push(`LƯU Ý: ${hold}`);
  if (s.source_basis) f.push(`Cơ sở spec: ${s.source_basis}`);
  return f;
}

/** Cỡ ruột có kết cấu sợi đang chờ Kỹ thuật BMT chốt lại (CEO duyệt 07/12/2026): sợi 0,24/0,236 mm lớn hơn Ø tối đa 0,21 mm
 *  của ruột mềm cấp 5 IEC 60228 → A11 không tự lập claim về số sợi/Ø sợi và nêu rõ khi trả lời. */
export const CONDUCTOR_ON_HOLD: Record<string, string> = {
  "M0.75": "Kết cấu ruột cỡ 0,75 mm² đang chờ Kỹ thuật BMT chốt lại (sợi 0,24 mm lớn hơn Ø tối đa 0,21 mm của ruột mềm cấp 5 IEC 60228) — không công bố số sợi, Ø sợi.",
  M1: "Kết cấu ruột cỡ 1 mm² đang chờ Kỹ thuật BMT chốt lại (sợi 0,236 mm lớn hơn Ø tối đa 0,21 mm của ruột mềm cấp 5 IEC 60228) — không công bố số sợi, Ø sợi.",
};
export const conductorOnHold = (p: MesProduct) => CONDUCTOR_ON_HOLD[String(p.spec.core_code ?? "")] ?? null;

/** Construction claim A11 may approve itself: materials, cores, nominal thicknesses, conductor make-up — nothing measured or tested. */
export function constructionClaim(p: MesProduct): string | null {
  const s = p.spec;
  if (p.spec_status !== "RELEASED" || !s.cores || !s.insulation || !s.sheath) return null;
  const hold = conductorOnHold(p);
  const parts = [
    `${s.cores} lõi, ruột ${mat(s.conductor_mat) ?? s.conductor_mat}${!hold && s.wire_count && s.wire_dia_mm ? ` ${s.wire_count} sợi × Ø${vn(s.wire_dia_mm)} mm` : ""}`,
    `cách điện ${mat(s.insulation)} dày danh định ${vn(s.ins_thickness_mm)} mm`,
    s.shield ? `chống nhiễu băng AL/PET${Number(s.drain_wires) ? " + dây thoát nhiễu" : ""}` : null,
    `vỏ ${mat(s.sheath)} dày danh định ${vn(s.sheath_thickness_mm)} mm`,
  ].filter(Boolean);
  return `${p.code}: ${parts.join("; ")} (thông số thiết kế theo spec v${p.spec_version}).`;
}

const TEST_TOPICS = /(chong chay|duy tri mach|iec ?60331|en ?50200|bs ?6387|ph ?\d0|chung nhan|hop quy|hop chuan|thu nghiem|kiem dinh|quatest|iec ?60754|iec ?61034|iec ?60332|khoi|halogen|tuoi tho|bao hanh)/;
const strip = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g, "d").toLowerCase();

export async function findProducts(c: PoolClient, question: string, code?: string | null): Promise<MesProduct[]> {
  if (code) return (await c.query("select * from kmc.mes_products where code = $1", [code])).rows;
  const codes = [...new Set(question.toUpperCase().match(/[A-Z0-9]{2,6}-KV[A-Z0-9]+/g) ?? [])];
  if (codes.length) return (await c.query("select * from kmc.mes_products where code = any($1) order by code", [codes])).rows;
  const s = strip(question);
  const line = /f120|tin hieu/.test(s) ? "F120-" : /homesafe|dan dung|day dien/.test(s) ? "HOME-" : /ctrl|dieu khien|awg/.test(s) ? "CTRL-" : null;
  const size = s.match(/(\d+(?:[.,]\d+)?)\s*(?:mm2|mm²|mm)/)?.[1]?.replace(/[.,]/, "");
  const sql = `select * from kmc.mes_products where brand = 'KAVIX' ${line ? "and code like $1 || '%'" : "and $1::text is null"} ${size ? "and code like '%KV' || $2 || '%'" : "and $2::text is null"} order by code limit 6`;
  return (await c.query(sql, [line, size ?? null])).rows;
}

const Answer = z.object({
  answer: z.string().min(20),
  mes_codes_used: z.array(z.string()).default([]),
  not_in_mes: z.array(z.string()).default([]),
  // V2.2: lỗi SCHEMA_INVALID:proposal (07/12, 1.077 đ phí model mạnh bỏ đi) — model trả proposal dạng chữ hoặc steps dạng chuỗi → chấp nhận và chuẩn hóa.
  proposal: z.union([
    z.object({ title: z.string().default("Đề xuất bổ sung dữ liệu"), steps: z.union([z.array(z.string()), z.string().transform((x) => x.split(/\n|;/).map((y) => y.trim()).filter(Boolean))]),
      why: z.string().default(""), cost_note: z.string().optional() }),
    z.string().transform((x) => (x.trim() ? { title: "Đề xuất bổ sung dữ liệu", steps: [x.trim()], why: "", cost_note: undefined as string | undefined } : null)),
  ]).nullable().default(null),
});

/** Mọi con số (thập phân, hoặc nguyên từ 2 chữ số) trong câu trả lời phải có trong dữ liệu MES (đúng kỹ thuật trước văn phong). */
export function numbersNotInFacts(answer: string, facts: string): string[] {
  // "1.5" (tên sản phẩm) và "1,5" (kiểu Việt) là cùng một số; "1.357" có thể là 1357 hoặc 1,357 → xét cả hai cách đọc.
  const reads = (x: string) => [x.replace(",", "."), x.replace(/\./g, "").replace(",", ".")].map(Number);
  const factNums = new Set((facts.match(/\d+(?:[.,]\d+)*/g) ?? []).flatMap(reads));
  // Số thập phân + số nguyên từ 2 chữ số (120 phút, 950 °C, 60331…): kiểm tra bài KMC 2.0 phát hiện A11 bỏ lọt số nguyên lạ.
  return [...new Set((answer.match(/\d+(?:[.,]\d+)+|\b\d{2,}\b/g) ?? []).filter((n) => !reads(n).some((v) => factNums.has(v))))];
}

async function ensureSpecClaims(c: PoolClient, orgId: string, products: MesProduct[]): Promise<string[]> {
  const codes: string[] = [];
  for (const p of products) {
    const st = constructionClaim(p);
    if (!st) continue;
    const prod = (await c.query(
      `insert into kmc.products (org_id, sku, product_line, name, specs, status, source_ref) values ($1,$2,$3,$4,$5,'approved',$6)
       on conflict (org_id, sku) do update set specs = excluded.specs, name = excluded.name, source_ref = excluded.source_ref returning id`,
      [orgId, p.code, p.group_name ?? p.group_code ?? "KAVIX", p.sales_name ?? p.code, JSON.stringify({ ...p.spec, results: p.results }), `MES spec v${p.spec_version}`])).rows[0].id;
    const code = `CLM-${p.code}-CAU-TAO-V${p.spec_version}`;
    const ins = await c.query(
      `insert into kmc.claims (org_id, code, product_id, claim_type, statement, evidence_ref, status, submitted_by, reviewed_by_agent, reviewed_at, review_note)
       values ($1,$2,$3,'spec',$4,$5,'approved','agent:A11','A11',now(),'A11 tự duyệt: chép nguyên văn spec MES đã phát hành (chỉ cấu tạo, không phải kết quả thử nghiệm)')
       on conflict (org_id, code, version) do nothing returning id`,
      [orgId, code, prod, st, `MES BMT: ${p.code} spec v${p.spec_version}, phát hành ${day(p.released_at)}`]);
    // A04 drafts that were blocked for lack of an approved claim continue by themselves.
    for (const row of ins.rows) await requeueBlockedByClaim(c, row.id);
    codes.push(code);
  }
  return codes;
}

/** W11 — trả lời kỹ thuật. Input: { question, product_code?, from_task? } */
export const a11Answer: Handler = async (h) => {
  const question = String(h.task.input_json.question ?? h.task.input_json.request ?? "").slice(0, 1500).trim();
  if (!question) return out({ status: "blocked", summary: "Câu hỏi trống", missing_inputs: ["Nội dung câu hỏi kỹ thuật"] });
  const productCode = (h.task.input_json.product_code as string | undefined) ?? null;
  const { products, materials, synced } = await h.db(async (c) => ({
    products: await findProducts(c, question, productCode),
    materials: (await c.query("select code, name, group_code, purchase_spec, density, uom, data_note from kmc.mes_materials order by code limit 60")).rows,
    synced: (await c.query("select max(synced_at) t from kmc.mes_products")).rows[0].t as Date | null,
  }));
  if (!synced) return out({ status: "blocked", summary: "Chưa có dữ liệu MES trong hệ thống", missing_inputs: ["Đồng bộ dữ liệu sản phẩm từ MES BMT"] });
  const facts = products.flatMap(mesFacts).join("\n");
  const asksTest = TEST_TOPICS.test(strip(question));
  const claimCodes = await h.db((c) => ensureSpecClaims(c, h.orgId, products));

  // Bảng vật liệu cũng là dữ liệu MES: số trong đó (tỉ trọng, mã vật liệu) hợp lệ. Trước V2.2 kiểm tra chỉ so với dữ kiện sản phẩm
  // → model rẻ bị đánh trượt khi dẫn số vật liệu → nâng lên model mạnh 3/4 lần (≈ 850 đ/lần, 07/12).
  const matText = materials.map((m) => `${m.code} ${m.name}${m.purchase_spec ? ` — ${m.purchase_spec}` : ""}${m.density ? ` (${m.density})` : ""}`).join("\n");
  const gen = await h.llm({
    instructions: `Trả lời câu hỏi kỹ thuật cho đội marketing/sales KAVIX. Chỉ dùng số trong "Dữ liệu MES" (kể cả số nguyên như nhiệt độ, thời gian, mã tiêu chuẩn — không có trong MES thì không viết số đó); ghi mã sản phẩm và phiên bản spec. Giá trị tính toán phải nói là tính toán. Phần nào MES không có (đặc biệt kết quả thử nghiệm chống cháy, chứng nhận) liệt kê ở not_in_mes và lập proposal: cần làm gì để có dữ liệu (thử nghiệm nào, ở đâu), vì sao. Không có thì proposal = null.`,
    staticContext: `Vật liệu trong MES:\n${materials.map((m) => `${m.code} ${m.name}${m.purchase_spec ? ` — ${m.purchase_spec}` : ""}`).join("\n")}`,
    data: { question, mes_facts: facts || "(không tìm thấy sản phẩm khớp câu hỏi trong MES)" },
    schema: Answer, toolName: "tech_answer",
    // Số trong câu hỏi (vd "IEC 60331") được nhắc lại; mọi số khác phải có trong MES.
    quality: (o) => numbersNotInFacts(o.answer, `${facts}\n${matText}\n${question}`).map((n) => `Số ${n} không có trong dữ liệu MES`),
    mock: () => ({ answer: `Dữ liệu MES:\n${facts}`, mes_codes_used: products.map((p) => p.code), not_in_mes: asksTest ? ["Kết quả thử nghiệm/chứng nhận"] : [], proposal: null }),
  });
  const ruled = {
    answer: facts ? `Theo dữ liệu MES BMT:\n${facts}` : "Không tìm thấy sản phẩm khớp câu hỏi trong MES.",
    mes_codes_used: products.map((p) => p.code),
    not_in_mes: [...(asksTest ? ["Kết quả thử nghiệm/chứng nhận liên quan câu hỏi — MES chỉ có spec thiết kế"] : []), ...(products.length ? [] : ["Sản phẩm trong câu hỏi"])],
    proposal: asksTest ? { title: "Bổ sung bằng chứng thử nghiệm", steps: ["Xác định tiêu chuẩn cần chứng minh cho từng mã", "Gửi mẫu thử nghiệm tại đơn vị độc lập (ví dụ QUATEST 1)", "Nhập biên bản vào Kho kiến thức để Kỹ thuật duyệt claim"], why: "MES chỉ có spec thiết kế; marketing không được nêu kết quả chống cháy khi chưa có biên bản", cost_note: "Chưa có báo giá thử nghiệm" } : null,
  };
  const ans = gen.mode === "unavailable" ? ruled : { ...gen.output, not_in_mes: [...new Set([...gen.output.not_in_mes, ...(asksTest && !gen.output.not_in_mes.length ? ruled.not_in_mes : [])])] };
  const bad = numbersNotInFacts(ans.answer, `${facts}\n${matText}\n${question}`);
  if (bad.length) { ans.answer = ruled.answer; } // never publish a number that is not in MES

  return h.db(async (c) => {
    const body = `Câu hỏi: ${question}\n\n${ans.answer}${ans.not_in_mes.length ? `\n\nMES chưa có: ${ans.not_in_mes.join("; ")}` : ""}`;
    const src = `A11:mes:${sha256(question).slice(0, 16)}`;
    await c.query(
      `insert into kmc.knowledge_docs (org_id, doc_type, title, sku, body_text, source_ref, status, hash, uploaded_by, approved_at, effective_from)
       values ($1,'tech_note',$2,$3,$4,$5,'approved',$6,'agent:A11',now(),current_date) on conflict (org_id, source_ref, version) do nothing`,
      [h.orgId, `Kỹ thuật: ${question.slice(0, 120)}`, products[0]?.code ?? null, body, src, sha256(body)]);
    await saveArtifact(c, h, "tech_answer", question.slice(0, 120), { ...ans, facts, claim_codes: claimCodes });
    let approvalId: string | null = null;
    if (ans.not_in_mes.length && ans.proposal) {
      const ap = await requestApproval(c, {
        orgId: h.orgId, actionType: "tech_proposal", targetType: "task", targetId: h.task.id, hash: sha256(JSON.stringify(ans.proposal)),
        scope: { question, not_in_mes: ans.not_in_mes, proposal: ans.proposal, mes_codes: ans.mes_codes_used },
        summary: `A11 đề xuất (MES chưa có): ${ans.proposal.title}`.slice(0, 200), requestedByAgent: "A11", ttlHours: 24 * 14,
      });
      approvalId = ap.id;
      if (!ap.duplicate) {
        await c.query(
          `insert into kmc.notifications (org_id, user_id, kind, title, body, link, dedupe_key)
           select $1, u.id, 'ceo_decision', $2, $3, $4, $5 || ':' || u.id from kmc.users u where u.status = 'active' and u.role = 'ceo' on conflict do nothing`,
          [h.orgId, `Kỹ thuật cần CEO duyệt: ${ans.proposal.title}`.slice(0, 200),
            `Câu hỏi: ${question}\n\nMES chưa có: ${ans.not_in_mes.join("; ")}\n\nĐề xuất:\n- ${ans.proposal.steps.join("\n- ")}\n\nLý do: ${ans.proposal.why}${ans.proposal.cost_note ? `\nChi phí: ${ans.proposal.cost_note}` : ""}`.slice(0, 3000),
            `/approvals/${ap.id}`, `tech:${ap.id}`]);
      }
    }
    return out({
      status: "succeeded",
      summary: `${ans.answer.slice(0, 600)}${claimCodes.length ? `\n\nA11 đã lập ${claimCodes.length} claim cấu tạo từ MES.` : ""}${approvalId ? `\n\nPhần MES chưa có đã trình CEO: /approvals/${approvalId}` : ""}`,
      claim_ids: [], warnings: bad.length ? [`Bỏ câu trả lời AI vì có số không nằm trong MES: ${bad.join(", ")}`] : [],
    });
  });
};

const MaterialNote = z.object({ notes: z.array(z.object({ material: z.string(), explain: z.string(), why_in_kavix: z.string() })).min(1) });

/** W12 — ghi chú vật liệu (chạy hằng tuần). */
export const a11Materials: Handler = async (h) => {
  const used = await h.db(async (c) => (await c.query(
    `select distinct x.m from kmc.mes_products p, lateral (values (p.spec->>'insulation'), (p.spec->>'sheath'), (p.spec->>'conductor_mat'), (p.spec->>'drain_mat')) x(m)
      where p.brand = 'KAVIX' and x.m is not null and x.m not in ('', 'Không') order by 1`)).rows.map((r) => r.m as string));
  if (!used.length) return out({ status: "blocked", summary: "Chưa có dữ liệu MES để biết vật liệu đang dùng", missing_inputs: ["Đồng bộ MES"] });
  const mesMat = await h.db(async (c) => (await c.query("select code, name, group_code, purchase_spec, density, uom, data_note from kmc.mes_materials order by code")).rows);
  const gen = await h.llm({
    instructions: `Với mỗi vật liệu đang dùng trong cáp KAVIX, giải thích cho nhà thầu (3–5 câu, dễ hiểu): vật liệu là gì, đặc tính chính, vì sao dùng ở vị trí đó. Đây là kiến thức chung, không nêu số liệu sản phẩm, không nói đạt tiêu chuẩn/chứng nhận nào.`,
    data: { materials_used: used.map((m) => ({ code: m, name: mat(m) })), mes_material_list: mesMat.map((m) => `${m.code} ${m.name}`).slice(0, 60) },
    schema: MaterialNote, toolName: "material_notes", batch: true,
    mock: () => ({ notes: used.map((m) => ({ material: m, explain: `${mat(m)}: (chưa có giải thích AI)`, why_in_kavix: "" })) }),
  });
  if (gen.mode === "unavailable") return out({ status: "blocked", summary: `Chưa gọi được AI để viết ghi chú vật liệu (${gen.reason})`, missing_inputs: [] });
  const n = await h.db(async (c) => {
    let k = 0;
    for (const note of gen.output.notes) {
      const mesRows = mesMat.filter((m) => strip(`${m.code} ${m.name} ${m.group_code ?? ""}`).includes(strip(note.material).slice(0, 4)));
      const body = `${note.explain}\n\nTrong cáp KAVIX: ${note.why_in_kavix}\n\nDữ liệu MES: ${mesRows.length ? mesRows.map((m) => `${m.code} ${m.name}${m.purchase_spec ? ` (${m.purchase_spec})` : ""}`).join("; ") : "chưa có dòng vật liệu khớp"}\n\nLưu ý: kiến thức chung do A11 biên soạn — không dùng làm thông số hay chứng nhận sản phẩm.`;
      const r = await c.query(
        `insert into kmc.knowledge_docs (org_id, doc_type, title, body_text, source_ref, status, hash, uploaded_by, approved_at, effective_from)
         values ($1,'material_note',$2,$3,$4,'approved',$5,'agent:A11',now(),current_date) on conflict (org_id, source_ref, version) do nothing`,
        [h.orgId, `Vật liệu: ${mat(note.material) ?? note.material}`, body, `A11:material:${note.material}:${new Date().toISOString().slice(0, 10)}`, sha256(body)]);
      k += r.rowCount ?? 0;
    }
    return k;
  });
  return out({ status: "succeeded", summary: `A11 đã ghi ${n} ghi chú vật liệu (${used.map((m) => mat(m)).join(", ")}).` });
};
