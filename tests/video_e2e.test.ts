/* E2E thật (chạy tay: VIDEO_E2E=1): tư liệu thật của Kavix (ảnh nhà máy BMT, video QC đã duyệt) → tải lên worker bằng URL ký
   → phân tích FFmpeg → kịch bản (Creative Mode) → render HyperFrames → đo → QA → kết quả. Không giả số đo.
   Cần: ffmpeg, HyperFrames CLI (HYPERFRAMES_BIN), thư mục runtime (VIDEO_RUNTIME_DIR: gsap, fonts, sfx, brand/logo.png). */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asDefiner } from "./helpers";
import type { VideoScript } from "@/video/planner";

const RUN = process.env.VIDEO_E2E === "1";
const OUT = process.env.VIDEO_E2E_OUT ?? "/tmp/ve2e";
const TOKEN = "e2e-" + "k".repeat(40);
const PUB = path.join(process.cwd(), "public");

const CLAIM_CAU_TAO = { code: "CLM-F120-KV15S2LZ-CAU-TAO-V1", type: "spec", st: "F120-KV15S2LZ: 2 lõi, ruột đồng trần (BC) 30 sợi × Ø0,24 mm; cách điện cao su silicone dày danh định 0,6 mm; chống nhiễu băng AL/PET + dây thoát nhiễu; vỏ LSZH (ít khói, không halogen) dày danh định 0,75 mm (thông số thiết kế theo spec v1)." };
const CLAIM_IEC = { code: "CLM-F120-KV15S2LZ-IEC60331-21", type: "test_result", st: "Cáp tín hiệu chống cháy KAVIX F120 2×1,5 mm² có chống nhiễu, mã F120-KV15S2LZ, đạt thử nghiệm khả năng chống cháy theo IEC 60331-21:1999 tại Quatest 1: ở 750 °C trong 120 phút đốt, điện áp 300/500 V được duy trì và ruột dẫn không bị đứt (phiếu kết quả thử nghiệm số 26/TN2/3390-01, ngày 09/09/2026). Kết quả chỉ áp dụng cho mã này; không suy rộng sang tiết diện hoặc dòng sản phẩm khác." };
const MES_SPEC = { cores: 2, pairs: 1, sheath: "LSZH", shield: true, drain_mat: "TCCA", pack_type: "Bobin gỗ", insulation: "SIL", m_per_pack: 500, wire_count: 30, drain_wires: 15, wire_dia_mm: 0.24, drain_dia_mm: 0.2, sheath_color: "RAL 2004", conductor_mat: "BC", alpet_width_mm: 20, ins_thickness_mm: 0.6, insulation_colors: "Trắng + Nâu", sheath_thickness_mm: 0.75 };

/** Tư liệu: ảnh nhà máy (gốc) + ảnh/video QC đã duyệt, cắt bỏ dải chữ in sẵn (làm sạch tư liệu, không thêm nội dung). */
function prepareSources(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  const ff = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args]);
  const src: { file: string; mime: string; tags: string[]; subject: string; title: string }[] = [];
  const add = (file: string, mime: string, tags: string[], subject: string, title: string) => src.push({ file: path.join(dir, file), mime, tags, subject, title });
  fs.copyFileSync(path.join(PUB, "img/kavix-site/nha-may-bmt-day-chuyen-boc-cap-1.jpg"), path.join(dir, "f1.jpg"));
  add("f1.jpg", "image/jpeg", ["nha-may", "toan-canh", "day-chuyen", "boc-cach-dien", "ky-thuat-vien"], "factory", "Nhà máy BMT – dây chuyền bọc cáp 1");
  fs.copyFileSync(path.join(PUB, "img/kavix-site/nha-may-bmt-day-chuyen-boc-cap-2.jpg"), path.join(dir, "f2.jpg"));
  add("f2.jpg", "image/jpeg", ["nha-may", "day-chuyen", "cong-doan", "ky-thuat-vien", "con-nguoi"], "factory", "Nhà máy BMT – dây chuyền bọc cáp 2");
  ff(["-i", path.join(PUB, "ads-media/kavix-f120-ky-thuat-vien.jpg"), "-vf", "crop=1080:1170:0:180", "-q:v", "2", path.join(dir, "t1.jpg")]);
  add("t1.jpg", "image/jpeg", ["ky-thuat-vien", "con-nguoi", "cuon-cap", "cong-doan"], "people", "Kỹ thuật viên BMT – cuộn cáp F120");
  ff(["-i", path.join(PUB, "ads-media/kavix-f120-ky-thuat-vien-may-xoan.jpg"), "-vf", "crop=1080:1170:0:180", "-q:v", "2", path.join(dir, "t2.jpg")]);
  add("t2.jpg", "image/jpeg", ["ky-thuat-vien", "may-xoan", "day-chuyen", "nha-may"], "people", "Kỹ thuật viên BMT – máy xoắn");
  // Video QC 4:5 đã duyệt: nửa dưới khung không có chữ → cắt 1080×608 (16:9).
  ff(["-ss", "4.2", "-to", "19.5", "-i", path.join(PUB, "ads-media/kavix-cap-chong-chay-4x5.mp4"), "-vf", "crop=1080:608:0:742", "-an", "-c:v", "libx264", "-crf", "16", "-preset", "fast", path.join(dir, "c1.mp4")]);
  add("c1.mp4", "video/mp4", ["nha-may", "day-chuyen", "ky-thuat-vien", "con-nguoi", "cong-doan", "cuon-cap"], "factory", "Video nhà máy BMT (cắt từ video QC đã duyệt)");
  ff(["-ss", "0", "-to", "3.8", "-i", path.join(PUB, "ads-media/kavix-f120-loi-dan-4x5.mp4"), "-vf", "crop=1080:608:0:742", "-an", "-c:v", "libx264", "-crf", "16", "-preset", "fast", path.join(dir, "c2.mp4")]);
  add("c2.mp4", "video/mp4", ["cuon-cap", "san-pham", "cap", "kho"], "product", "Kho cuộn cáp F120 (cắt từ video QC đã duyệt)");
  return src;
}

const brand: VideoScript = {
  title: "KAVIX – cáp chống cháy làm tại nhà máy BMT", angle: "năng lực sản xuất trong nước",
  beats: [
    { role: "hook", vars: { line: "Cáp chống cháy làm tại Việt Nam?", highlight: "NHÀ MÁY BMT" }, voice: "", claim_codes: [] },
    { role: "capability", vars: { kicker: "Dây chuyền", title: "Bọc cách điện silicone", sub: "Kiểm soát từng lớp vật liệu trên dây chuyền" }, voice: "", claim_codes: [] },
    { role: "capability", vars: { kicker: "Công đoạn", title: "Xoắn lõi, bọc vỏ LSZH", sub: "Vỏ ít khói, không halogen" }, voice: "", claim_codes: [] },
    { role: "capability", vars: { kicker: "Thành phẩm", title: "Cuộn cáp thành phẩm tại kho", sub: "Chủ động hàng cho công trình" }, voice: "", claim_codes: [] },
    { role: "people", vars: { kicker: "Đội ngũ KAVIX", title: "Người Việt làm ra", sub: "Kỹ thuật viên theo dõi thông số từng máy" }, voice: "", claim_codes: [] },
    { role: "cta", vars: { headline: "Cáp chống cháy, chống nhiễu KAVIX", cta: "Nhắn tin để nhận báo giá", contact: "kavix.vn" }, voice: "", claim_codes: [] },
  ], alt_hooks: [], alt_ctas: [],
};
const product: VideoScript = {
  title: "KAVIX F120 2×1,5 mm² có chống nhiễu", angle: "cấu tạo theo MES",
  beats: [
    { role: "hook", vars: { line: "Cáp tín hiệu chống cháy KAVIX F120", highlight: "CHỐNG NHIỄU" }, voice: "", claim_codes: [] },
    { role: "structure", vars: { kicker: "Cấu tạo", title: "Ruột đồng, cách điện silicone", sub: "Chống nhiễu băng AL/PET và dây thoát nhiễu" }, voice: "", claim_codes: [CLAIM_CAU_TAO.code] },
    { role: "specs", vars: { heading: "F120 2 lõi × 1,5 mm²" }, voice: "", claim_codes: [CLAIM_CAU_TAO.code] },
    { role: "application", vars: { kicker: "Ứng dụng", title: "Mạch báo cháy, tín hiệu", sub: "Đi dây cho chung cư, nhà xưởng, văn phòng" }, voice: "", claim_codes: [] },
    { role: "cta", vars: { headline: "Cần hồ sơ kỹ thuật F120?", cta: "Nhắn tin để nhận báo giá", contact: "kavix.vn" }, voice: "", claim_codes: [] },
  ], alt_hooks: [], alt_ctas: [],
};
const salesAd: VideoScript = {
  title: "Cáp chống cháy F120 sản xuất trong nước", angle: "giá cao, chờ hàng lâu",
  beats: [
    { role: "hook", vars: { line: "Cáp chống cháy nhập khẩu", highlight: "Chờ hàng lâu?" }, voice: "", claim_codes: [] },
    { role: "benefit", vars: { kicker: "Sản xuất trong nước", title: "Làm tại nhà máy BMT", sub: "Chủ động hàng cho công trình gấp" }, voice: "", claim_codes: [] },
    { role: "benefit", vars: { kicker: "Đội ngũ KAVIX", title: "Người Việt làm ra", sub: "Theo dõi thông số từng máy" }, voice: "", claim_codes: [] },
    { role: "proof", vars: { kicker: "Thử nghiệm độc lập", title: "IEC 60331-21 tại Quatest 1", sub: "750 °C, 120 phút · mã F120-KV15S2LZ" }, voice: "", claim_codes: [CLAIM_IEC.code] },
    { role: "cta", vars: { headline: "Cáp chống cháy KAVIX F120", cta: "Nhắn tin để nhận báo giá", contact: "kavix.vn" }, voice: "", claim_codes: [] },
  ], alt_hooks: [], alt_ctas: [],
};

describe.runIf(RUN)("E2E video thật", () => {
  let org: string, kmc: http.Server, files: http.Server;
  const report: Record<string, unknown>[] = [];

  beforeAll(async () => {
    org = await resetDb();
    const ceo = await makeUser(org, "ceo-e2e@test.vn", "ceo");
    await asDefiner(async (c) => {
      await c.query("insert into kmc.mes_products (org_id, code, brand, sales_name, spec_version, spec_status, released_at, spec, source_ref) values ($1,'F120-KV15S2LZ','KAVIX','Cáp tín hiệu KAVIX F120 2 lõi x 1.5mm, có chống nhiễu (S), vỏ LSZH',1,'RELEASED','2026-10-25',$2,'MES BMT (bản chép 14/12)')", [org, JSON.stringify(MES_SPEC)]);
      for (const cl of [CLAIM_CAU_TAO, CLAIM_IEC]) await c.query("insert into kmc.claims (org_id, code, claim_type, statement, evidence_ref, status, submitted_by, reviewer_id, reviewed_at) values ($1,$2,$3,$4,'prod 14/12','approved','e2e',$5,now())", [org, cl.code, cl.type, cl.st, ceo]);
      await c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'video_studio','{\"daily_max_videos\":5,\"cta_contact\":\"kavix.vn\",\"cta_text\":\"Nhắn tin để nhận báo giá\",\"hotline\":\"0965 639 719\"}','draft','e2e')", [org]);
    });
    fs.rmSync(OUT, { recursive: true, force: true });
    Object.assign(process.env, { VIDEO_WORKER_TOKEN: TOKEN, VIDEO_DATA_DIR: path.join(OUT, "data"), KMC_URL: "http://127.0.0.1:8791", WORKER_ID: "e2e", HYPERFRAMES_NO_TELEMETRY: "1" });
    const { workerAction } = await import("@/video/worker_api");
    kmc = http.createServer(async (req, res) => {
      let b = ""; for await (const ch of req) b += ch;
      try { const r = await workerAction(org, req.url!.split("/").pop()!, JSON.parse(b)); res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(r)); }
      catch (e) { res.writeHead(422).end(JSON.stringify({ error: String(e).slice(0, 500) })); }
    }).listen(8791);
    const { startFileServer } = await import("@/video/worker/server");
    const { api } = await import("@/video/worker/main");
    files = startFileServer({ dataDir: path.join(OUT, "data"), secret: TOKEN, port: 8792, onAsset: (a) => api("asset", a) });
  });
  afterAll(async () => { kmc?.close(); files?.close(); await closePool(); fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2)); });

  it("tải tư liệu thật lên worker bằng URL ký → phân tích (FFmpeg)", async () => {
    const { signUpload } = await import("@/video/sign");
    const srcs = prepareSources(path.join(OUT, "src"));
    for (const s of srcs) {
      const url = "http://127.0.0.1:8792" + signUpload(TOKEN, { rights: "owned", approved: true, tags: s.tags, product_codes: s.subject === "product" ? ["F120-KV15S2LZ"] : [], subject: s.subject, source: "upload", source_ref: "CEO 14/12: KAVIX - Kho ảnh Marketing được dùng cho video KMC", uploaded_by: "e2e" });
      const r = await fetch(url, { method: "POST", headers: { "content-type": s.mime, "x-filename": encodeURIComponent(s.title) }, body: fs.readFileSync(s.file) });
      expect(r.status).toBe(200);
    }
    const { tick } = await import("@/video/worker/main");
    const t0 = Date.now();
    while (await tick()) { /* phân tích hết */ }
    const assets = (await withOrg({ orgId: org, actor: "e2e", role: "kmc_worker" }, (c) => c.query(
      "select a.title, a.status, a.width, a.height, a.duration_s, count(s.*)::int shots, round(avg(s.quality))::int q from kmc.media_assets a left join kmc.media_shots s on s.asset_id = a.id group by a.id order by a.title"))).rows;
    report.push({ step: "analyze", ms: Date.now() - t0, assets });
    expect(assets.every((a) => a.status === "ready")).toBe(true);
    // Thay bước AI nhìn ảnh (tắt trong E2E, không gọi AI trả phí): đánh dấu chữ in sẵn đúng như mắt người kiểm.
    // Clip "Kho cuộn cáp" cắt từ video QC còn dải chữ "CHỜ HÀNG LÂU?" → có chữ in sẵn; còn lại sạch.
    await asDefiner((c) => c.query(`update kmc.media_shots s set metrics = s.metrics || jsonb_build_object('burned_text', a.title like 'Kho cuộn cáp%')
      from kmc.media_assets a where a.id = s.asset_id`));
  }, 600_000);

  const cases: [string, "brand" | "product" | "sales_ad", VideoScript, "16:9" | "9:16" | "1:1", string | null][] = [
    ["brand", "brand", brand, "16:9", null], ["product", "product", product, "9:16", "F120-KV15S2LZ"], ["sales_ad", "sales_ad", salesAd, "1:1", "F120-KV15S2LZ"],
  ];
  for (const [name, tid, script, aspect, code] of cases) {
    it(`${name} ${aspect}: kịch bản → render → QA`, async () => {
      const { createVideo } = await import("@/video/store");
      const { tick } = await import("@/video/worker/main");
      const r = await withOrg({ orgId: org, actor: "agent:A01", role: "kmc_worker" }, (c) => createVideo(c, org, "agent:A01", { template_id: tid, mode: "creative", script, aspects: [aspect], product_code: code, quality: "standard" }));
      report.push({ step: `create:${name}`, ...r });
      expect(r.problems).toEqual([]);
      const t0 = Date.now();
      while (await tick()) { /* render */ }
      const job = (await withOrg({ orgId: org, actor: "e2e", role: "kmc_worker" }, (c) => c.query("select status, error, qa, qa_score, render_ms, metrics, output_path, cost_vnd, storyboard from kmc.video_jobs where content_item_id = $1", [r.item_id]))).rows[0];
      report.push({ step: `render:${name}`, wall_ms: Date.now() - t0, status: job.status, error: job.error, qa_score: job.qa_score, blockers: job.qa?.blockers, items: job.qa?.items, metrics: job.metrics, output: job.output_path, cost_vnd: job.cost_vnd,
        shots: job.storyboard.beats.map((b: { role: string; media?: { asset_id: string; start: number } }) => `${b.role}:${b.media ? `${b.media.asset_id.slice(0, 8)}@${b.media.start}` : "nền"}`) });
      expect(job.status).toBe("succeeded");
      if (job.output_path) fs.copyFileSync(path.join(OUT, "data", job.output_path), path.join(OUT, `${name}-${aspect.replace(":", "x")}.mp4`));
    }, 900_000);
  }
});
