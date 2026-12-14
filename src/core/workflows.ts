import type { PoolClient } from "pg";
import { AppError, hashJson } from "@/lib/util";

/** Workflow templates (sheet 03). Each step = one task executed by one agent; deps form a DAG. */
export interface StepTemplate {
  key: string;
  agent: string; // A01..A10 or SYS
  title: string;
  objective: string;
  deps: string[];
  acceptance: string[];
  maxCostVnd?: number;
  dueHours: number;
}
export interface WorkflowTemplate {
  id: string;
  name: string;
  phase: "P0" | "P1" | "P2";
  steps: StepTemplate[];
}

export const WORKFLOWS: Record<string, WorkflowTemplate> = {
  W01: {
    id: "W01", name: "Nghiên cứu thị trường", phase: "P0",
    steps: [
      { key: "research", agent: "A02", title: "Thu thập nguồn công khai", objective: "Thu thập dữ kiện có nguồn về nhu cầu theo tỉnh/ngành", deps: [], acceptance: ["Mọi nhận định thực chứng có URL + ngày thu thập", "Tách dữ kiện và suy luận"], maxCostVnd: 20000, dueHours: 24 },
      { key: "qa", agent: "A10", title: "QA bản nghiên cứu", objective: "Kiểm tra nguồn, timestamp, claim vô căn cứ", deps: ["research"], acceptance: ["Verdict pass/fail có lý do"], dueHours: 26 },
      { key: "summary", agent: "A01", title: "Tổng hợp đề xuất", objective: "Tổng hợp cơ hội theo tỉnh, đề xuất task tiếp theo", deps: ["qa"], acceptance: ["Đề xuất có owner, deadline"], maxCostVnd: 10000, dueHours: 28 },
    ],
  },
  W02: {
    id: "W02", name: "Tìm và phân loại đại lý", phase: "P0",
    steps: [
      { key: "prospect", agent: "A07", title: "Nhập, chuẩn hóa, dedupe, chấm điểm", objective: "Lập hồ sơ doanh nghiệp có nguồn, dedupe theo mã DN/domain/điện thoại DN, chấm điểm v1", deps: [], acceptance: [">=95% hồ sơ có nguồn hợp lệ", "Trùng <2% sau dedupe", "Trường hợp mơ hồ vào review"], dueHours: 8 },
      { key: "qa", agent: "A10", title: "QA danh sách đại lý", objective: "Kiểm tra nguồn, dữ liệu thiếu, không có dữ liệu cá nhân", deps: ["prospect"], acceptance: ["Verdict pass/fail có lý do"], dueHours: 9 },
      { key: "handoff", agent: "A01", title: "Đề xuất phân công Sales", objective: "Đề xuất owner theo tỉnh/ngành; Sales duyệt trước khi liên hệ", deps: ["qa"], acceptance: ["Không phát sinh liên hệ đối ngoại", "Có file export cho Sales"], dueHours: 10 },
    ],
  },
  W03: {
    id: "W03", name: "SEO đến bài nháp", phase: "P0",
    steps: [
      { key: "brief", agent: "A03", title: "Content brief", objective: "Brief có keyword, intent, CTA, URL đích; không cannibalization", deps: [], acceptance: ["Có keyword, intent, CTA, URL đích"], maxCostVnd: 15000, dueHours: 24 },
      { key: "research", agent: "A02", title: "Nghiên cứu tài liệu kỹ thuật", objective: "Tìm tiêu chuẩn, tài liệu hãng, số liệu, công thức, giá trị nghiệm thu có nguồn cho bài viết", deps: ["brief"], acceptance: ["Ít nhất 4 nguồn kỹ thuật tin cậy", "Mỗi dữ kiện gắn nguồn"], maxCostVnd: 20000, dueHours: 26 },
      { key: "draft", agent: "A04", title: "Viết bài nháp", objective: "Bài trình độ chuyên gia, có số liệu và nguồn; sản phẩm KAVIX chỉ dùng claim đã duyệt", deps: ["brief", "research"], acceptance: ["100% claim kỹ thuật có claim_id approved", "Đạt độ sâu tối thiểu (core/expert.ts)"], maxCostVnd: 30000, dueHours: 48 },
      { key: "qa", agent: "A10", title: "QA bài nháp", objective: "Claim, chuẩn, SKU, URL, CTA, từ tuyệt đối, trùng lặp", deps: ["draft"], acceptance: ["QA fail trả về A04, tối đa 2 vòng"], maxCostVnd: 10000, dueHours: 50 },
      { key: "approval", agent: "A01", title: "Gửi duyệt", objective: "Tạo yêu cầu duyệt đúng hash cho người có quyền", deps: ["qa"], acceptance: ["Approval request gắn hash"], dueHours: 51 },
    ],
  },
  W09: {
    id: "W09", name: "Báo cáo CEO", phase: "P0",
    steps: [
      { key: "kpi", agent: "A10", title: "Tổng hợp KPI có nguồn", objective: "Lấy số liệu thật, ghi N/A khi thiếu, ghi last sync", deps: [], acceptance: ["Không dùng số demo/0 thay dữ liệu thiếu"], dueHours: 1 },
      { key: "report", agent: "A01", title: "Báo cáo CEO", objective: "5 chỉ tiêu, 3 cơ hội, 3 rủi ro, phê duyệt chờ, việc quá hạn, đề xuất", deps: ["kpi"], acceptance: ["Mỗi mục có người phụ trách, hạn, link"], maxCostVnd: 10000, dueHours: 1 },
    ],
  },
  W10: {
    id: "W10", name: "CEO giao việc tự do", phase: "P0",
    steps: [
      { key: "plan", agent: "A01", title: "Lập kế hoạch DAG", objective: "Phân rã yêu cầu CEO thành task DAG có owner, deadline, tiêu chí", deps: [], acceptance: ["DAG không vòng lặp", "Chỉ Agent đang bật"], maxCostVnd: 10000, dueHours: 2 },
    ],
  },
  W14: {
    id: "W14", name: "A01 trả lời CEO", phase: "P0",
    steps: [
      { key: "answer", agent: "A01", title: "Trả lời CEO", objective: "Trả lời thẳng câu CEO hỏi bằng kiến thức chuyên gia marketing ngành cáp và số liệu thật: kết luận, nhận định, việc đã làm, đề xuất có người/hạn/chỉ số", deps: [], acceptance: ["Câu đầu trả lời đúng câu hỏi", "Chỉ dùng số liệu có trong hệ thống", "Đề xuất có người làm, hạn, chỉ số đo"], maxCostVnd: 6000, dueHours: 1 },
    ],
  },
  W20: {
    id: "W20", name: "A01 trao đổi với CEO", phase: "P0",
    steps: [
      { key: "chat", agent: "A01", title: "Trả lời CEO trong trao đổi", objective: "Trả lời tin nhắn của CEO đúng trọng tâm và làm luôn việc CEO chỉ đạo (giao việc, chạy lại việc vướng kèm chỉ đạo, dừng việc, ghi nhớ chỉ đạo)", deps: [], acceptance: ["Trả lời đúng ý CEO vừa nhắn", "Chỉ hành động khi CEO nói rõ", "Không chi tiền, không liên hệ khách"], maxCostVnd: 5000, dueHours: 1 },
    ],
  },
  W11: {
    id: "W11", name: "Hỏi Kỹ thuật KAVIX", phase: "P0",
    steps: [
      { key: "answer", agent: "A11", title: "Trả lời kỹ thuật từ MES", objective: "Trả lời câu hỏi kỹ thuật bằng dữ liệu MES; không có thì lập phương án cho CEO", deps: [], acceptance: ["Số liệu lấy đúng từ MES, ghi mã + phiên bản spec", "Không suy ra kết quả thử nghiệm"], maxCostVnd: 8000, dueHours: 4 },
    ],
  },
  W12: {
    id: "W12", name: "A11 nghiên cứu vật liệu", phase: "P0",
    steps: [
      { key: "materials", agent: "A11", title: "Ghi chú vật liệu chế tạo cáp", objective: "Giải thích vật liệu dùng trong spec KAVIX bằng lời dễ hiểu, gắn số liệu MES", deps: [], acceptance: ["Chỉ vật liệu có trong spec KAVIX", "Tách số liệu MES và kiến thức chung"], maxCostVnd: 15000, dueHours: 48 },
    ],
  },
  W15: {
    id: "W15", name: "A07 tự tìm doanh nghiệp tiềm năng", phase: "P0",
    steps: [
      { key: "discover", agent: "A07", title: "Tìm doanh nghiệp tiềm năng mới (web)", objective: "Tìm 6–10 doanh nghiệp thật ở tỉnh × nhóm đang ít hồ sơ nhất; có URL nguồn kiểm chứng; chấm điểm, sản phẩm phù hợp, phương án tiếp cận; giao Sales — không liên hệ khách", deps: [],
        acceptance: ["Mỗi doanh nghiệp có URL nguồn nằm trong kết quả tìm kiếm thật", "Không lưu thông tin cá nhân", "Gộp trùng theo MST/tên miền/SĐT công ty", "Có sản phẩm phù hợp + phương án tiếp cận", "Không liên hệ khách"], maxCostVnd: 8000, dueHours: 4 },
    ],
  },
  W16: {
    id: "W16", name: "Benchmark KMC so với Claude trực tiếp", phase: "P1",
    steps: [
      { key: "compare", agent: "A10", title: "So sánh KMC và Claude trực tiếp trên cùng nhiệm vụ thật", objective: "Chạy 1 lần gọi model mạnh với cùng dữ liệu/yêu cầu; chấm rule bằng code + giám khảo mù A/B; ghi chi phí, token", deps: [],
        acceptance: ["Cùng dữ liệu và yêu cầu với lần chạy KMC", "Chi phí tính theo giá thường", "Chấm mù A/B + rule bằng code", "Không đăng, không gửi ra ngoài"], maxCostVnd: 15000, dueHours: 24 },
    ],
  },
  W17: {
    id: "W17", name: "A09 phương án tư vấn cho lead mới", phase: "P0",
    steps: [
      { key: "plan", agent: "A09", title: "Lập phương án tư vấn + nháp tin nhắn cho Sales", objective: "Nhu cầu, sản phẩm phù hợp (có claim), câu hỏi cần hỏi, tài liệu gửi kèm, nháp tin nhắn — Sales tự gửi", deps: [],
        acceptance: ["Thông số chỉ từ claim đã duyệt", "Tài liệu chỉ từ kho đã duyệt", "Không gửi khách", "Không hứa giá/giao hàng/bảo hành"], maxCostVnd: 3000, dueHours: 2 },
    ],
  },
  W18: {
    id: "W18", name: "A06 tái sử dụng bài đã đăng cho nhiều kênh", phase: "P1",
    steps: [
      { key: "repurpose", agent: "A06", title: "Soạn nội dung Facebook, Zalo, video ngắn, infographic từ bài đã đăng", objective: "Tái sử dụng nội dung gốc, không thêm thông số; ghi rõ kênh nào còn thiếu kết nối", deps: [],
        acceptance: ["Không thêm số liệu ngoài bài gốc", "Chỉ nháp — không tự đăng", "Ghi rõ điều kiện kênh chưa kết nối"], maxCostVnd: 3000, dueHours: 24 },
    ],
  },
  W19: {
    id: "W19", name: "A02 tự tìm thông tin thị trường", phase: "P0",
    steps: [
      { key: "scan", agent: "A02", title: "Tìm dự án, gói thầu, đối thủ, quy chuẩn mới (web)", objective: "Mục có nguồn kiểm chứng → ghi chú chờ duyệt; gợi ý tỉnh × nhóm khách cho A07, chủ đề cho A03", deps: [],
        acceptance: ["Mỗi mục có URL nằm trong kết quả tìm kiếm thật", "Ghi chú ở trạng thái chưa xác minh", "Không thông tin cá nhân", "Không liên hệ, không đăng"], maxCostVnd: 6000, dueHours: 6 },
    ],
  },
  W21: {
    id: "W21", name: "A07 xác minh doanh nghiệp qua trang đăng ký", phase: "P0",
    steps: [
      { key: "verify", agent: "A07", title: "Đối chiếu hồ sơ với trang tra cứu đăng ký doanh nghiệp", objective: "Tối đa 5 hồ sơ/lượt: tìm trang tra cứu đăng ký; code xác minh khi link có thật, MST trong tiêu đề khớp, tên khớp ≥ 0,6", deps: [],
        acceptance: ["Chỉ xác minh khi trang đăng ký có thật trong kết quả tìm kiếm", "MST + tên khớp (code kiểm)", "Không liên hệ doanh nghiệp", "Không đạt thì ghi lý do, thử lại tối đa 3 lần"], maxCostVnd: 5000, dueHours: 6 },
    ],
  },
  W22: {
    id: "W22", name: "A01 chiến lược marketing 90 ngày", phase: "P0",
    steps: [
      { key: "strategy", agent: "A01", title: "Viết chiến lược 90 ngày từ số liệu thật", objective: "Mục tiêu, nhóm khách và tỉnh ưu tiên, thông điệp theo nhóm, kênh, lộ trình tháng, rủi ro; chỉ dùng số liệu được cung cấp", deps: [],
        acceptance: ["Mọi con số có trong dữ liệu đầu vào", "Mỗi hướng việc có chức danh phụ trách và mốc", "Không cam kết ngân sách quảng cáo khi CEO chưa duyệt"], maxCostVnd: 15000, dueHours: 12 },
    ],
  },
  W23: {
    id: "W23", name: "Đánh giá năng lực thực chiến (đầu ra AI thật)", phase: "P1",
    steps: [
      { key: "exam", agent: "A10", title: "Chạy đề thực chiến của một chức danh và chấm độc lập", objective: "Chức danh làm 10 tình huống chưa có trong prompt; code chấm đáp án bắt buộc/cấm; giám khảo mù chấm theo tiêu chí", deps: [],
        acceptance: ["Đầu ra do model của chức danh tạo thật", "Giám khảo không biết chức danh/phiên bản", "Lưu toàn bộ câu trả lời và điểm"], maxCostVnd: 25000, dueHours: 24 },
    ],
  },
  W24: {
    id: "W24", name: "A06 soạn bài Facebook chờ CEO duyệt", phase: "P1",
    steps: [
      { key: "draft", agent: "A06", title: "Soạn 1 bài Facebook từ bài đã đăng trên kavix.vn", objective: "Chọn bài chưa dùng, viết bài Facebook, qua luật kiểm rồi gửi CEO duyệt; duyệt xong hệ thống tự đăng 09:00 thứ Ba/Năm/Bảy", deps: [],
        acceptance: ["Chỉ dùng ý có trong bài gốc", "Không nêu tiêu chuẩn, chứng nhận, giá", "CEO duyệt đúng phiên bản mới đăng", "Tối đa 3 bài chờ duyệt"], maxCostVnd: 3000, dueHours: 24 },
    ],
  },
  W25: {
    id: "W25", name: "A01 điều hành chủ động", phase: "P0",
    steps: [
      { key: "review", agent: "A01", title: "Rà soát và điều hành", objective: "Dò bất thường bằng số thật (quảng cáo, phễu, Sales, việc kẹt, chi phí AI), chẩn đoán, tự xử lý trong quyền, báo CEO việc cần quyết; tuần/tháng: đánh giá kênh, ngân sách, kết quả quyết định", deps: [],
        acceptance: ["Bất thường do code tính", "Không tự làm việc vượt quyền", "Đã làm có bằng chứng"], maxCostVnd: 8000, dueHours: 2 },
    ],
  },
  W26: {
    id: "W26", name: "So sánh A01 với Claude nguyên bản (cùng nhiệm vụ, dữ liệu, công cụ)", phase: "P1",
    steps: [
      { key: "a01", agent: "A01", title: "A01 xử lý — công cụ chạy thử", objective: "Claude + ngữ cảnh Kavix + bộ nhớ + công cụ; không tạo việc, không chi tiền, không gửi gì ra ngoài", deps: [], acceptance: ["Không tác động ra ngoài"], maxCostVnd: 30000, dueHours: 6 },
      { key: "direct", agent: "A10", title: "Claude nguyên bản xử lý — cùng công cụ chạy thử", objective: "Claude Opus, lời nhắc tối thiểu, cùng bộ công cụ", deps: [], acceptance: ["Cùng dữ liệu, cùng công cụ"], maxCostVnd: 30000, dueHours: 6 },
      { key: "judge", agent: "A10", title: "Giám khảo chấm mù", objective: "Chấm mù 6 tiêu chí 100 điểm; code kiểm lỗi nghiêm trọng", deps: ["a01", "direct"], acceptance: ["Đáp án ẩn danh"], maxCostVnd: 10000, dueHours: 7 },
    ],
  },
  W30: {
    id: "W30", name: "Sản xuất video marketing (AI Video Studio)", phase: "P2",
    steps: [
      { key: "video", agent: "A01", title: "Viết kịch bản, ghép cảnh quay thật, xếp lịch render", objective: "Kịch bản theo template, số liệu chỉ từ claim/MES; video qua QA ≥ 90 rồi trình CEO duyệt", deps: [], acceptance: ["Kịch bản qua kiểm số liệu", "Đủ cảnh quay thật có quyền", "Không đăng khi chưa duyệt"], maxCostVnd: 3000, dueHours: 6 },
    ],
  },
  W13: {
    id: "W13", name: "Tối ưu chiến dịch không đạt KPI", phase: "P0",
    steps: [
      { key: "optimize", agent: "A01", title: "Chẩn đoán và giao việc tối ưu", objective: "Chẩn đoán bước phễu rơi bằng số liệu thật; giao việc trong quyền; việc vượt quyền trình CEO", deps: [], acceptance: ["Chẩn đoán có số liệu từ v_campaign_funnel", "Việc ngân sách/quảng cáo/giá → approval CEO", "Không gọi AI"], maxCostVnd: 0, dueHours: 4 },
    ],
  },
};

export interface CreateRunInput {
  orgId: string;
  workflowId: string;
  params: Record<string, unknown>;
  createdBy: string;
  ownerUserId?: string | null;
  runKey?: string; // idempotency (e.g. schedule:<id>:<fireTime>)
  campaignId?: string | null;
  title?: string;
}

export interface CreatedRun {
  rootId: string;
  taskIds: Record<string, string>;
  duplicate: boolean;
}

const PLACEHOLDER_VALUE = /^\s*<?\s*(unknown|n\/?a|null|none|undefined|tbd|todo|\?+|chưa rõ|chua ro|không rõ|khong ro|chưa có|chua co)\s*>?\s*$/i;

/** Drop empty / placeholder values ("<UNKNOWN>", "N/A", "chưa rõ"…) so a missing input stays visibly missing
 *  instead of being passed downstream as if it were real data. */
export function cleanParams(params: Record<string, unknown>): Record<string, unknown> {
  const outp: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(params ?? {})) {
    if (v === null || v === undefined) continue;
    if (typeof v === "string") {
      if (!v.trim() || PLACEHOLDER_VALUE.test(v)) continue;
      outp[k] = v.trim();
    } else if (Array.isArray(v)) {
      const arr = v.filter((x) => !(typeof x === "string" && (!x.trim() || PLACEHOLDER_VALUE.test(x))));
      outp[k] = arr;
    } else outp[k] = v;
  }
  return outp;
}

/** Create all tasks of a workflow run in one transaction. Idempotent on runKey. */
export async function createWorkflowRun(c: PoolClient, input: CreateRunInput): Promise<CreatedRun> {
  const wf = WORKFLOWS[input.workflowId];
  if (!wf) throw new AppError("WORKFLOW_UNKNOWN", `Workflow ${input.workflowId} không tồn tại`);
  input = { ...input, params: cleanParams(input.params) };
  const runKey = input.runKey ?? `run:${input.workflowId}:${hashJson({ p: input.params, t: Date.now(), r: Math.random() })}`;
  const first = await c.query("select id, root_id from kmc.tasks where org_id = $1 and idempotency_key = $2", [input.orgId, `${runKey}:${wf.steps[0].key}`]);
  if (first.rowCount) {
    const all = await c.query("select id, step_key from kmc.tasks where root_id = $1", [first.rows[0].root_id]);
    return { rootId: first.rows[0].root_id, taskIds: Object.fromEntries(all.rows.map((r) => [r.step_key, r.id])), duplicate: true };
  }
  const ids: Record<string, string> = {};
  let rootId: string | null = null;
  for (const s of wf.steps) {
    const r = await c.query(
      `insert into kmc.tasks (org_id, root_id, workflow_id, step_key, agent_id, title, objective, acceptance_criteria, input_json,
         created_by, owner_user_id, due_at, max_cost_vnd, idempotency_key, campaign_id)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11, now() + make_interval(hours => $12), $13, $14, $15) returning id`,
      [input.orgId, rootId, wf.id, s.key, s.agent, (input.title ? input.title + " — " : "") + s.title, s.objective, JSON.stringify(s.acceptance),
        JSON.stringify(input.params), input.createdBy, input.ownerUserId ?? null, s.dueHours, s.maxCostVnd ?? 0, `${runKey}:${s.key}`, input.campaignId ?? null],
    );
    const id = r.rows[0].id as string;
    if (!rootId) {
      rootId = id;
      await c.query("update kmc.tasks set root_id = id where id = $1", [id]);
    }
    ids[s.key] = id;
    for (const d of s.deps) {
      await c.query("insert into kmc.task_dependencies (org_id, task_id, depends_on_id) values ($1,$2,$3)", [input.orgId, id, ids[d]]);
    }
  }
  await c.query(
    "insert into kmc.audit_logs (org_id, actor, action, target_type, target_id, detail) values ($1,$2,'workflow.create','task',$3,$4)",
    [input.orgId, input.createdBy, rootId, JSON.stringify({ workflow: wf.id, steps: wf.steps.length })],
  );
  return { rootId: rootId!, taskIds: ids, duplicate: false };
}

/** When a task ends blocked/failed/cancelled, every task waiting on it can never run: mark blocked. */
export async function propagateBlocked(c: PoolClient, taskId: string, reason: string) {
  const r = await c.query(
    `with recursive down(id) as (
        select d.task_id from kmc.task_dependencies d where d.depends_on_id = $1
        union select d.task_id from kmc.task_dependencies d join down on d.depends_on_id = down.id)
     update kmc.tasks t set status = 'blocked', last_error = $2
      where t.id in (select id from down) and t.status = 'queued' returning t.id`,
    [taskId, reason],
  );
  return r.rowCount ?? 0;
}

export async function cancelTree(c: PoolClient, taskId: string, actor: string) {
  const t = await c.query("select id, root_id, status from kmc.tasks where id = $1", [taskId]);
  if (!t.rowCount) throw new AppError("NOT_FOUND", "Không tìm thấy task", 404);
  // Running tasks get cancel_requested; the worker stops them at the next checkpoint.
  await c.query("update kmc.tasks set cancel_requested = true where root_id = $1 and status = 'running'", [t.rows[0].root_id]);
  const r = await c.query("update kmc.tasks set status = 'cancelled', last_error = 'cancelled by ' || $2 where root_id = $1 and status in ('queued','blocked','needs_review','failed') returning id", [t.rows[0].root_id, actor]);
  return r.rowCount ?? 0;
}

/** Event: a technical claim was approved → W03 drafts that were blocked for missing claims are re-queued (with their
 *  downstream steps). No polling, no model call until the claim actually exists. */
export async function requeueBlockedByClaim(c: PoolClient, claimId: string): Promise<number> {
  const sku = (await c.query("select p.sku from kmc.claims cl left join kmc.products p on p.id = cl.product_id where cl.id = $1", [claimId])).rows[0]?.sku ?? null;
  const drafts = (await c.query(
    `select t.id from kmc.tasks t join kmc.tasks r on r.id = t.root_id
      where t.workflow_id = 'W03' and t.step_key = 'draft' and t.status = 'blocked' and t.created_at > now() - interval '30 days'
        and ($1::text is null or r.input_json->>'product_sku' = $1 or coalesce(r.input_json->>'product_sku','') = '')`, [sku])).rows;
  for (const d of drafts) {
    await c.query("update kmc.tasks set status = 'queued', attempts = 0, next_run_at = now(), last_error = 'claim mới được duyệt — chạy lại' where id = $1", [d.id]);
    await c.query(`with recursive down(id) as (select task_id from kmc.task_dependencies where depends_on_id = $1
        union select x.task_id from kmc.task_dependencies x join down on x.depends_on_id = down.id)
      update kmc.tasks set status = 'queued', last_error = null where id in (select id from down) and status = 'blocked'`, [d.id]);
  }
  return drafts.length;
}
