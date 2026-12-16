/* Hạn mức nền theo ngày cho nguồn API — tính bằng số nguyên (đơn vị nhỏ nhất ×100) để không lệch tiền.
   allowance = max(0, (số dư khả dụng − giữ chỗ chưa phản ánh − bảo vệ P0/P1 − dự phòng) / số ngày còn lại kể cả hôm nay)
   rồi lấy min với mọi trần còn lại (ngày, tháng, nhóm, agent). Lưu một lần đầu ngày; đổi số dư → chỉ tính lại PHẦN CÒN LẠI,
   không cấp lại tiền đã dùng. Restart không nhân đôi (dòng ngày đã có thì giữ). */

const toMinor = (x: number) => Math.round(x * 100);
const fromMinor = (x: number) => x / 100;

export interface AllowanceInput {
  available: number;            // số dư khả dụng đã trừ chi phí đã ghi nhận
  unreflectedReserved: number;  // giữ chỗ chưa phản ánh vào số dư
  protectP01: number;           // phần bảo vệ P0/P1 (tới hết chu kỳ)
  reserve: number;              // dự phòng
  daysLeft: number;             // số ngày còn lại kể cả hôm nay (≥1)
  capsRemaining: number[];      // phần còn lại của các trần ngày/tháng/nhóm/agent
}

export function dailyAllowance(i: AllowanceInput): { amount: number; formula: string } {
  const days = Math.max(1, Math.floor(i.daysLeft));
  const pool = toMinor(i.available) - toMinor(i.unreflectedReserved) - toMinor(i.protectP01) - toMinor(i.reserve);
  const perDay = Math.max(0, Math.floor(pool / days));
  const caps = i.capsRemaining.filter((x) => Number.isFinite(x)).map((x) => Math.max(0, toMinor(x)));
  const amount = Math.min(perDay, ...caps);
  return {
    amount: fromMinor(amount),
    formula: `(${i.available} − ${i.unreflectedReserved} − ${i.protectP01} − ${i.reserve}) / ${days} = ${fromMinor(perDay)}` + (caps.length ? `; min với trần còn lại [${caps.map(fromMinor).join(", ")}] = ${fromMinor(amount)}` : ""),
  };
}

/** Số dư đổi giữa ngày: hạn mức mới = đã dùng hôm nay + phần còn lại tính lại (không cấp lại tiền đã dùng, không vượt trần). */
export function recomputeLimit(usedToday: number, i: AllowanceInput): number {
  const rest = dailyAllowance(i).amount;
  return fromMinor(toMinor(usedToday) + toMinor(rest));
}

/** Số ngày còn lại của chu kỳ, kể cả hôm nay (theo ngày VN). */
export function daysLeftInclusive(todayIct: string, cycleEndIct: string): number {
  const a = Date.parse(todayIct + "T00:00:00Z"), b = Date.parse(cycleEndIct + "T00:00:00Z");
  return Math.max(1, Math.round((b - a) / 86_400_000) + 1);
}
export function monthEndIct(todayIct: string): string {
  const [y, m] = todayIct.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/** Phân bổ A13/A14 từ quỹ nhóm thiết kế: theo số việc thực sự cần × chi phí p90 một việc; thiếu mẫu dùng giá trần cấu hình (gắn ước tính).
 *  Không chia đều cứng, không tự tăng trần: kết quả ≤ trần đã duyệt của agent. */
export interface AgentNeed { agentId: string; jobsNeeded: number; p90Cost: number | null; samples: number; fallbackCost: number | null; approvedCap: number | null }
export function proposeAgentAllowance(n: AgentNeed, minSamples = 5): { amount: number | null; estimated: boolean; why: string } {
  const unit = n.samples >= minSamples && n.p90Cost !== null ? n.p90Cost : n.fallbackCost;
  if (unit === null) return { amount: null, estimated: true, why: "Chưa đủ mẫu chi phí và chưa có giá trần cấu hình — chưa đề xuất được" };
  const need = fromMinor(toMinor(unit) * Math.max(0, n.jobsNeeded));
  const amount = n.approvedCap !== null ? Math.min(need, n.approvedCap) : need;
  const estimated = !(n.samples >= minSamples && n.p90Cost !== null);
  return { amount, estimated, why: `${n.jobsNeeded} việc × ${unit} đ (${estimated ? `giá trần cấu hình, ước tính — ${n.samples} mẫu` : `p90 của ${n.samples} mẫu`})${n.approvedCap !== null && need > n.approvedCap ? ` → giữ trần đã duyệt ${n.approvedCap} đ (không tự tăng)` : ""}` };
}

/** Ngưỡng cảnh báo quỹ đã vượt (50/75/90/100). */
export function crossedLevels(used: number, limit: number, levels: number[]): number[] {
  if (limit <= 0) return levels.slice();
  const pct = (used / limit) * 100;
  return levels.filter((l) => pct >= l);
}
