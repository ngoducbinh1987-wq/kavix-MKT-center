/* AI Video Studio — kiểm thử phần thuần (kịch bản, ghép cảnh, dựng, QA, chữ ký) và luồng DB đầy đủ:
   tư liệu → phân tích → kịch bản → render → QA → CEO duyệt → bản xuất; chặn số liệu lạ, tư liệu không quyền, dừng khẩn cấp. */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { withOrg, closePool } from "@/lib/db";
import { resetDb, makeUser, asDefiner } from "./helpers";
import { decideApproval } from "@/core/approvals";
import { TEMPLATES } from "@/video/templates";
import { brandBoard, checkScript, assembleStoryboard, specRows, checkStoryboard, scriptInstructions, type VideoScript } from "@/video/planner";
import { frameRole } from "@/video/review";
import { pickShots, type ShotCandidate } from "@/video/matcher";
import { compileProject, loadKit } from "@/video/compose";
import { groupWords } from "@/video/captions";
import { scoreVideo, type RenderMetrics } from "@/video/qa";
import { signGet, signUpload, verify } from "@/video/sign";
import { createVideo, specHashOf } from "@/video/store";
import { workerAction } from "@/video/worker_api";
import { wordTimes } from "@/video/worker/tts";
import type { MesProduct } from "@/agents/technical";
import type { Storyboard } from "@/video/storyboard";

const MES: MesProduct = {
  code: "F120-KV15S2LZ", group_code: "F120", group_name: "F120", sales_name: "KAVIX F120 2x1.5", description: null, brand: "KAVIX", spec_version: 1, spec_status: "RELEASED",
  released_at: "2026-12-01", synced_at: "2026-12-14", results: {},
  spec: { cores: 2, conductor_mat: "BC", wire_count: 30, wire_dia_mm: 0.25, insulation: "SIL", ins_thickness_mm: 0.6, shield: true, drain_wires: 8, sheath: "LSZH", sheath_thickness_mm: 0.8, sheath_color: "RAL 2004", m_per_pack: 500, pack_type: "Bobin gỗ" },
};
const FACTS = [{ code: "CLM-TEST-IEC", statement: "Mẫu cáp đạt IEC 60331-21:1999 tại Quatest 1: 750 °C, 120 phút." }];

const brandScript = (over: Partial<VideoScript> = {}): VideoScript => ({
  title: "KAVIX – nhà máy BMT", angle: "năng lực",
  beats: [
    { role: "hook", vars: { line: "Cáp chống cháy phải chờ nhập?", highlight: "LÀM TẠI VN" }, voice: "Cáp chống cháy KAVIX sản xuất tại nhà máy BMT.", claim_codes: [] },
    { role: "capability", vars: { kicker: "Dây chuyền", title: "Bọc cách điện silicone", sub: "Kiểm soát từng công đoạn" }, voice: "Từng lớp được kiểm soát trên dây chuyền.", claim_codes: [] },
    { role: "capability", vars: { kicker: "Công đoạn", title: "Bọc vỏ LSZH", sub: "Ít khói, không halogen" }, voice: "Vỏ ít khói không halogen.", claim_codes: [] },
    { role: "people", vars: { kicker: "Đội ngũ", title: "Kỹ thuật viên BMT", sub: "Theo dõi thông số máy" }, voice: "Kỹ thuật viên theo dõi thông số.", claim_codes: [] },
    { role: "cta", vars: { headline: "Cáp chống cháy KAVIX", cta: "Nhắn tin để nhận báo giá", contact: "kavix.vn" }, voice: "", claim_codes: [] },
  ],
  alt_hooks: [{ role: "hook", vars: { line: "Cáp tín hiệu chống cháy KAVIX", highlight: "MADE IN VN" }, voice: "", claim_codes: [] }],
  alt_ctas: [], ...over,
});
const shot = (id: string, tags: string[], q = 80, kind: "video" | "image" = "image"): ShotCandidate => ({
  asset_id: `a-${id}`, shot_id: `s-${id}`, path: `assets/media/${id}.jpg`, kind, t_start: 0, t_end: 0, tags, product_codes: [], quality: q, used_count: 0, rights: "owned", approved: true,
});
const METRICS = (o: Partial<RenderMetrics> = {}): RenderMetrics => ({
  probe: { width: 1080, height: 1920, fps: 30, duration: 20, vcodec: "h264", acodec: "aac", bytes: 9_000_000 },
  loudness: { i: -16.2, tp: -2.1 }, black: [], freeze: [], check: { errors: 0, warnings: 3, safeZone: 0, textFloor: 0, contrast: 0 }, render_ms: 60_000, ...o,
});

describe("Kịch bản & số liệu", () => {
  it("kịch bản đúng template, không số lạ → qua", () => {
    expect(checkScript(TEMPLATES.brand, brandScript(), FACTS, { contact: "kavix.vn" }).problems).toEqual([]);
  });
  it("số không có trong claim của cảnh → chặn (kể cả số có ở claim khác cảnh)", () => {
    const s = brandScript();
    s.beats[1] = { ...s.beats[1], vars: { ...s.beats[1].vars, sub: "Chịu 950 °C trong 180 phút" } };
    const r = checkScript(TEMPLATES.brand, s, FACTS);
    expect(r.unverifiedNumbers).toEqual(expect.arrayContaining(["950", "180"]));
    s.beats[1] = { ...s.beats[1], vars: { ...s.beats[1].vars, sub: "Đạt 750 °C, 120 phút" } };
    expect(checkScript(TEMPLATES.brand, s, FACTS).unverifiedNumbers).toEqual(["750", "120"]);   // chưa gắn claim
    s.beats[1].claim_codes = ["CLM-TEST-IEC"];
    expect(checkScript(TEMPLATES.brand, s, FACTS).unverifiedNumbers).toEqual([]);
  });
  it("cảnh needs_claims không gắn claim, thiếu cảnh, chữ quá dài, từ tuyệt đối → báo lỗi", () => {
    const t = TEMPLATES.testing;
    const s: VideoScript = { title: "Thử lửa", angle: "", alt_hooks: [], alt_ctas: [], beats: [
      { role: "hook", vars: { line: "Cáp KAVIX trong lửa", highlight: "tốt nhất" }, voice: "", claim_codes: [] },
      { role: "result", vars: { standard: "IEC 60331-21", condition: "750 °C · 120 phút", verdict: "Đạt", lab: "Quatest 1" }, voice: "", claim_codes: [] },
      { role: "cta", vars: { headline: "x".repeat(70), cta: "Nhắn tin", contact: "kavix.vn" }, voice: "", claim_codes: [] },
    ] };
    const p = checkScript(t, s, FACTS).problems.join(" | ");
    expect(p).toMatch(/Thiếu cảnh "method"/);
    expect(p).toMatch(/Cảnh cần claim nhưng không gắn: result/);
    expect(p).toMatch(/headline dài 70/);
    expect(p).toMatch(/từ tuyệt đối/);
  });
  it("bảng thông số lấy thẳng từ MES; cỡ ruột đang chờ chốt thì không nêu số sợi", () => {
    expect(specRows(MES)).toEqual([["Số lõi", "2"], ["Ruột dẫn", "Đồng trần 30 × Ø0,25 mm"], ["Cách điện", "Cao su silicone 0,6 mm"], ["Chống nhiễu", "Băng AL/PET + dây thoát nhiễu"], ["Vỏ", "LSZH 0,8 mm, RAL 2004"], ["Đóng gói", "500 m/Bobin gỗ"]]);
    const hold = { ...MES, spec: { ...MES.spec, core_code: "M0.75", wire_count: 16, wire_dia_mm: 0.24 } };
    expect(specRows(hold)[1]).toEqual(["Ruột dẫn", "Đồng trần"]);
    expect(specRows({ ...MES, spec_status: "DRAFT" })).toEqual([]);
  });
});

describe("Template", () => {
  it("khung thời lượng mỗi template khớp tổng thời lượng các cảnh", () => {
    for (const t of Object.values(TEMPLATES)) {
      const min = t.slots.filter((s) => !s.optional).reduce((n, s) => n + s.dur[0], 0);
      const max = t.slots.reduce((n, s) => n + s.dur[1] * (s.repeat ?? 1), 0);
      expect(min, t.id).toBeLessThanOrEqual(t.target_sec[1]);
      expect(max, t.id).toBeGreaterThanOrEqual(t.target_sec[0]);
    }
  });
});

describe("Ghép cảnh quay & dựng", () => {
  const pool = [shot("f1", ["nha-may", "toan-canh"]), shot("f2", ["day-chuyen", "nha-may"]), shot("f3", ["day-chuyen", "cong-doan"]), shot("f4", ["boc-vo", "cong-doan"]),
    shot("p1", ["ky-thuat-vien", "con-nguoi"]), { ...shot("x1", ["nha-may", "toan-canh"], 99), rights: "needs_review" }, { ...shot("x2", ["nha-may"], 99), approved: false }];
  it("không dùng tư liệu chưa có quyền/chưa duyệt; mỗi cảnh một shot khác nhau", () => {
    const picks = pickShots([["nha-may", "toan-canh"], ["day-chuyen", "nha-may", "cong-doan"], ["day-chuyen", "nha-may", "cong-doan"], ["ky-thuat-vien"], []], pool, { productCodes: [] });
    expect(picks.map((p) => p?.shot_id ?? null)).toEqual(["s-f1", "s-f2", "s-f3", "s-p1", null]);
  });
  it("A/B: biến thể B đổi hook, cùng dữ kiện; storyboard dựng được, có logo, phụ đề, sfx", () => {
    const a = assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "9:16", shots: pool });
    const b = assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "9:16", variant: "B", shots: pool });
    expect(a.shortage).toEqual([]);
    expect(b.storyboard.beats[0].vars.line).toBe("Cáp tín hiệu chống cháy KAVIX");
    expect(b.storyboard.beats.slice(1).map((x) => x.vars)).toEqual(a.storyboard.beats.slice(1).map((x) => x.vars));
    expect(specHashOf(a.storyboard)).not.toBe(specHashOf(b.storyboard));
    const sb = { ...a.storyboard, captions: wordTimes("Cáp chống cháy KAVIX sản xuất tại nhà máy BMT.", 0.25, 3) };
    const cp = compileProject(sb, loadKit());
    expect(cp.width).toBe(1080); expect(cp.height).toBe(1920);
    expect(cp.files["index.html"]).toContain('id="logo-bug"');
    expect(Object.keys(cp.files)).toEqual(expect.arrayContaining(["index.html", "compositions/card.html", "compositions/cta.html", "compositions/captions.html"]));
    expect(cp.needs.sfx).toEqual(expect.arrayContaining(["impact-bass-1", "chime"]));
    expect(cp.files["index.html"]).toContain("compositions/hook.html");
    expect(cp.files["index.html"]).not.toMatch(/https?:\/\//);
    expect(checkStoryboard(a.storyboard, FACTS, { contact: "kavix.vn" }).problems).toEqual([]);
  });
  it("v2: cảnh dài cắt 2 cảnh quay khác nhau, hook mở bằng cảnh 'đẩy vào'; khung hình duyệt sáng tạo map đúng cảnh", () => {
    const steps = ["Kéo dây đồng", "Bọc cách điện", "Xoắn lõi", "Bọc vỏ ngoài"];
    const fs: VideoScript = { title: "Nhà máy BMT", angle: "", alt_hooks: [], alt_ctas: [], beats: [
      { role: "hook", vars: { line: "Cáp báo cháy làm ra thế nào?", highlight: "XEM NGAY" }, voice: "Cáp báo cháy của anh được làm ra thế nào?", claim_codes: [] },
      ...steps.map((t, i) => ({ role: "step", vars: { num: `0${i + 1}`, title: t, note: "Giúp tín hiệu ổn định khi có sự cố" }, voice: `Công đoạn ${t.toLowerCase()} giúp tín hiệu báo cháy luôn ổn định`, claim_codes: [] as string[] })),
      { role: "cta", vars: { headline: "Cần cáp cho dự án?", cta: "Nhắn tin để nhận báo giá", contact: "kavix.vn" }, voice: "Nhắn tin để nhận báo giá.", claim_codes: [] }] };
    const pool8 = Array.from({ length: 10 }, (_, i) => shot(`c${i}`, ["cong-doan", "may-keo"]));
    const { storyboard: sb } = assembleStoryboard(TEMPLATES.factory, fs, { aspect: "9:16", shots: pool8 });
    const stepBeats = sb.beats.filter((b) => b.role === "step");
    expect(stepBeats.every((b) => b.duration >= 3.2 && b.media2 && b.cut_at && b.media2.shot_id !== b.media!.shot_id)).toBe(true);
    expect(sb.beats[0].scene).toBe("hook"); expect(sb.beats[0].media2).toBeUndefined();
    const ids = sb.beats.flatMap((b) => [b.media?.shot_id, b.media2?.shot_id]).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    const cp = compileProject(brandBoard(sb, "0965 639 719"), loadKit());
    expect(cp.files["index.html"]).toContain('id="m2-step-1"');
    expect(cp.files["index.html"]).toContain("scale: 1.25");
    expect(cp.needs.media.length).toBe(ids.length);
    expect(frameRole(sb, 0.6)).toBe("hook");
    expect(frameRole(sb, sb.beats[0].duration + 0.1)).toBe("step");
    expect(scriptInstructions(TEMPLATES.factory, { template_id: "factory", topic: "x" }, [], false)).toMatch(/3 giây đầu/);
  });
  it("thiếu cảnh quay thật → báo thiếu (không thay bằng hình giả)", () => {
    const r = assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "16:9", shots: [] });
    expect(r.shortage).toEqual(expect.arrayContaining(["hook", "capability", "people"]));
    expect(r.storyboard.beats.every((b) => !b.media)).toBe(true);
  });
  it("phụ đề: nhóm ≤ 6 từ, không chồng thời gian", () => {
    const g = groupWords(wordTimes("Cáp chống cháy KAVIX sản xuất tại nhà máy BMT, kiểm soát từng công đoạn trên dây chuyền.", 0.3, 5));
    expect(g.length).toBeGreaterThan(1);
    for (let i = 1; i < g.length; i++) expect(g[i].start).toBeGreaterThanOrEqual(g[i - 1].end);
    expect(g.every((x) => x.text.split(" ").length <= 6)).toBe(true);
  });
});

describe("QA video", () => {
  const sb = brandBoard(assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "9:16", shots: [shot("f1", ["nha-may"]), shot("f2", ["day-chuyen"]), shot("f3", ["cong-doan"]), shot("f4", ["day-chuyen"]), shot("p1", ["ky-thuat-vien"])] }).storyboard, "0965 639 719");
  const ctx = { template: TEMPLATES.brand, unverifiedNumbers: [], contentFails: [], rightsProblems: [], missingClaims: [], realShots: 5 };
  const withVoice = { ...sb, music: { path: "assets/audio/kmc-bed-1.mp3", bed: "kmc-bed-1", volume: 0.12 }, voice: { path: "assets/audio/voice.mp3", volume: 1 }, captions: wordTimes("Cáp chống cháy KAVIX sản xuất tại nhà máy BMT trong nước.", 0.3, 20) };
  it("video đủ chuẩn ≥ 90", () => {
    const r = scoreVideo(withVoice, METRICS({ probe: { ...METRICS().probe, duration: 30 } }), ctx);
    expect(r.blockers).toEqual([]); expect(r.score).toBeGreaterThanOrEqual(90); expect(r.pass).toBe(true);
  });
  it("sai độ phân giải / số chưa xác minh / tư liệu không quyền → trượt dù điểm cao", () => {
    expect(scoreVideo(withVoice, METRICS({ probe: { ...METRICS().probe, width: 720, height: 1280 } }), ctx).pass).toBe(false);
    expect(scoreVideo(withVoice, METRICS(), { ...ctx, unverifiedNumbers: ["950"] }).pass).toBe(false);
    expect(scoreVideo(withVoice, METRICS(), { ...ctx, rightsProblems: ["nhạc"] }).pass).toBe(false);
  });
  it("video câm (chưa có giọng đọc/nhạc) không đạt 90", () => {
    expect(scoreVideo(sb, METRICS({ loudness: null }), ctx).score).toBeLessThan(90);
  });
  it("giọng đọc do worker báo (metrics.voice) được QA tính, lỗi giọng hiện lý do", () => {
    const music = { ...sb, music: withVoice.music };
    const base = scoreVideo(music, METRICS(), ctx);
    const ok = scoreVideo(music, METRICS({ voice: { ok: true, chars: 300, words: 60 } }), ctx);
    expect(ok.items.find((i) => i.key === "voice")!.got).toBe(3);
    expect(ok.score).toBeGreaterThan(base.score);
    const bad = scoreVideo(music, METRICS({ voice: { ok: false, chars: 0, words: 0, note: "Google TTS 400" } }), ctx);
    expect(bad.items.find((i) => i.key === "voice")!.note).toContain("Google TTS 400");
  });
});

describe("Không nền tối, luôn có nhạc (CEO 18/12)", () => {
  it("cảnh thiếu cảnh quay đúng thẻ → lấy cảnh quay thật khác; QA chặn cảnh không hình", () => {
    const pool = [shot("g1", ["nha-may", "toan-canh"]), shot("g2", ["cuon-cap"])];
    const { storyboard: sb, shortage } = assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "16:9", shots: pool });
    expect(sb.beats.filter((b) => b.scene !== "cta").every((b) => b.media)).toBe(true);
    expect(shortage.length).toBeGreaterThan(0);
    const ctx = { template: TEMPLATES.brand, unverifiedNumbers: [], contentFails: [], rightsProblems: [], missingClaims: [], realShots: 5 };
    const dark = { ...brandBoard(sb, "0965 639 719"), beats: sb.beats.map((b, i) => (i === 1 ? { ...b, media: undefined, media2: undefined } : b)) };
    const r = scoreVideo(dark, METRICS(), ctx);
    expect(r.pass).toBe(false); expect(r.blockers.join(" ")).toMatch(/Cảnh nền tối/);
  });
  it("không nhạc nền → QA chặn; nhạc mặc định kmc-bed chép từ bộ dựng", () => {
    const sb = brandBoard(assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "16:9", shots: [shot("g1", ["nha-may"])] }).storyboard, "0965 639 719");
    const ctx = { template: TEMPLATES.brand, unverifiedNumbers: [], contentFails: [], rightsProblems: [], missingClaims: [], realShots: 5 };
    expect(scoreVideo(sb, METRICS(), ctx).blockers.join(" ")).toMatch(/nhạc nền/);
    const withBed = { ...sb, music: { path: "assets/audio/kmc-bed-3.mp3", bed: "kmc-bed-3", volume: 0.12 } };
    expect(scoreVideo(withBed, METRICS(), ctx).items.find((i) => i.key === "voice")?.blocking).toBe(false);
    expect(compileProject(withBed, loadKit()).needs.audio).toContain("assets/audio/kmc-bed-3.mp3");
  });
});

describe("Khung hình (CEO 18/12: clip ngang trong video dọc bị cắt mất hình)", () => {
  const wide = (id: string, tags: string[], extra: Partial<ShotCandidate> = {}): ShotCandidate => ({ ...shot(id, tags), src_w: 1080, src_h: 608, ...extra });
  it("ưu tiên cảnh cùng hướng khung, bỏ cảnh có chữ in sẵn", () => {
    const pool = [wide("w1", ["nha-may"], { quality: 95 }), { ...shot("v1", ["nha-may"], 80), src_w: 1080, src_h: 1920 }, { ...shot("t1", ["nha-may"], 100), burned_text: true }];
    expect(pickShots([["nha-may"]], pool, { productCodes: [], frame: { width: 1080, height: 1920 } })[0]?.shot_id).toBe("s-v1");
    expect(pickShots([["nha-may"]], pool, { productCodes: [], frame: { width: 1920, height: 1080 } })[0]?.shot_id).toBe("s-w1");
    expect(pickShots([["nha-may"]], [pool[2]], { productCodes: [] })[0]).toBeNull();
  });
  it("clip ngang trong khung 9:16 → nền mờ + hình nguyên vẹn; QA chặn nếu cắt cover", () => {
    const pool = [wide("w1", ["nha-may"]), wide("w2", ["day-chuyen"]), wide("w3", ["cong-doan"]), wide("w4", ["day-chuyen"]), wide("p1", ["ky-thuat-vien"])];
    const s9 = brandBoard(assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "9:16", shots: pool }).storyboard, "0965 639 719");
    const ms = s9.beats.flatMap((b) => [b.media, b.media2]).filter(Boolean);
    expect(ms.length).toBeGreaterThan(0);
    expect(ms.every((m) => m!.fit === "blur" && m!.src_w === 1080)).toBe(true);
    const html = compileProject(s9, loadKit()).files["index.html"];
    expect(html).toContain(`id="m-${s9.beats[0].id}-bg"`);
    expect(html).toContain("object-fit:contain");
    const ctx = { template: TEMPLATES.brand, unverifiedNumbers: [], contentFails: [], rightsProblems: [], missingClaims: [], realShots: 5 };
    expect(scoreVideo(s9, METRICS(), ctx).items.find((i) => i.key === "framing")?.got).toBe(2);
    const forced = { ...s9, beats: s9.beats.map((b) => (b.media ? { ...b, media: { ...b.media, fit: "cover" as const } } : b)) };
    const r = scoreVideo(forced, METRICS(), ctx);
    expect(r.pass).toBe(false); expect(r.blockers.join(" ")).toMatch(/cắt mất 68% hình/);
    const s16 = assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "16:9", shots: pool }).storyboard;
    expect(s16.beats.filter((b) => b.media).every((b) => b.media!.fit === "cover")).toBe(true);
  });
});

describe("URL ký cho worker", () => {
  const tok = "t".repeat(40);
  it("đúng chữ ký, hết hạn, sửa đường dẫn/quyền", () => {
    const g = new URL("http://w" + signGet(tok, "renders/a.mp4", 60, 1_800_000_000_000));
    expect(verify(tok, "get", "renders/a.mp4", g.searchParams.get("exp")!, g.searchParams.get("sig")!, 1_800_000_000_000)).toBe(true);
    expect(verify(tok, "get", "renders/b.mp4", g.searchParams.get("exp")!, g.searchParams.get("sig")!, 1_800_000_000_000)).toBe(false);
    expect(verify(tok, "get", "renders/a.mp4", g.searchParams.get("exp")!, g.searchParams.get("sig")!, 1_800_000_100_000)).toBe(false);
    const u = new URL("http://w" + signUpload(tok, { rights: "needs_review", approved: false, tags: [], product_codes: [], source: "upload", uploaded_by: "u" }, 60, 1_800_000_000_000));
    const forged = Buffer.from(JSON.stringify({ rights: "owned", approved: true })).toString("base64url");
    expect(verify(tok, "put", forged, u.searchParams.get("exp")!, u.searchParams.get("sig")!, 1_800_000_000_000)).toBe(false);
  });
});

// ---------------------------------------------------------------- luồng DB
let org: string, ceo: string;
const ctxW = () => ({ orgId: org, actor: "agent:A01", role: "kmc_worker" as const });
const hex = (n: number) => n.toString(16).padStart(64, "0");

async function addAsset(n: number, tags: string[], rights = "owned", approved = true) {
  const a = await workerAction(org, "asset", { kind: "image", title: `anh-${n}.jpg`, sha256: hex(n), mime_type: "image/jpeg", size_bytes: 1000, storage_path: `media/${hex(n)}.jpg`, source: "upload", rights, approved, tags }) as { id: string; analyze_job: string };
  const claim = await workerAction(org, "claim", { worker: "test", kinds: ["analyze"] }) as { job: { id: string } };
  await workerAction(org, "analysis", { job_id: claim.job.id, analyzer_version: 1, probe: { width: 1600, height: 1200, duration: 0 }, shots: [{ idx: 0, t_start: 0, t_end: 0, quality: 90, usable: true, metrics: { burned_text: false } }] });
  return a.id;
}

describe("Luồng đầy đủ trên DB", () => {
  beforeAll(async () => {
    org = await resetDb();
    ceo = await makeUser(org, "ceo-video@test.vn", "ceo");
    await asDefiner(async (c) => {
      await c.query("insert into kmc.mes_products (org_id, code, brand, spec_version, spec_status, released_at, spec, source_ref) values ($1,$2,'KAVIX',1,'RELEASED',now(),$3,'test')", [org, MES.code, JSON.stringify(MES.spec)]);
      await c.query("insert into kmc.claims (org_id, code, claim_type, statement, evidence_ref, status, submitted_by, reviewer_id, reviewed_at) values ($1,'CLM-TEST-IEC','test_result',$2,'phiếu test','approved','test',$3,now())", [org, FACTS[0].statement, ceo]);
      // Migration chèn cài đặt cho tổ chức đã có (prod); DB thử tạo tổ chức sau migration nên chèn ở đây.
      await c.query("insert into kmc.org_settings (org_id, key, value, status, updated_by) values ($1,'video_studio','{\"daily_max_videos\": 3, \"cta_contact\": \"kavix.vn\", \"hotline\": \"0965 639 719\"}','draft','test')", [org]);
    });
  });
  afterAll(async () => { await closePool(); });

  it("tư liệu: phân tích một lần (cache theo sha256), tải lại cùng tệp không tạo mới", async () => {
    const id = await addAsset(1, ["nha-may", "toan-canh"]);
    const again = await workerAction(org, "asset", { kind: "image", title: "trùng.jpg", sha256: hex(1), mime_type: "image/jpeg", size_bytes: 1000, storage_path: `media/${hex(1)}.jpg`, source: "upload" }) as { id: string; created: boolean; analyze_job: string | null };
    expect(again).toMatchObject({ id, created: false, analyze_job: null });
    const a = await withOrg(ctxW(), async (c) => (await c.query("select status, analysis_version, analyzed_sha256 = sha256 ok from kmc.media_assets where id = $1", [id])).rows[0]);
    expect(a).toEqual({ status: "ready", analysis_version: 1, ok: true });
    for (const [n, t] of [[2, ["day-chuyen", "nha-may"]], [3, ["cong-doan", "day-chuyen"]], [4, ["boc-vo", "cong-doan"]], [5, ["ky-thuat-vien", "con-nguoi"]]] as [number, string[]][]) await addAsset(n, t);
  });

  it("số liệu chưa duyệt → không tạo video, không tạo việc render", async () => {
    const s = brandScript(); s.beats[1].vars.sub = "Chịu lửa 950 °C";
    const r = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "auto", script: s }));
    expect(r.status).toBe("blocked");
    expect(r.problems.join(" ")).toMatch(/950/);
    expect(Number((await withOrg(ctxW(), (c) => c.query("select count(*) n from kmc.video_jobs where kind = 'render'"))).rows[0].n)).toBe(0);
  });

  it("tạo → render → QA → CEO duyệt → bản xuất đăng tay (không gọi Facebook)", async () => {
    const r = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "auto", script: brandScript(), aspects: ["9:16", "16:9"], variants: 2 }));
    expect(r.problems).toEqual([]);
    expect(r.status).toBe("queued");
    expect(r.jobs!.length).toBe(4);
    // gọi lại cùng việc (worker/agent thử lại) không tạo việc trùng cho cùng phiên bản
    for (let i = 0; i < 4; i++) {
      const got = await workerAction(org, "claim", { worker: "test", kinds: ["render"] }) as { job: { id: string; storyboard: { aspect: "9:16" | "16:9" } }; media: { project_path: string }[] };
      expect(got.media.length).toBeGreaterThanOrEqual(4);
      const [w, h] = got.job.storyboard.aspect === "9:16" ? [1080, 1920] : [1920, 1080];
      const hb = await workerAction(org, "heartbeat", { job_id: got.job.id, progress: { step: "render" } }) as { ok: boolean };
      expect(hb.ok).toBe(true);
      await workerAction(org, "complete", { job_id: got.job.id, output_path: `renders/x${i}.mp4`, output_sha256: hex(100 + i), output_bytes: 5_000_000, metrics: METRICS({ probe: { ...METRICS().probe, width: w, height: h, duration: 21 } }) });
    }
    const jobs = (await withOrg(ctxW(), (c) => c.query("select qa_score, qa from kmc.video_jobs where content_item_id = $1", [r.item_id]))).rows;
    // Chưa có giọng đọc → video không đạt 90 → không gửi CEO (đúng quy định "không đạt QA thì không trình duyệt")
    expect(jobs.every((j) => j.qa_score < 90 || j.qa.pass)).toBe(true);
    const ap = (await withOrg(ctxW(), (c) => c.query("select id, artifact_hash, scope from kmc.approvals where target_id = $1", [r.item_id]))).rows;
    const qa = (await withOrg(ctxW(), (c) => c.query("select verdict from kmc.qa_checks where artifact_ref = $1 and artifact_type = 'video_render'", [r.version_id]))).rows[0];
    if (jobs.every((j) => j.qa.pass)) {
      expect(qa.verdict).toBe("pass");
      expect(ap.length).toBe(1);
      await withOrg({ orgId: org, actor: `user:${ceo}`, role: "kmc_web" }, (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap[0].id, "approved", "", ap[0].artifact_hash));
      const pubs = (await withOrg(ctxW(), (c) => c.query("select environment, status from kmc.publications where content_item_id = $1", [r.item_id]))).rows;
      expect(pubs.length).toBe(4);
      expect(pubs.every((p) => p.environment === "manual_export" && p.status === "approved")).toBe(true);
    } else {
      expect(qa.verdict).toBe("fail");
      expect(ap.length).toBe(0);
    }
  });

  it("video có giọng đọc + phụ đề đạt QA → tự gửi CEO duyệt; duyệt → bản xuất, không gọi Facebook", async () => {
    const r = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "creative", storyboards: [{
      ...assembleStoryboard(TEMPLATES.brand, brandScript({ title: "Bản có lời" }), { aspect: "9:16", shots: [] }).storyboard, beats: [] }] }));
    expect(r.status).toBe("blocked"); // storyboard rỗng → sai cấu trúc
    // Storyboard Creative Mode hợp lệ, có lời + phụ đề (worker tạo khi có FPT.AI)
    const pool = await withOrg(ctxW(), async (c) => (await import("@/video/store")).loadShotPool(c));
    const other = brandScript({ title: "Bản có lời" });
    other.beats = other.beats.map((b, i) => ({ ...b, vars: Object.fromEntries(Object.entries(b.vars).map(([k, v]) => [k, `${["Xưởng", "Máy", "Lớp", "Người", "Liên hệ"][i]} ${v}`.slice(0, 36)])), voice: b.voice ? `Phần ${["một", "hai", "ba", "bốn"][i]}: ${b.voice}` : "" }));
    const base = assembleStoryboard(TEMPLATES.brand, other, { aspect: "9:16", shots: pool }).storyboard;
    const sb = { ...base, voice: { path: "assets/audio/voice.mp3", volume: 1 }, captions: wordTimes(base.beats.map((b) => b.voice).join(" "), 0.3, 18) };
    const r2 = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "creative", storyboards: [sb] }));
    expect(r2.problems).toEqual([]);
    const got = await workerAction(org, "claim", { worker: "test", kinds: ["render"] }) as { job: { id: string } };
    const qa = await workerAction(org, "complete", { job_id: got.job.id, output_path: "renders/voice.mp4", output_sha256: hex(200), output_bytes: 6_000_000, cost_vnd: 0, metrics: METRICS({ probe: { ...METRICS().probe, duration: 21 } }) }) as { score: number; pass: boolean };
    expect(qa.pass).toBe(true);
    const ap = (await withOrg(ctxW(), (c) => c.query("select id, artifact_hash, scope from kmc.approvals where target_id = $1", [r2.item_id]))).rows;
    expect(ap.length).toBe(1);
    expect(ap[0].scope.kind).toBe("video");
    await withOrg({ orgId: org, actor: `user:${ceo}`, role: "kmc_web" }, (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap[0].id, "approved", "", ap[0].artifact_hash));
    const pubs = (await withOrg(ctxW(), (c) => c.query("select environment, status, channel from kmc.publications where content_item_id = $1", [r2.item_id]))).rows;
    expect(pubs).toEqual([{ environment: "manual_export", status: "approved", channel: "facebook" }]);
    // Kết quả đã duyệt không sửa được
    await expect(asDefiner((c) => c.query("update kmc.video_jobs set output_sha256 = $2 where id = $1", [got.job.id, hex(201)]))).rejects.toThrow(/VIDEO_JOB_IMMUTABLE/);
  });

  it("CEO 15/12: bật đăng Fanpage → duyệt xếp outbox đăng bản điểm cao nhất; hotline + cảnh kết có trong storyboard", async () => {
    await asDefiner((c) => c.query("update kmc.org_settings set value = value || '{\"publish_facebook\": true, \"daily_max_videos\": 10}' where key = 'video_studio'"));
    const fbScript = { ...brandScript({ title: "Đăng Fanpage" }), caption: "Cáp KAVIX sản xuất tại nhà máy BMT." };
    fbScript.beats = fbScript.beats.map((b, i) => ({ ...b, vars: Object.fromEntries(Object.entries(b.vars).map(([k, v]) => [k, `${["Fanpage", "Dây", "Ca", "Đội", "Gọi"][i] ?? ""} ${v}`.slice(0, 36)])) }));
    const r = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "auto", aspects: ["9:16"], script: fbScript }));
    expect(r.problems).toEqual([]);
    expect(r.status).toBe("queued");
    const job = await workerAction(org, "claim", { worker: "test", kinds: ["render"] }) as { job: { id: string; storyboard: Storyboard } };
    expect(job.job.storyboard.hotline).toBe("0965 639 719");
    expect(job.job.storyboard.beats.find((b) => b.scene === "cta")!.vars.contact).toContain("0965 639 719");
    const base = job.job.storyboard;
    await asDefiner((c) => c.query("update kmc.video_jobs set storyboard = $2 where id = $1", [job.job.id, JSON.stringify({ ...base, voice: { path: "assets/audio/voice.mp3", volume: 1 }, captions: wordTimes(base.beats.map((b) => b.voice).join(" ") || "Cáp KAVIX nhà máy BMT", 0.3, 18) })]));
    const qa = await workerAction(org, "complete", { job_id: job.job.id, output_path: "renders/fb.mp4", output_sha256: hex(300), output_bytes: 6_000_000, cost_vnd: 0, metrics: METRICS({ probe: { ...METRICS().probe, duration: 21 } }) }) as { pass: boolean; blockers: string[] };
    expect(qa.blockers).toEqual([]);
    const ap = (await withOrg(ctxW(), (c) => c.query("select id, artifact_hash from kmc.approvals where target_id = $1", [r.item_id]))).rows[0];
    await withOrg({ orgId: org, actor: `user:${ceo}`, role: "kmc_web" }, (c) => decideApproval(c, { userId: ceo, role: "ceo", orgId: org }, ap.id, "approved", "", ap.artifact_hash));
    const ob = (await withOrg(ctxW(), (c) => c.query("select action_type, status, payload, scope from kmc.outbox where target_id = $1", [r.item_id]))).rows;
    expect(ob).toMatchObject([{ action_type: "publish_social", status: "pending", payload: { kind: "video", job_id: job.job.id, sha256: hex(300) }, scope: { channel: "social", env: "production" } }]);
    const pubs = (await withOrg(ctxW(), (c) => c.query("select environment, status from kmc.publications where content_item_id = $1 order by environment", [r.item_id]))).rows;
    expect(pubs).toEqual([{ environment: "manual_export", status: "approved" }, { environment: "production", status: "scheduled" }]);
    const v = (await withOrg(ctxW(), (c) => c.query("select meta->'video'->>'caption' cap from kmc.content_versions where content_item_id = $1", [r.item_id]))).rows[0];
    expect(v.cap).toContain("📞 Hotline/Zalo: 0965 639 719");
    await asDefiner((c) => c.query("update kmc.org_settings set value = value || '{\"publish_facebook\": false, \"daily_max_videos\": 3}' where key = 'video_studio'"));
  });

  it("v2: nhạc nền có quyền từ Thư viện; A14 chấm hấp dẫn < 5 → bản đó không trình duyệt", async () => {
    await asDefiner((c) => c.query("update kmc.org_settings set value = value || '{\"daily_max_videos\": 10}' where key = 'video_studio'"));
    // Nhạc chưa duyệt/không quyền → không dùng; nhạc owned + duyệt + thẻ nhac-nen → dùng
    await workerAction(org, "asset", { kind: "audio", title: "nhac-chua-duyet.mp3", sha256: hex(901), mime_type: "audio/mpeg", size_bytes: 1000, storage_path: `media/${hex(901)}.mp3`, source: "upload", tags: ["nhac-nen"] });
    const m = await workerAction(org, "asset", { kind: "audio", title: "nhac-nen.mp3", sha256: hex(902), mime_type: "audio/mpeg", size_bytes: 1000, storage_path: `media/${hex(902)}.mp3`, source: "upload", rights: "licensed", approved: true, tags: ["nhac-nen"] }) as { id: string; analyze_job: string | null };
    expect(m.analyze_job).toBeNull();
    const sc = brandScript({ title: "Bản có nhạc" });
    const words = ["Âm thanh mới", "Băng chuyền sáng", "Cuộn đồng đỏ", "Dàn máy đùn", "Ê kíp ca đêm", "Gọi ngay hôm nay", "Hồ sơ đầy đủ", "Kho hàng sẵn"];
    let w = 0;
    sc.beats = sc.beats.map((b) => ({ ...b, voice: b.voice ? `${words[(w + 3) % words.length]} vận hành êm.` : "", vars: Object.fromEntries(Object.entries(b.vars).map(([k, v]) => [k, k === "contact" || k === "cta" ? v : `${words[w++ % words.length]}`.slice(0, 24)])) }));
    const r = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "auto", aspects: ["9:16"], script: sc }));
    expect(r.problems).toEqual([]);
    expect(r.status).toBe("queued");
    const job = await workerAction(org, "claim", { worker: "test", kinds: ["render"] }) as { job: { id: string; storyboard: Storyboard }; media: { asset_id: string; project_path: string }[] };
    expect(job.job.storyboard.music).toMatchObject({ asset_id: m.id, volume: 0.15 });
    expect(job.media.find((x) => x.asset_id === m.id)?.project_path).toBe(job.job.storyboard.music!.path);
    const { completeRender } = await import("@/video/store");
    const qa = await withOrg(ctxW(), (c) => completeRender(c, job.job.id, { output_path: "renders/nhac.mp4", output_sha256: hex(903), output_bytes: 6_000_000,
      metrics: METRICS({ probe: { ...METRICS().probe, duration: 21 } }), creative: { status: "scored", hook: 2, visual_match: 4, pacing: 3, polish: 5, overall: 3, summary: "Mở đầu nhạt", fixes: ["Hook dùng cảnh đốt thử"] } }));
    expect(qa.pass).toBe(false);
    expect(qa.blockers.join(" ")).toMatch(/hấp dẫn 3\/10/);
    const ap = (await withOrg(ctxW(), (c) => c.query("select id from kmc.approvals where target_id = $1", [r.item_id]))).rows;
    expect(ap).toEqual([]);
    await asDefiner((c) => c.query("update kmc.media_assets set approved = false where id = $1", [m.id]));
  });

  it("cảnh quay chưa được AI kiểm chữ in sẵn → không dùng (fail closed)", async () => {
    const id = await workerAction(org, "asset", { kind: "image", title: "chua-kiem.jpg", sha256: hex(950), mime_type: "image/jpeg", size_bytes: 1000, storage_path: `media/${hex(950)}.jpg`, source: "upload", rights: "owned", approved: true, tags: ["nha-may"] }) as { id: string };
    const claim = await workerAction(org, "claim", { worker: "test", kinds: ["analyze"] }) as { job: { id: string } };
    await workerAction(org, "analysis", { job_id: claim.job.id, analyzer_version: 1, probe: { width: 1600, height: 1200, duration: 0 }, shots: [{ idx: 0, t_start: 0, t_end: 0, quality: 99, usable: true, metrics: {} }] });
    const pool = await withOrg(ctxW(), async (c) => (await import("@/video/store")).loadShotPool(c));
    const mine = pool.find((p) => p.asset_id === id.id)!;
    expect(mine.burned_text).toBe(true);
    expect(pickShots([["nha-may"]], [mine], { productCodes: [] })[0]).toBeNull();
    await asDefiner((c) => c.query("update kmc.media_assets set approved = false where id = $1", [id.id]));
  });

  it("chưa cài hotline → không dựng video; lịch tự động giao A01 đúng 1 video/ngày", async () => {
    await asDefiner((c) => c.query("update kmc.org_settings set value = value - 'hotline' where key = 'video_studio'"));
    const r = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "auto", script: brandScript({ title: "Không hotline" }) }));
    expect(r.problems.join(" ")).toMatch(/hotline/);
    await asDefiner((c) => c.query("update kmc.org_settings set value = value || '{\"hotline\": \"0965 639 719\", \"auto_mode\": true}' where key = 'video_studio'"));
    const { videoAutoTick, addBrief } = await import("@/video/auto");
    const tue9 = new Date("2026-12-15T02:00:00Z"); // thứ Ba 09:00 giờ VN
    await withOrg(ctxW(), (c) => addBrief(c, org, "agent:A01", { template_id: "brand", topic: "Năng lực nhà máy BMT tháng 12" }));
    expect(await withOrg(ctxW(), (c) => videoAutoTick(c, org, new Date("2026-12-15T00:30:00Z")))).toBe(0); // 07:30 chưa tới giờ
    expect(await withOrg(ctxW(), (c) => videoAutoTick(c, org, new Date("2026-12-16T02:00:00Z")))).toBe(0); // thứ Tư không có lịch
    expect(await withOrg(ctxW(), (c) => videoAutoTick(c, org, tue9))).toBe(1);
    expect(await withOrg(ctxW(), (c) => videoAutoTick(c, org, tue9))).toBe(0);
    const t = (await withOrg(ctxW(), (c) => c.query("select input_json from kmc.tasks where idempotency_key like 'video-auto:2026-12-15:%'"))).rows[0];
    expect(t.input_json).toMatchObject({ template_id: "brand", topic: "Năng lực nhà máy BMT tháng 12", variants: 2 });
    const plan = await withOrg(ctxW(), async (c) => (await import("@/video/auto")).loadPlan(c));
    expect(plan[0].status).toBe("created");
    await asDefiner((c) => c.query("update kmc.org_settings set value = value || '{\"auto_mode\": false}' where key = 'video_studio'"));
  });

  it("W30: kịch bản sai cấu trúc → A01 viết lại 1 lần kèm lỗi; lần 2 đúng thì không chặn vì kịch bản", async () => {
    const { a01Video } = await import("@/video/a01");
    const bad = brandScript({ title: "Sai role" }); bad.beats = [{ role: "specs", vars: {}, voice: "", claim_codes: [] }, ...bad.beats];
    const seen: Record<string, unknown>[] = [];
    const outs = [bad, brandScript({ title: "Đã sửa role" })];
    const h = { orgId: org, actor: "agent:A01", task: { id: null, input_json: { template_id: "brand", topic: "Năng lực nhà máy BMT" }, campaign_id: null },
      db: <T,>(fn: (c: never) => Promise<T>) => withOrg(ctxW(), fn as never),
      llm: async (a: { data: Record<string, unknown> }) => { seen.push(a.data); return { mode: seen.length === 1 ? "cache_hit" : "real", output: outs[seen.length - 1] }; } } as never;
    const r = await a01Video(h);
    expect(seen).toHaveLength(2);
    expect(String(seen[1].loi_lan_truoc_phai_sua)).toMatch(/Role lạ "specs"/);
    expect(r.summary).not.toMatch(/Role lạ/);
  });

  it("giới hạn video/ngày, dừng khẩn cấp", async () => {
    await asDefiner((c) => c.query("update kmc.org_settings set value = value || '{\"daily_max_videos\": 2}' where key = 'video_studio'"));
    const r = await withOrg(ctxW(), (c) => createVideo(c, org, "agent:A01", { template_id: "brand", mode: "auto", script: brandScript({ title: "Thứ ba" }) }));
    expect(r.status).toBe("blocked");
    expect(r.problems.join(" ")).toMatch(/Đã đủ 2 video hôm nay/);
    await asDefiner((c) => c.query("insert into kmc.control_flags (org_id, scope, active, reason, set_by) values ($1,'video',true,'thử', 'test') on conflict (org_id, scope) do update set active = true", [org]));
    await workerAction(org, "asset", { kind: "image", title: "moi.jpg", sha256: hex(9), mime_type: "image/jpeg", size_bytes: 10, storage_path: `media/${hex(9)}.jpg`, source: "upload" });
    expect(await workerAction(org, "claim", { worker: "test", kinds: ["analyze"] })).toEqual({ job: null });
  });
});

describe("Sửa video tự động 19/12", () => {
  it("không chạy phụ đề trên cảnh bảng thông số (tránh content_overlap khung 1:1)", () => {
    const base = assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "1:1", shots: [shot("f1", ["nha-may"]), shot("f2", ["day-chuyen"])] }).storyboard;
    const sb: Storyboard = { ...base, beats: [
      { ...base.beats[0], id: "a", scene: "card", duration: 3 },
      { ...base.beats[0], id: "s", role: "specs", scene: "specs", vars: { heading: "Thông số", rows: JSON.stringify([["Số lõi", "6"]]), source: "MES" }, duration: 4 },
    ], voice: { path: "assets/audio/voice.mp3", volume: 1 }, captions: [...wordTimes("một hai ba", 0.3, 2), ...wordTimes("bảng dưới đây", 3.3, 3)] };
    const html = compileProject(sb, loadKit()).files["compositions/captions.html"];
    expect(html).toContain("một");
    expect(html).not.toContain("đây");
  });
  it("A14 chấm với trần đầu ra nhỏ để ước tính nằm trong 800 đ", async () => {
    const { REVIEW_MAX_TOKENS } = await import("@/video/review");
    // gpt-6.2-sol: 2 USD/1M vào, 10 USD/1M ra, 26.500 đ/USD; 3 ảnh × 1.600 + ~1.500 token chữ
    const est = ((3 * 1600 + 1500) * 2 + REVIEW_MAX_TOKENS * 10) / 1e6 * 26500;
    expect(est).toBeLessThan(800);
  });
});

describe("Lời đầy đủ (CEO 18/12: làm lại, có lời đầy đủ)", () => {
  it("cảnh AI bỏ trống lời được đọc chữ trên hình, mọi cảnh đều có lời", () => {
    const { storyboard } = assembleStoryboard(TEMPLATES.brand, brandScript(), { aspect: "9:16", variant: "B", shots: [shot("f1", ["nha-may"])] });
    expect(storyboard.beats.every((b) => b.voice.trim().length > 0)).toBe(true);
    expect(storyboard.beats.find((b) => b.scene === "cta")!.voice).toContain("Cáp chống cháy KAVIX");
  });
});
