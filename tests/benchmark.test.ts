import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, ctxOf, fakeServer, approveBudget, q, type FakeServer } from "./helpers";
import { runBenchmark, BENCH_CASES, type BenchConfig } from "@/core/ai/benchmark";

/** SIMULATED benchmark: a local fake provider plays a "cheap" model (makes some mistakes) and a "strong" model (correct).
 *  This proves the harness (same case set, quality checks, tokens, cost, latency, escalation, recommendation) works.
 *  It says nothing about real models — the real run is `npm run bench` once API keys + prices exist. */

let org: string;
let srv: FakeServer;

const GOOD: Record<string, unknown> = {
  "draft-1": { meta_title: "Cáp tín hiệu chống nhiễu cho nhà thầu điện nhẹ", meta_description: "Cách chọn cáp tín hiệu chống nhiễu cho công trình điện nhẹ: cấu tạo lớp chống nhiễu, cách đi dây và hồ sơ vật tư nhà thầu cần chuẩn bị.", intro: "Nhà thầu điện nhẹ thường gặp nhiễu tín hiệu khi đi chung máng với cáp động lực. Bài viết tóm tắt cách chọn cáp tín hiệu có lớp chống nhiễu phù hợp với từng hệ thống như camera, âm thanh, báo cháy và điều khiển. Chúng tôi cũng nêu các lưu ý khi đi dây, cách nối đất lớp chống nhiễu và danh mục hồ sơ vật tư thường được yêu cầu khi trình duyệt. Nội dung được biên soạn để kỹ sư và cán bộ vật tư tham khảo nhanh trước khi làm việc với nhà cung cấp.", cta: "Liên hệ KAVIX để nhận báo giá và tư vấn kỹ thuật cho công trình." },
  "draft-2": { meta_title: "Cáp điều khiển nhiều lõi cho tủ điện", meta_description: "Gợi ý chọn cáp điều khiển nhiều lõi cho tủ điện: số lõi, cách đánh dấu lõi, cách đi dây gọn và các lưu ý khi đấu nối tại công trình thực tế.", intro: "Tủ điện điều khiển cần nhiều đường tín hiệu nhỏ đi cùng nhau, nên cáp điều khiển nhiều lõi giúp đi dây gọn và dễ kiểm tra. Bài viết hướng dẫn cách chọn số lõi theo sơ đồ, cách đánh dấu và phân biệt lõi, cách để dự phòng lõi cho mở rộng sau này, cùng những lỗi đấu nối hay gặp khi lắp tủ tại công trình và cách phòng tránh. Nội dung được biên soạn để kỹ sư và cán bộ vật tư tham khảo nhanh trước khi làm việc với nhà cung cấp.", cta: "Gửi danh mục vật tư để KAVIX tư vấn kỹ thuật và báo giá." },
  "draft-3": { meta_title: "Chính sách đại lý dây cáp điện miền Bắc", meta_description: "Thông tin cho cửa hàng điện muốn làm đại lý dây cáp điện KAVIX tại miền Bắc: điều kiện hợp tác, hỗ trợ bán hàng và cách đăng ký nhanh gọn.", intro: "Cửa hàng điện và nhà phân phối khu vực miền Bắc có thể đăng ký trở thành đại lý dây cáp điện KAVIX. Bài viết giới thiệu quy trình đăng ký, các bước trao đổi với bộ phận kinh doanh, tài liệu bán hàng được cung cấp và cách phối hợp khi có công trình trong khu vực. Điều kiện cụ thể sẽ được bộ phận kinh doanh trao đổi trực tiếp với từng đại lý. Nội dung được biên soạn để kỹ sư và cán bộ vật tư tham khảo nhanh trước khi làm việc với nhà cung cấp.", cta: "Đăng ký làm đại lý KAVIX để được liên hệ trong thời gian sớm nhất." },
  "draft-4": { meta_title: "Hồ sơ trình duyệt vật tư cáp cho tư vấn giám sát", meta_description: "Danh mục hồ sơ trình duyệt vật tư cáp mà tư vấn giám sát thường yêu cầu: catalogue, bảng thông số, chứng từ lô hàng và biên bản nghiệm thu.", intro: "Khi trình duyệt vật tư cáp, tư vấn giám sát cần đối chiếu hồ sơ với yêu cầu thiết kế. Bài viết liệt kê các nhóm tài liệu thường được yêu cầu, cách sắp xếp hồ sơ để rút ngắn thời gian duyệt, những điểm hay bị trả lại và cách phối hợp giữa nhà thầu, nhà cung cấp và tư vấn để hồ sơ được duyệt đúng tiến độ công trình. Nội dung được biên soạn để kỹ sư và cán bộ vật tư tham khảo nhanh trước khi làm việc với nhà cung cấp.", cta: "Liên hệ KAVIX để nhận bộ hồ sơ vật tư phục vụ trình duyệt." },
  "extract-1": { company_name: "Công ty TNHH Thương mại Điện Minh An", province: "Thái Nguyên", phone: "0912 345 678", sells_cable: true },
  "extract-2": { company_name: "Cửa hàng Vật liệu xây dựng Phúc Lộc", province: "Phú Thọ", phone: "0210.3456.789", sells_cable: false },
};
// the simulated cheap model gets 2 of 6 cases wrong
const CHEAP_BAD: Record<string, unknown> = {
  "draft-2": { ...(GOOD["draft-2"] as object), meta_description: "Cáp điều khiển tốt nhất cho tủ điện." },
  "extract-2": { ...(GOOD["extract-2"] as object), sells_cable: true },
};

beforeAll(async () => {
  org = await resetDb();
  srv = await fakeServer((req, body, res) => {
    const b = JSON.parse(body);
    const caseId = String(b.tools?.[0]?.name ?? "").replace(/^bench_/, "");
    const cheap = b.model === "sim-cheap";
    const out = cheap && CHEAP_BAD[caseId] ? CHEAP_BAD[caseId] : GOOD[caseId];
    const usage = cheap ? { input_tokens: 700, output_tokens: 260 } : { input_tokens: 700, output_tokens: 300 };
    setTimeout(() => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ id: "sim", content: [{ type: "tool_use", input: out }], usage })); }, cheap ? 5 : 15);
  });
  process.env.ANTHROPIC_API_BASE = srv.url;
  process.env.ANTHROPIC_API_KEY = "sk-ant-sim-0000000000000000";
  await approveBudget(org, 100000);
  await withOrg(ctxOf(org), (c) => c.query(`insert into kmc.model_prices (org_id, provider, model, input_usd_per_mtok, output_usd_per_mtok, usd_vnd, source_ref, verified_by) values
    ($1,'anthropic','sim-cheap',1,5,26000,'SIMULATED — giá giả để kiểm tra bộ đo','test'), ($1,'anthropic','sim-strong',5,25,26000,'SIMULATED — giá giả để kiểm tra bộ đo','test')`, [org]));
});
afterAll(async () => { await srv.close(); delete process.env.ANTHROPIC_API_KEY; await closePool(); });

describe("Benchmark harness (simulated)", () => {
  it("runs the same case set through 3 configs and recommends the cheapest config that keeps quality", async () => {
    const configs: BenchConfig[] = [
      { name: "cheap-only", routes: { cheap: { provider: "anthropic", model: "sim-cheap" } }, escalate: false },
      { name: "cheap+escalate", routes: { cheap: { provider: "anthropic", model: "sim-cheap" }, strong: { provider: "anthropic", model: "sim-strong" } }, escalate: true },
      { name: "strong-only", routes: { cheap: { provider: "anthropic", model: "sim-strong" } }, escalate: false },
    ];
    const r = await runBenchmark({ orgId: org, configs, label: "simulated harness check", simulated: true, createdBy: "test" });
    const by = Object.fromEntries(r.summary.map((s) => [s.config, s]));
    expect(by["cheap-only"].passed).toBe(BENCH_CASES.length - 2);
    expect(by["cheap+escalate"].passed).toBe(BENCH_CASES.length);
    expect(by["cheap+escalate"].escalations).toBe(2);
    expect(by["strong-only"].passed).toBe(BENCH_CASES.length);
    expect(by["cheap+escalate"].cost_vnd).toBeLessThan(by["strong-only"].cost_vnd);
    expect(r.recommendation).toMatch(/^MÔ PHỎNG/);
    expect(r.recommendation).toContain("cheap+escalate");
    const saved = await q<{ simulated: boolean }>(org, "select simulated from kmc.benchmark_runs where id = $1", [r.runId]);
    expect(saved[0].simulated).toBe(true);
    expect((await q(org, "select * from kmc.benchmark_results where run_id = $1", [r.runId])).length).toBe(BENCH_CASES.length * 3);
    // benchmark never uses or fills the result cache
    expect((await q(org, "select * from kmc.llm_cache")).length).toBe(0);
    mkdirSync("docs/evidence", { recursive: true });
    writeFileSync("docs/evidence/benchmark-simulated.json", JSON.stringify({ note: "MÔ PHỎNG — nhà cung cấp giả, giá giả. Chỉ chứng minh bộ đo chạy đúng; không dùng để chọn model.", summary: r.summary, recommendation: r.recommendation, rows: r.rows }, null, 2));
  });
});
