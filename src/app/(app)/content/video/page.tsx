import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { PageHead, Empty, When, Flash } from "@/components/ui";
import { TEMPLATES, SHOT_TAGS } from "@/video/templates";
import { videoSettings } from "@/video/store";
import { loadPlan } from "@/video/auto";
import { signGet } from "@/video/sign";
import VideoUpload from "@/components/VideoUpload";
import { createVideoAction, reviewAssetAction, reanalyzeAssetAction } from "@/app/actions/video";

const RIGHTS: Record<string, string> = { owned: "Của Kavix/BMT", licensed: "Có giấy phép", needs_review: "Chờ xác nhận quyền", ai_generated: "AI tạo", forbidden: "Không được dùng" };
const JOB: Record<string, string> = { queued: "Chờ", running: "Đang làm", succeeded: "Xong", failed: "Lỗi", cancelled: "Đã hủy" };

/** AI Video Studio (CEO 14/12/2026): Thư viện tư liệu thật + giao A01 làm video + xem kết quả QA. Duyệt đăng ở trang Phê duyệt. */
export default async function VideoStudioPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("content.read");
  const edit = can(u.role, "content.edit");
  const d = await db(u, async (c) => ({
    s: await videoSettings(c),
    plan: (await loadPlan(c)).filter((b) => b.status === "planned").slice(0, 10),
    worker: (await c.query("select value->>'worker_public_url' url from kmc.org_settings where key = 'video_studio'")).rows[0]?.url as string | null,
    assets: (await c.query(`select a.id, a.kind, a.title, a.status, a.rights, a.approved, a.tags, a.product_codes, a.summary, a.duration_s, a.width, a.height, a.error, a.created_at,
        (select count(*) from kmc.media_shots s where s.asset_id = a.id and s.analysis_version = a.analysis_version and s.usable)::int shots,
        (select thumb_path from kmc.media_shots s where s.asset_id = a.id and s.analysis_version = a.analysis_version order by quality desc limit 1) thumb
      from kmc.media_assets a where a.status <> 'archived' order by a.created_at desc limit 60`)).rows,
    jobs: (await c.query(`select j.id, j.content_item_id, i.title, i.status item_status, j.aspect, j.variant, j.status, j.qa_score, j.qa, j.error, j.cost_vnd, j.render_ms, j.output_path, j.thumb_path, j.created_at
      from kmc.video_jobs j join kmc.content_items i on i.id = j.content_item_id where j.kind = 'render' order by j.created_at desc limit 40`)).rows,
  }));
  const token = process.env.VIDEO_WORKER_TOKEN ?? "";
  const base = d.worker && token.length >= 32 ? d.worker.replace(/\/$/, "") : null;
  const url = (rel: string | null) => (base && rel ? base + signGet(token, rel) : null);
  return (
    <>
      <PageHead title="AI Video Studio" sub="Video marketing dựng từ cảnh quay thật của nhà máy BMT và sản phẩm KAVIX. Số liệu chỉ lấy từ claim đã duyệt và MES. Mọi video qua QA ≥ 90 điểm rồi CEO duyệt mới được đăng.">
        <Link className="btn small" href="/content">← Content Studio</Link>
      </PageHead>

      <Flash sp={sp} />
      <section className="card">
        <h2>Trạng thái</h2>
        <ul className="list">
          <li>Video Worker (VPS): {base ? "đã cấu hình" : "chưa mở HTTPS (chạy deploy/video/enable-https.sh trên VPS)"}</li>
          <li>Giọng đọc tiếng Việt (FPT.AI): {d.s.tts === "fpt" ? "bật" : "tắt — video không lời, chữ trên hình thay phụ đề"}</li>
          <li>Hotline trên video (dưới logo góc trên phải + cảnh kết): {d.s.hotline ?? "chưa cài — không dựng được video"}</li>
          <li>Tự làm video: {d.s.auto_mode ? `bật — ${d.s.auto_days.map((x) => (x === 0 ? "CN" : `T${x + 1}`)).join(", ")} từ ${d.s.auto_hour}:00, theo kế hoạch A01 (${d.plan.length} đề bài chờ), hết đề bài thì xoay vòng template đủ cảnh quay` : "tắt"}</li>
          <li>Đăng Fanpage sau khi CEO duyệt: {d.s.publish_facebook ? "tự đăng bản điểm QA cao nhất" : "tắt — tải về đăng tay"}</li>
          {d.plan.map((b) => <li key={b.id} className="muted">Kế hoạch: {TEMPLATES[b.template_id]?.name ?? b.template_id} · {b.topic}{b.date ? ` · ${b.date}` : ""}</li>)}
          <li>Tối đa {d.s.daily_max_videos} video/ngày · trần {d.s.max_cost_vnd_per_video.toLocaleString("vi-VN")} đ/video · QA tối thiểu {d.s.qa_min_score}/100 · chế độ tự động: {d.s.auto_mode ? "bật" : "tắt"}</li>
        </ul>
      </section>

      {edit && (
        <section className="card">
          <h2>Giao A01 làm video</h2>
          <form action={createVideoAction} className="form">
            <label>Loại video <select name="template_id">{Object.values(TEMPLATES).map((t) => <option key={t.id} value={t.id}>{t.name} ({t.target_sec.join("–")} s)</option>)}</select></label>
            <label>Chủ đề / thông điệp <textarea name="topic" required minLength={5} maxLength={400} rows={2} placeholder="VD: Cáp F120 chống cháy chống nhiễu cho hệ thống báo cháy chung cư" /></label>
            <label>Đối tượng <input name="audience" maxLength={200} placeholder="Nhà thầu PCCC, tư vấn thiết kế…" /></label>
            <label>Mã sản phẩm (MES) <input name="product_code" maxLength={40} placeholder="F120-KV075S2LZ" /></label>
            <fieldset><legend>Tỷ lệ khung hình</legend>
              {["9:16", "16:9", "1:1"].map((a) => <label key={a} className="inline"><input type="checkbox" name="aspects" value={a} defaultChecked={a === "9:16"} /> {a}</label>)}
            </fieldset>
            <label>Số biến thể A/B <select name="variants"><option value="1">1</option><option value="2">2</option><option value="3">3</option></select></label>
            <label>Kênh <select name="channel"><option value="facebook">Facebook/Reels</option><option value="tiktok">TikTok</option><option value="youtube">YouTube</option></select></label>
            <button className="btn">Giao việc</button>
          </form>
          <p className="muted">Creative Mode: A01 (Claude Code trên VPS) dùng công cụ video_template, video_tu_lieu, video_tao để thiết kế video riêng — cùng bộ kiểm số liệu, quyền tư liệu và QA.</p>
        </section>
      )}

      <section className="card">
        <h2>Video</h2>
        {!d.jobs.length ? <Empty>Chưa có video.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Video</th><th>Bản</th><th>Trạng thái</th><th className="num">QA</th><th>Vấn đề</th><th className="num">Chi phí</th><th className="num">Render</th><th>Tạo lúc</th></tr></thead>
            <tbody>{d.jobs.map((j) => (
              <tr key={j.id}>
                <td><Link href={`/content/${j.content_item_id}`}>{j.title}</Link> <span className="muted">({j.item_status})</span></td>
                <td>{j.aspect} · {j.variant}</td>
                <td>{JOB[j.status] ?? j.status}{j.output_path && url(j.output_path) && <> · <a href={url(j.output_path)!} target="_blank" rel="noopener noreferrer">xem</a></>}</td>
                <td className="num"><span className={`chip ${j.qa_score >= d.s.qa_min_score && !(j.qa?.blockers ?? []).length ? "ok" : j.qa_score ? "warn" : ""}`}>{j.qa_score ?? "—"}</span></td>
                <td>{[...(j.qa?.blockers ?? []), j.error].filter(Boolean).join("; ") || "—"}</td>
                <td className="num">{Number(j.cost_vnd).toLocaleString("vi-VN")} đ</td>
                <td className="num">{j.render_ms ? `${Math.round(j.render_ms / 1000)} s` : "—"}</td>
                <td><When d={j.created_at} /></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </section>

      <section className="card">
        <h2>Thư viện tư liệu</h2>
        {edit && <VideoUpload ready={!!base} />}
        <p className="muted">Chỉ tư liệu "Của Kavix/BMT" hoặc "Có giấy phép" và đã tick "dùng trong video" mới được đưa vào video. Thẻ chuẩn: {SHOT_TAGS.join(", ")}.</p>
        {!d.assets.length ? <Empty>Chưa có tư liệu.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Tư liệu</th><th>Phân tích</th><th>Quyền</th><th>Thẻ / mã SP</th>{edit && <th>Cập nhật</th>}</tr></thead>
            <tbody>{d.assets.map((a) => (
              <tr key={a.id}>
                <td>{url(a.thumb) ? <img src={url(a.thumb)!} alt="" width={96} style={{ verticalAlign: "middle", marginRight: 8 }} /> : null}{a.title}<div className="muted">{a.kind}{a.width ? ` · ${a.width}×${a.height}` : ""}{a.duration_s ? ` · ${Number(a.duration_s).toFixed(1)} s` : ""}</div></td>
                <td>{a.status === "ready" ? `${a.shots} cảnh dùng được` : a.status}{a.error ? <div className="muted">{a.error}</div> : null}{a.summary ? <div className="muted">{a.summary}</div> : null}</td>
                <td>{RIGHTS[a.rights] ?? a.rights}{a.approved ? " · dùng được" : ""}</td>
                <td>{(a.tags ?? []).length || (a.product_codes ?? []).length ? <strong>Đã khai báo</strong> : <span className="muted">Chưa khai báo</span>}
                  <div>{(a.tags ?? []).map((t: string) => (SHOT_TAGS as readonly string[]).includes(t) ? t : `${t} (ngoài chuẩn)`).join(", ")}</div>
                  <div className="muted">{(a.product_codes ?? []).join(", ")}</div></td>
                {edit && <td>
                  <form key={`${a.id}:${(a.tags ?? []).join(",")}:${(a.product_codes ?? []).join(",")}:${a.rights}:${a.approved}`} action={reviewAssetAction} className="form compact">
                    <input type="hidden" name="id" value={a.id} />
                    <select name="rights" defaultValue={a.rights}>{["owned", "licensed", "needs_review", "forbidden"].map((r) => <option key={r} value={r}>{RIGHTS[r]}</option>)}</select>
                    <label className="inline"><input type="checkbox" name="approved" defaultChecked={a.approved} /> dùng trong video</label>
                    <input name="tags" placeholder="thẻ, vd: day-chuyen, may-keo (gõ có dấu cũng được)" defaultValue={(a.tags ?? []).join(", ")} />
                    <input name="product_codes" placeholder="mã SP theo MES, vd F120-KV15S2LZ" defaultValue={(a.product_codes ?? []).join(", ")} />
                    <button className="btn small">Lưu</button>
                  </form>
                  <form action={reanalyzeAssetAction}><input type="hidden" name="id" value={a.id} /><button className="btn small ghost">Phân tích lại</button></form>
                </td>}
              </tr>))}</tbody>
          </table></div>
        )}
      </section>
    </>
  );
}
