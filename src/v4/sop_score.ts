/* KMC V4 — máy chấm SOP bằng code (tiêu chí 1–7 và phần đo được của tiêu chí 10, docs/v4/SOP_NGHIEM_THU.md). 0 đ AI.
   Mỗi tiêu chí 0 / 5 / 10. Ghi rõ lý do trừ điểm để sửa đúng chỗ. KPI chạy thật trên DB (kmc_worker + RLS). */
import type { PoolClient } from "pg";
import { SOP_MAY } from "./sop_may";
import { TRIGGERS, CONTROLS, KMC_FUNCTIONS } from "./sop_registry";
import { SOP_NGHIEM_THU } from "./sop_nghiem_thu";

export interface CodeScore {
  sop_id: string;
  diem: Record<string, number>;           // "1".."7", "10a"
  tru_diem: string[];
  kpi: { ten: string; gia_tri: string | null; loi?: string }[];
  thuc_thi: { nhiem_vu: number; co_bang_chung: number; trang_thai: Record<string, number> };
  /** Điều kiện nghiệm thu đo trên dữ liệu thật (tiêu chí 8, A12 chấm chất lượng). */
  nghiem_thu?: { tieu_chi: string; ky: string; dat_khi: string; gia_tri: string | null; dat: boolean | null; loi?: string }[];
}

const s3 = (ok: number, total: number) => (total > 0 && ok === total ? 10 : ok > 0 ? 5 : 0);

export async function scoreSopCode(c: PoolClient, sopId: string, toolNames: string[]): Promise<CodeScore> {
  const m = SOP_MAY[sopId];
  const tru: string[] = [];
  const diem: Record<string, number> = {};
  if (!m) return { sop_id: sopId, diem: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0, "10a": 0 }, tru_diem: ["Chưa có phần máy đọc được (SOP_MAY)"], kpi: [], thuc_thi: { nhiem_vu: 0, co_bang_chung: 0, trang_thai: {} } };

  // 1. Kích hoạt: mọi id có thật, ít nhất một kích hoạt tự động (không phụ thuộc CEO).
  const trOk = m.kich_hoat.filter((k) => TRIGGERS[k]);
  m.kich_hoat.filter((k) => !TRIGGERS[k]).forEach((k) => tru.push(`1: kích hoạt '${k}' không có trong danh mục`));
  const auto = trOk.some((k) => k !== "ceo:giao");
  diem[1] = auto ? s3(trOk.length, m.kich_hoat.length) : 0;
  if (!auto) tru.push("1: không có kích hoạt tự động");

  // 2. RACI đủ; AI chỉ A01/A12 (không thêm agent).
  const raciText = [m.raci.lam, m.raci.kiem, m.raci.duyet].join(" ");
  const extraAgents = (raciText.match(/\bA\d{2}\b/g) ?? []).filter((a) => !["A01", "A12"].includes(a));
  diem[2] = m.raci.lam && m.raci.kiem && m.raci.duyet && !extraAgents.length ? 10 : m.raci.lam ? 5 : 0;
  if (extraAgents.length) tru.push(`2: nhắc agent ngoài kiến trúc: ${extraAgents.join(", ")}`);

  // 3. Quyền: ≥ 2 mục, mọi mục trỏ tới cơ chế chặn có thật, có cả việc được tự làm và việc cấm/xin duyệt.
  const qOk = m.quyen.filter((q) => CONTROLS[q.kiem_soat]);
  m.quyen.filter((q) => !CONTROLS[q.kiem_soat]).forEach((q) => tru.push(`3: quyền '${q.viec}' trỏ tới cơ chế không có: ${q.kiem_soat}`));
  const hasLimit = m.quyen.some((q) => q.muc !== "tu_lam");
  diem[3] = m.quyen.length >= 2 && hasLimit ? s3(qOk.length, m.quyen.length) : 0;
  if (!hasLimit) tru.push("3: không có giới hạn (cấm/xin duyệt)");

  // 4. Công cụ có thật.
  const known = new Set([...toolNames, ...KMC_FUNCTIONS]);
  const missingTools = m.cong_cu.filter((t) => !known.has(t));
  missingTools.forEach((t) => tru.push(`4: công cụ '${t}' không có`));
  diem[4] = s3(m.cong_cu.length - missingTools.length, m.cong_cu.length);
  // Cấm gửi khách: danh mục công cụ không được có công cụ gửi tin/gọi khách.
  if (m.quyen.some((q) => q.kiem_soat === "lead:khong_gui_khach") && toolNames.some((t) => /gui_tin|nhan_tin|goi_dien|gui_email_khach/.test(t))) {
    diem[4] = 0; tru.push("4: có công cụ gửi tin cho khách trong khi SOP cấm");
  }

  // 5. KPI: chạy SQL thật (chỉ SELECT).
  const kpi: CodeScore["kpi"] = [];
  let kOk = 0;
  for (const k of m.kpi) {
    if (!/^\s*select\b/i.test(k.sql) || k.sql.includes(";")) { kpi.push({ ten: k.ten, gia_tri: null, loi: "SQL không phải SELECT đơn" }); tru.push(`5: KPI '${k.ten}' không phải SELECT`); continue; }
    try {
      await c.query("savepoint kpi");
      const r = (await c.query(k.sql)).rows[0];
      await c.query("release savepoint kpi");
      if (!r || !("gia_tri" in r)) throw new Error("thiếu cột gia_tri");
      kpi.push({ ten: k.ten, gia_tri: r.gia_tri === null ? null : String(r.gia_tri) });
      kOk++;
    } catch (e) {
      await c.query("rollback to savepoint kpi").catch(() => undefined);
      kpi.push({ ten: k.ten, gia_tri: null, loi: (e as Error).message.slice(0, 200) });
      tru.push(`5: KPI '${k.ten}' lỗi: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  diem[5] = m.kpi.length ? s3(kOk, m.kpi.length) : 0;

  // 6. SLA: hạn đo được + nơi phát hiện có thật.
  const slaOk = m.sla.filter((x) => x.han_phut > 0 && (TRIGGERS[x.phat_hien] || CONTROLS[x.phat_hien]));
  m.sla.filter((x) => !slaOk.includes(x)).forEach((x) => tru.push(`6: SLA '${x.viec}' thiếu hạn hoặc nơi phát hiện`));
  diem[6] = m.sla.length ? s3(slaOk.length, m.sla.length) : 0;

  // 7. Đầu ra: nơi lưu là bảng/view kmc có thật.
  const rels = new Set((await c.query("select table_name from information_schema.tables where table_schema = 'kmc'")).rows.map((r) => r.table_name as string));
  const outOk = m.dau_ra.filter((d) => rels.has(d.noi_luu) || d.noi_luu.startsWith("paperclip:"));
  m.dau_ra.filter((d) => !outOk.includes(d)).forEach((d) => tru.push(`7: đầu ra '${d.ten}' lưu ở '${d.noi_luu}' không tồn tại`));
  diem[7] = m.dau_ra.length ? s3(outOk.length, m.dau_ra.length) : 0;

  // 10a. Thực thi thật: nhiệm vụ của SOP có nhật ký + bằng chứng (đánh giá chất lượng do A12 ở tiêu chí 10).
  const w = (await c.query(
    `select state, count(*) n, count(*) filter (where jsonb_array_length(evidence) > 0 or plan is not null) bc
       from kmc.work_items where sop_id = $1 and not (title ilike '%[test]%') group by state`, [sopId])).rows;
  const trang_thai = Object.fromEntries(w.map((r) => [r.state, Number(r.n)]));
  const nhiem_vu = w.reduce((s, r) => s + Number(r.n), 0), co_bang_chung = w.reduce((s, r) => s + Number(r.bc), 0);
  const ketThucDungLuat = w.filter((r) => ["COMPLETED", "APPROVED", "PENDING_APPROVAL", "BLOCKED", "EXECUTING", "VERIFYING"].includes(r.state)).reduce((s, r) => s + Number(r.n), 0);
  diem["10a"] = ketThucDungLuat > 0 && co_bang_chung > 0 ? 10 : nhiem_vu > 0 ? 5 : 0;
  if (!nhiem_vu) tru.push("10: chưa có lượt chạy thật");

  // Điều kiện nghiệm thu kiểm bằng dữ liệu (tiêu chí 8–9 do A12 chấm; ở đây chỉ đo và ghi điểm trừ để sửa đúng chỗ).
  const nt = SOP_NGHIEM_THU[sopId];
  const nghiem_thu: NonNullable<CodeScore["nghiem_thu"]> = [];
  if (!nt?.nghiem_thu.length) tru.push("8: chưa có điều kiện nghiệm thu đo bằng dữ liệu");
  if (!nt?.rollback.length) tru.push("9: chưa có quy trình rollback");
  for (const n of nt?.nghiem_thu ?? []) {
    const base = { tieu_chi: n.tieu_chi, ky: n.ky, dat_khi: n.dat_khi };
    if (!/^\s*select\b/i.test(n.sql) || n.sql.includes(";")) { nghiem_thu.push({ ...base, gia_tri: null, dat: null, loi: "SQL không phải SELECT đơn" }); continue; }
    try {
      await c.query("savepoint nt");
      const r = (await c.query(n.sql)).rows[0];
      await c.query("release savepoint nt");
      nghiem_thu.push({ ...base, gia_tri: r?.gia_tri == null ? null : String(r.gia_tri), dat: r?.dat == null ? null : Boolean(r.dat) });
      if (r && r.dat === false) tru.push(`8: chưa đạt '${n.tieu_chi}' (${n.ky}): ${r.gia_tri ?? "N/A"}`);
    } catch (e) {
      await c.query("rollback to savepoint nt").catch(() => undefined);
      nghiem_thu.push({ ...base, gia_tri: null, dat: null, loi: (e as Error).message.slice(0, 200) });
      tru.push(`8: lỗi đo '${n.tieu_chi}': ${(e as Error).message.slice(0, 120)}`);
    }
  }

  return { sop_id: sopId, diem, tru_diem: tru, kpi, thuc_thi: { nhiem_vu, co_bang_chung, trang_thai }, nghiem_thu };
}
