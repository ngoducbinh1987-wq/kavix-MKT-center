/* Dựng phòng marketing KAVIX trong Paperclip: 1 công ty, mục tiêu, 7 nhân sự (HTTP adapter → KMC), khóa API, ngân sách, lịch (routine).
   Chạy lại nhiều lần an toàn: đã có thì cập nhật, không tạo trùng.
   PAPERCLIP_URL=… [PAPERCLIP_BOARD_KEY=…] KMC_URL=… V3_PAPERCLIP_TOKEN=… node provision.mjs <file-kết-quả.json>
   File kết quả chứa khóa API của 7 nhân sự → quyền 600, không đưa vào Git. Bước sau: npm run v3:link -- <file-kết-quả.json>. */
import { writeFileSync, existsSync, readFileSync } from "node:fs";

const { PAPERCLIP_URL, PAPERCLIP_BOARD_KEY, KMC_URL, V3_PAPERCLIP_TOKEN } = process.env;
const OUT = process.argv[2];
if (!PAPERCLIP_URL || !KMC_URL || !V3_PAPERCLIP_TOKEN || V3_PAPERCLIP_TOKEN.length < 32 || !OUT) { console.error("Thiếu PAPERCLIP_URL, KMC_URL, V3_PAPERCLIP_TOKEN (≥ 32 ký tự) hoặc file kết quả"); process.exit(1); }
const USD_VND = 26500, cents = (vnd) => Math.floor((vnd / USD_VND) * 100);
const api = async (method, path, body) => {
  const r = await fetch(`${PAPERCLIP_URL.replace(/\/+$/, "")}/api${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(PAPERCLIP_BOARD_KEY ? { authorization: `Bearer ${PAPERCLIP_BOARD_KEY}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
};

const TEAM = [
  ["P1", "CMO AI", "cmo", 300000, "Chuyển mục tiêu CEO thành kế hoạch, giao việc, giữ ngân sách, chịu trách nhiệm kết quả."],
  ["P2", "Market Intelligence", "researcher", 250000, "Dự án, gói thầu, đối thủ, quy chuẩn có nguồn."],
  ["P3", "Lead & Channel Development", "general", 400000, "Tìm, xác minh, chấm điểm đại lý và nhà thầu. Không liên hệ khách."],
  ["P4", "Content & SEO", "general", 600000, "Bài kỹ thuật, SEO, chuyển đổi trên kavix.vn."],
  ["P5", "Brand & Growth", "designer", 150000, "Nháp đa kênh, thương hiệu, đo chiến dịch. Chỉ đăng bài CEO đã duyệt."],
  ["P6", "Technical Expert", "engineer", 150000, "Kỹ thuật cáp từ MES (chỉ đọc)."],
  ["P7", "Performance & QA", "qa", 150000, "Chất lượng, KPI, chi phí trên mỗi kết quả."],
];
const ROUTINES = [
  ["P1", "Vòng lập kế hoạch CMO [kmc:ENGINE]", "5 6-22/2 * * *"],
  ["P1", "Báo cáo CEO 07:00 [kmc:W09]", "0 7 * * *"],
  ["P2", "Quét thị trường ngày làm việc [kmc:W19]", "23 9 * * 1-5"],
  ["P3", "Tìm doanh nghiệp mới, sáng [kmc:W15]", "47 8 * * *"],
  ["P3", "Tìm doanh nghiệp mới, chiều [kmc:W15]", "47 13 * * *"],
  ["P3", "Xác minh doanh nghiệp, sáng [kmc:W21]", "13 10 * * *"],
  ["P3", "Xác minh doanh nghiệp, chiều [kmc:W21]", "13 15 * * *"],
  ["P5", "Soạn bài Facebook chờ CEO duyệt [kmc:W24]", "37 14 * * 1,3,5"],
  ["P6", "Ghi chú vật liệu thứ Hai [kmc:W12]", "30 8 * * 1"],
];
const GOALS = ["20 đại lý, nhà phân phối mới mỗi tuần", "50 nhà thầu mới mỗi tuần", "10 cơ hội kinh doanh mỗi tuần", "5 bài SEO đạt chất lượng mỗi tuần", "1 báo cáo thị trường mỗi tuần"];

const list = (x) => (Array.isArray(x) ? x : x?.items ?? x?.data ?? []);
let co = list(await api("GET", "/companies")).find((c) => c.name === "KAVIX Marketing");
co ??= await api("POST", "/companies", { name: "KAVIX Marketing", description: "Phòng marketing AI của KAVIX. Không gửi khách, không chi quảng cáo, không cam kết giá." });
/* unpricedUsagePolicy "allow": nhân sự chạy qua HTTP nên Paperclip không tự biết giá một lượt chạy; mặc định "block" sẽ tạm dừng cả công ty ngay lượt đầu
   (lỗi thật khi thử 07/12/2026). Chi phí đúng do KMC báo về (cost-events) và KMC vẫn có trần cứng ngày/tháng/nhân sự, nên trần vẫn được giữ. */
const budget = (scopeType, scopeId, vnd) => api("POST", `/companies/${co.id}/budgets/policies`, { scopeType, scopeId, windowKind: "calendar_month_utc", amount: cents(vnd), warnPercent: 80, hardStopEnabled: true, unpricedUsagePolicy: "allow" });
await budget("company", co.id, 2_000_000);

const goals = list(await api("GET", `/companies/${co.id}/goals`));
const root = goals.find((g) => g.title.startsWith("Tạo lead")) ?? await api("POST", `/companies/${co.id}/goals`, { title: "Tạo lead đủ điều kiện, yêu cầu báo giá và đại lý mới cho KAVIX", level: "company", status: "active" });
for (const t of GOALS) if (!goals.some((g) => g.title === t)) await api("POST", `/companies/${co.id}/goals`, { title: t, level: "team", status: "active", parentId: root.id });
const prj = list(await api("GET", `/companies/${co.id}/projects`)).find((p) => p.name === "Vận hành marketing") ?? await api("POST", `/companies/${co.id}/projects`, { name: "Vận hành marketing", goalIds: [root.id], status: "in_progress" });

const prev = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { agents: {} };
const have = list(await api("GET", `/companies/${co.id}/agents`));
const out = { company_id: co.id, project_id: prj.id, agents: {} };
for (const [pid, name, role, cap, mission] of TEAM) {
  const body = { name, role, title: name, capabilities: mission, reportsTo: pid === "P1" ? null : out.agents.P1.id, adapterType: "http",
    adapterConfig: { url: `${KMC_URL.replace(/\/+$/, "")}/api/v3/paperclip/heartbeat`, method: "POST", headers: { authorization: `Bearer ${V3_PAPERCLIP_TOKEN}` }, timeoutMs: 280000 },
    runtimeConfig: { heartbeat: { enabled: false, wakeOnDemand: true, maxConcurrentRuns: 1 } } };
  let a = have.find((x) => x.name === name);
  a = a ? await api("PATCH", `/agents/${a.id}`, body) : await api("POST", `/companies/${co.id}/agents`, body);
  await budget("agent", a.id, cap);
  const key = prev.agents?.[pid]?.id === a.id && prev.agents[pid].key ? prev.agents[pid].key : (await api("POST", `/agents/${a.id}/keys`, { name: "kmc" })).token;
  out.agents[pid] = { id: a.id, key };
}
const rs = list(await api("GET", `/companies/${co.id}/routines`));
for (const [pid, title, cron] of ROUTINES) {
  if (rs.some((r) => r.title === title && r.status !== "archived")) continue;
  const r = await api("POST", `/companies/${co.id}/routines`, { title, description: "Lịch do KMC V3 dựng. Nội dung việc nằm trong mã [kmc:…].", assigneeAgentId: out.agents[pid].id, projectId: prj.id, goalId: root.id, concurrencyPolicy: "skip_if_active", catchUpPolicy: "skip_missed" });
  await api("POST", `/routines/${r.id}/triggers`, { kind: "schedule", cronExpression: cron, timezone: "Asia/Ho_Chi_Minh" });
}
writeFileSync(OUT, JSON.stringify(out, null, 2), { mode: 0o600 });
console.log(`Xong: công ty ${co.id}, 7 nhân sự, ${ROUTINES.length} lịch. Khóa API ở ${OUT} (không đưa vào Git).`);
