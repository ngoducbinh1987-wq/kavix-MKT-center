/* Tab Tổng quan · Tạo ảnh · Chỉnh sửa (Creative Studio V4.3). */
import Link from "next/link";
import { db } from "@/lib/session";
import { Empty, When } from "@/components/ui";
import CreativeEditor from "@/components/CreativeEditor";
import { creativeSettings, FLAG_LABEL, FLAGS, agentModelLabel } from "@/creative/settings";
import { creativeKpis } from "@/creative/learning";
import { missingBrandResources } from "@/creative/brand";
import { imageProviderStatus, imageUsageToday } from "@/creative/providers";
import { skillsFor } from "@/creative/skills";
import { FORMATS, MODE_LABEL, CATEGORIES, CATEGORY_LABEL, type Mode } from "@/creative/types";
import { TEMPLATE_BY_ID } from "@/creative/templates";
import { STYLE_BY_ID } from "@/creative/styles";
import {
  createCreativeAction, variantsAction, submitReviewAction, saveDraftAction, saveToLibraryAction, useForContentAction,
  proposeBacklogAction, backlogJobAction, stageBatchAction, confirmBatchAction, runBatchAction,
} from "@/app/actions/creative";
import { one, thumb, vnd, NA, REVIEW, DECISION, Chip, Tile, type SP, type Perm, type U } from "./shared";

const CREATE_MODES: Mode[] = ["text_to_image", "product_studio", "ad_design", "infographic", "from_article"];
const CHANNELS: [string, string][] = [["facebook", "Facebook"], ["facebook_story", "Story/Reels"], ["zalo", "Zalo"], ["website", "Website"], ["ads", "Quảng cáo"], ["dealer", "Đại lý/NPP"]];

async function designerStatus(u: U) {
  return db(u, async (c) => {
    const s = await creativeSettings(c);
    const a13 = await agentModelLabel(c, "A13");
    const a14 = (await c.query("select enabled, provider, model from kmc.agent_configs where agent_id = 'A14' and is_current")).rows[0];
    // A13 không cần provider riêng: gateway đi theo tuyến bậc kmc.model_routes (cheap → strong). Hiển thị đúng model sẽ chạy.
    const designerAi = s.enabled && s.ai_editing && a13.enabled && !!a13.label;
    const reviewAi = s.enabled && s.gpt_review && a14?.enabled && a14?.provider === "openai";
    return {
      s, designer: designerAi ? `AI Designer A13 (${a13.label}) — trừ ngân sách ai:agent:A13:day` : `Quy tắc, 0 đ (${!s.enabled ? "Studio tắt" : !s.ai_editing ? "cờ AI Designer tắt" : !a13.enabled ? "A13 chưa bật" : "chưa có tuyến model cho A13"})`,
      reviewer: reviewAi ? `GPT Art Director (A14 ${a14.model ?? ""}) — trừ ngân sách ai:agent:A14:day` : `Chưa bật — ảnh chờ ở trạng thái "Chờ GPT" (${!s.gpt_review ? "cờ GPT kiểm duyệt tắt" : !a14?.enabled ? "A14 chưa bật" : "A14 chưa cấu hình"})`,
      image: imageProviderStatus(s, "generate", await imageUsageToday(c)),
    };
  });
}

export async function OverviewTab({ u, sp }: { u: U; sp: SP }) {
  const d = await db(u, async (c) => ({
    k: await creativeKpis(c),
    s: await creativeSettings(c),
    missing: await missingBrandResources(c),
    recent: (await c.query(`select id, title, source, category, origin, review_status, gpt_score, approved, width, height from kmc.media_assets where kind = 'image' and status <> 'archived' and (source in ('creative','ai','upload') or category is not null) order by created_at desc limit 12`)).rows,
    queue: (await c.query("select count(*)::int n from kmc.creative_docs where status in ('human_review_required','revision_required')")).rows[0].n as number,
    backlog: (await c.query("select count(*)::int n from kmc.creative_jobs where status in ('proposed','needs_confirmation','queued')")).rows[0].n as number,
  }));
  const k = d.k;
  const kpi = (label: string, v: number | string | null, src: string) => (
    <div className="kpi-card"><div className="label">{label}</div><div className={`value${v === null ? " na" : ""}`}>{v === null ? NA : v}</div><div className="src">{src}</div></div>
  );
  return (
    <>
      <form action="/creative" className="row card tight" role="search">
        <input type="hidden" name="tab" value="library" />
        <input name="q" defaultValue={one(sp.q)} placeholder='Tìm ảnh: "ảnh cáp F120 2x1.5 nền tối chưa đăng 30 ngày", "ảnh nhà máy thật"…' style={{ flex: 1, minWidth: 220 }} aria-label="Tìm ảnh" />
        <button className="btn primary">Tìm</button>
        <Link className="btn" href="/creative?tab=create">Tạo ảnh</Link>
      </form>
      <div className="grid kpi">
        {kpi("Ảnh đã tạo", k.created, "Studio (mọi phiên bản)")}
        {kpi("Đã duyệt", k.approved, "GPT ≥ 90 (+ người khi cần)")}
        {kpi("Chờ GPT", k.pending, "cờ GPT tắt/không gọi được")}
        {kpi("Cần người duyệt", k.human, "tab Kiểm duyệt")}
        {kpi("Điểm GPT trung bình", k.avg_gpt, "thang 100")}
        {kpi("Đạt ngay lần đầu", k.first_pass_rate === null ? null : `${k.first_pass_rate}%`, `${k.gpt_reviewed_docs} thiết kế đã chấm`)}
        {kpi("Thư viện đã duyệt", `${k.library_approved}/${k.library_total}`, "ảnh dùng được / tổng")}
        {kpi("Chi phí AI tháng này", vnd(k.cost_month_vnd), "A13 + A14 (sổ llm_calls)")}
        {kpi("Lead đủ chuẩn từ ảnh", k.qualified_leads_from_creative, "chưa nối dữ liệu lead ↔ ảnh")}
        {kpi("Việc trong backlog", d.backlog, "đề xuất/chờ xác nhận")}
      </div>
      <section className="card">
        <h2>Trạng thái</h2>
        <ul className="list">
          {FLAGS.map((f) => <li key={f} className="row between"><span>{FLAG_LABEL[f]}</span><span className={`chip ${d.s[f] ? "ok" : ""}`}>{d.s[f] ? "Bật" : "Tắt"}</span></li>)}
        </ul>
        {d.queue > 0 && <p><Link href="/creative?tab=review">{d.queue} thiết kế cần người xem →</Link></p>}
      </section>
      {d.missing.length > 0 && (
        <section className="card attention">
          <h2>Tài nguyên còn thiếu</h2>
          <ul className="list">{d.missing.map((m) => <li key={m.key}><span className={`chip ${m.severity === "block" ? "bad" : "warn"}`}>{m.severity === "block" ? "Chặn" : "Cảnh báo"}</span> <b>{m.label}</b><div className="muted">{m.how}</div></li>)}</ul>
          <Link className="btn small" href="/creative?tab=brand">Mở Tài nguyên thương hiệu</Link>
        </section>
      )}
      <section className="card">
        <h2>Mới nhất</h2>
        {d.recent.length ? (
          <div className="cs-gallery">{d.recent.map((a) => <Tile key={a.id} id={a.id} title={a.title} sub={`${a.width}×${a.height} · ${a.category ? CATEGORY_LABEL[a.category as keyof typeof CATEGORY_LABEL] ?? a.category : a.source}`} chips={<><Chip m={REVIEW} v={a.review_status} />{a.gpt_score !== null && <span className="chip">{a.gpt_score}đ</span>}</>} />)}</div>
        ) : <Empty>Chưa có ảnh. Tải ảnh thật lên ở tab Thư viện hoặc tạo ảnh ở tab Tạo ảnh.</Empty>}
      </section>
    </>
  );
}

export async function CreateTab({ u, sp, perm }: { u: U; sp: SP; perm: Perm }) {
  const briefId = one(sp.brief), batchId = one(sp.batch), docId = one(sp.doc);
  const st = await designerStatus(u);
  const d = await db(u, async (c) => ({
    products: (await c.query("select code, coalesce(sales_name, description, code) name from kmc.mes_products where spec_status = 'RELEASED' order by code")).rows as { code: string; name: string }[],
    articles: (await c.query("select id, title, channel from kmc.content_items where status not in ('cancelled','failed') order by created_at desc limit 30")).rows,
    brief: /^[0-9a-f-]{36}$/.test(briefId) ? (await c.query("select id, mode, request, brief, concepts, chosen_concept, sku, channel, status, needs_input, cost_vnd, created_at from kmc.creative_briefs where id = $1", [briefId])).rows[0] ?? null : null,
    designs: /^[0-9a-f-]{36}$/.test(briefId) ? (await c.query(`select d.id, d.title, d.width, d.height, d.template_id, d.style_id, d.status, v.render_asset_id, v.checks->'summary' summary
       from kmc.creative_docs d join kmc.creative_versions v on v.doc_id = d.id and v.version = d.current_version where d.brief_id = $1 order by d.created_at`, [briefId])).rows : [],
    batch: /^[0-9a-f-]{36}$/.test(batchId) ? (await c.query("select id, status, params, estimated_cost_vnd, result, error, doc_id from kmc.creative_jobs where batch_id = $1 order by (params->>'index')::int", [batchId])).rows : [],
    backlog: (await c.query("select id, job_type, priority, reason, required_provider, estimated_cost_vnd, deadline, params, status from kmc.creative_jobs where status in ('proposed','needs_confirmation') and batch_id is null order by priority, created_at limit 30")).rows,
  }));
  const b = d.brief;
  const mode = (one(sp.mode) || b?.mode || "ad_design") as Mode;
  const skills = skillsFor(mode, { product: true, aiImage: st.image.ready });
  return (
    <>
      <div className="cs-three">
        <section className="card">
          <h2>Yêu cầu thiết kế</h2>
          {!st.s.enabled && <p className="flash err">Creative Studio đang tắt — bật ở tab Tài nguyên thương hiệu (CEO/Quản trị).</p>}
          <form action={createCreativeAction} className="form stack">
            <label>Chế độ <select name="mode" defaultValue={CREATE_MODES.includes(mode) ? mode : "ad_design"}>{CREATE_MODES.map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select></label>
            <label>Mô tả yêu cầu <textarea name="request" required minLength={5} maxLength={4000} rows={4} defaultValue={b?.request ?? ""} placeholder="VD: Tạo ảnh quảng cáo cáp F120 2x1.5 chống nhiễu cho nhà thầu PCCC, đăng Facebook" /></label>
            <label>Sản phẩm (SKU MES) <select name="sku" defaultValue={b?.sku ?? ""}><option value="">— Tự nhận từ mô tả —</option>{d.products.map((p) => <option key={p.code} value={p.code}>{p.code} · {p.name}</option>)}</select></label>
            <label>Kênh <select name="channel" defaultValue={b?.channel ?? ""}><option value="">— Tự nhận —</option>{CHANNELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label>Khổ ảnh <select name="format" defaultValue="1080x1350">{Object.entries(FORMATS).map(([k, f]) => <option key={k} value={k}>{k} · {f.label}</option>)}<option value="custom">Tùy chỉnh…</option></select></label>
            <div className="row"><label>Rộng <input name="w" inputMode="numeric" size={5} placeholder="1200" /></label><label>Cao <input name="h" inputMode="numeric" size={5} placeholder="900" /></label></div>
            <label>Bài viết (mode 07) <select name="content_item_id" defaultValue=""><option value="">— Không —</option>{d.articles.map((a) => <option key={a.id} value={a.id}>{a.title} ({a.channel})</option>)}</select></label>
            <label>Hoặc dán nội dung bài <textarea name="article" rows={3} maxLength={12000} placeholder="Dán đoạn bài viết để thiết kế đúng nội dung" /></label>
            <fieldset className="row"><legend className="muted">Concept</legend>
              <label className="check"><input type="radio" name="concepts" value="best" defaultChecked /> 3 concept, dựng concept tốt nhất</label>
              <label className="check"><input type="radio" name="concepts" value="all" /> Dựng cả 3</label>
            </fieldset>
            {perm.edit ? <button className="btn primary" disabled={!st.s.enabled}>Tạo ảnh</button> : <p className="muted">Chỉ CEO/Marketing tạo ảnh.</p>}
          </form>
        </section>

        <section className="card">
          <h2>Brief & concept</h2>
          {!b ? <Empty>Gửi yêu cầu để AI Designer lập brief, đưa 3 concept khác nhau và chọn concept tốt nhất trước khi dựng.</Empty> : b.status === "needs_input" ? (
            <div className="stack">
              <p className="flash err">{b.needs_input?.reason}</p>
              <form action={createCreativeAction} className="form stack">
                <input type="hidden" name="mode" value={b.mode} /><input type="hidden" name="request" value={b.request} /><input type="hidden" name="format" value="1080x1350" />
                <label>Chọn đúng sản phẩm <select name="sku" required>{(b.needs_input?.options ?? []).map((o: { code: string; name: string }) => <option key={o.code} value={o.code}>{o.code} · {o.name}</option>)}</select></label>
                {perm.edit && <button className="btn primary">Tạo với sản phẩm này</button>}
              </form>
            </div>
          ) : (
            <div className="stack">
              <dl className="kv">
                <dt>Mục tiêu</dt><dd>{b.brief?.objective ?? "—"}</dd>
                <dt>Khách hàng</dt><dd>{b.brief?.audience ?? "—"}</dd>
                <dt>Thông điệp</dt><dd>{b.brief?.message ?? b.brief?.headline ?? "—"}</dd>
                <dt>CTA</dt><dd>{b.brief?.cta ?? "—"}</dd>
                <dt>SKU</dt><dd>{b.sku ?? "—"}</dd>
                <dt>Bắt buộc giữ</dt><dd>{(b.brief?.must_keep ?? []).join("; ") || "—"}</dd>
                <dt>Rủi ro</dt><dd>{(b.brief?.risks ?? []).join("; ") || "—"}</dd>
                <dt>Cách làm</dt><dd>{b.brief?.engine === "claude" ? "AI Designer (Claude)" : "Quy tắc (0 đ)"}{b.brief?.reason ? ` — ${b.brief.reason}` : ""} · {vnd(Number(b.cost_vnd))}</dd>
              </dl>
              {b.brief?.problems?.length ? <p className="muted">Đã tự loại: {b.brief.problems.join("; ")}</p> : null}
              <div className="cs-concepts">
                {(b.concepts as { name: string; angle: string; philosophy: string; template_id: string; style_id: string; headline: string; rationale: string }[]).map((cpt, i) => (
                  <div key={i} className={`cs-concept${i === b.chosen_concept ? " chosen" : ""}`}>
                    <b>C{i + 1}. {cpt.name}</b>{i === b.chosen_concept && <span className="chip ok" style={{ marginLeft: 6 }}>Được chọn</span>}
                    <div className="muted">{cpt.angle}</div>
                    <div style={{ fontSize: 13 }}>“{cpt.headline}”</div>
                    <div className="muted" style={{ fontSize: 12 }}>{TEMPLATE_BY_ID[cpt.template_id]?.name ?? cpt.template_id} · {STYLE_BY_ID[cpt.style_id]?.name ?? cpt.style_id}</div>
                    <div className="muted" style={{ fontSize: 12 }}>{cpt.rationale}</div>
                    {perm.edit && d.designs[0] && (
                      <form action={variantsAction}><input type="hidden" name="doc" value={d.designs[0].id} /><input type="hidden" name="concept" value={i} /><input type="hidden" name="formats" value={`${d.designs[0].width}x${d.designs[0].height}`} /><button className="btn small">Dựng concept này</button></form>
                    )}
                  </div>
                ))}
              </div>
              {b.brief?.chosen_reason && <p className="muted">Lý do chọn: {b.brief.chosen_reason}</p>}
              <h3>Ảnh đã dựng</h3>
              <div className="cs-gallery">
                {d.designs.map((x) => <Tile key={x.id} id={x.render_asset_id} title={x.title} href={`/creative?tab=edit&doc=${x.id}`} sub={`${x.width}×${x.height} · ${TEMPLATE_BY_ID[x.template_id]?.name ?? x.template_id}`}
                  chips={<>{x.summary && <span className={`chip ${x.summary.fail ? "bad" : x.summary.warn ? "warn" : "ok"}`}>Kiểm tra: {x.summary.fail ? `${x.summary.fail} lỗi` : x.summary.warn ? `${x.summary.warn} cảnh báo` : "đạt"}</span>}{x.id === docId && <span className="chip info">vừa tạo</span>}</>} />)}
              </div>
            </div>
          )}
        </section>

        <aside className="card">
          <h2>Năng lực đang dùng</h2>
          <dl className="kv">
            <dt>Designer</dt><dd>{st.designer}</dd>
            <dt>Kiểm duyệt</dt><dd>{st.reviewer}</dd>
            <dt>Nền AI</dt><dd>{st.image.ready ? `Sẵn sàng (${st.image.provider?.id} · ${vnd(st.image.provider?.price_vnd_per_image)}/ảnh)` : `Không dùng — ${st.image.reasons.join("; ")}`}</dd>
          </dl>
          <h3>Skill nạp cho “{MODE_LABEL[mode]}”</h3>
          <ul className="list">{skills.map((s) => <li key={s.id}><b>{s.name}</b> <span className="muted">v{s.version}</span><div className="muted" style={{ fontSize: 12 }}>{s.summary}</div></li>)}</ul>
          <p className="muted" style={{ fontSize: 12 }}>Sản phẩm luôn là ảnh chụp thật đã duyệt, ghép bằng code; AI không vẽ lại cáp. Số liệu/tiêu chuẩn chỉ lấy từ MES và claim đã duyệt — thiếu thì bỏ, không bịa.</p>
        </aside>
      </div>

      <section className="card">
        <h2>{MODE_LABEL.batch}</h2>
        <form action={stageBatchAction} className="form stack">
          <label>Mỗi dòng: <code>yêu cầu | SKU | khổ | kênh</code> (tối đa 50 dòng)
            <textarea name="lines" rows={4} maxLength={20000} placeholder={"Ảnh quảng cáo F120 2x1.5 cho nhà thầu | F120-KV15S2LZ | 1080x1350 | facebook\nThẻ thông số F120 2x2.5 | F120-KV25S2LZ | 1200x628 | website"} /></label>
          <div className="row">
            <label>Chế độ <select name="mode" defaultValue="ad_design">{(["ad_design", "product_studio", "infographic", "text_to_image"] as const).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}</select></label>
            {perm.edit && <button className="btn">Xem trước lô</button>}
          </div>
          <p className="muted" style={{ fontSize: 12 }}>Xem trước: đếm ảnh hợp lệ + chi phí. Chỉ chạy sau khi xác nhận. Lỗi ở mục nào chỉ hỏng mục đó. Không sản xuất ảnh chỉ để tăng số lượng.</p>
        </form>
        {d.batch.length > 0 && (
          <div className="stack">
            <div className="table-wrap"><table><thead><tr><th>#</th><th>Yêu cầu</th><th>Khổ</th><th>Trạng thái</th><th>Chi phí ước tính</th><th>Kết quả</th></tr></thead><tbody>
              {d.batch.map((j) => <tr key={j.id}><td>{Number(j.params.index) + 1}</td><td>{j.params.request}</td><td>{j.params.format}</td><td>{({ needs_confirmation: "Chờ xác nhận", queued: "Chờ chạy", running: "Đang chạy", succeeded: "Xong", failed: "Lỗi", cancelled: "Đã hủy" } as Record<string, string>)[j.status] ?? j.status}</td>
                <td>{vnd(j.estimated_cost_vnd === null ? null : Number(j.estimated_cost_vnd))}</td><td>{j.doc_id ? <Link href={`/creative?tab=edit&doc=${j.doc_id}`}>Mở</Link> : j.result?.status === "needs_input" ? "Cần chọn SKU" : j.error ?? ""}</td></tr>)}
            </tbody></table></div>
            {perm.edit && <div className="row">
              {d.batch.some((j) => j.status === "needs_confirmation") && <form action={confirmBatchAction}><input type="hidden" name="batch" value={batchId} /><button className="btn primary">Xác nhận {d.batch.filter((j) => j.status === "needs_confirmation").length} ảnh</button></form>}
              {d.batch.some((j) => j.status === "queued") && <form action={runBatchAction}><input type="hidden" name="batch" value={batchId} /><button className="btn">Chạy tiếp (5 ảnh)</button></form>}
            </div>}
          </div>
        )}
      </section>

      <section className="card">
        <div className="row between"><h2>Creative Backlog</h2>
          {perm.edit && <form action={proposeBacklogAction} className="row"><select name="days" defaultValue="30"><option value="7">7 ngày</option><option value="14">14 ngày</option><option value="30">30 ngày</option></select><button className="btn small">Lập backlog từ kế hoạch</button></form>}
        </div>
        <p className="muted" style={{ fontSize: 12 }}>Đề xuất từ kế hoạch nội dung + bài chưa có ảnh + nhóm ảnh còn thiếu (mục tiêu dài hạn ~370 ảnh, không tự sản xuất). Ảnh nhà máy/thử nghiệm/công trình phải chụp thật.</p>
        {d.backlog.length ? (
          <ul className="list">{d.backlog.map((j) => (
            <li key={j.id} className="row between">
              <div style={{ minWidth: 0, flex: 1 }}><b>{j.reason}</b><div className="muted" style={{ fontSize: 12 }}>Ưu tiên {j.priority} · {j.required_provider === "human_photo" ? "cần chụp ảnh thật" : `chi phí ${vnd(j.estimated_cost_vnd === null ? null : Number(j.estimated_cost_vnd))}`}{j.deadline ? ` · hạn ${new Date(j.deadline).toLocaleDateString("vi-VN")}` : ""}</div></div>
              {perm.edit && <span className="row" style={{ gap: 4 }}>
                {j.required_provider !== "human_photo" && <form action={backlogJobAction}><input type="hidden" name="job" value={j.id} /><input type="hidden" name="act" value="make" /><button className="btn small">Tạo ảnh</button></form>}
                <form action={backlogJobAction}><input type="hidden" name="job" value={j.id} /><input type="hidden" name="act" value="cancel" /><button className="btn small">Bỏ</button></form>
              </span>}
            </li>
          ))}</ul>
        ) : <Empty>Chưa có đề xuất.</Empty>}
      </section>
    </>
  );
}

export async function EditTab({ u, sp, perm }: { u: U; sp: SP; perm: Perm }) {
  const docId = one(sp.doc);
  if (!/^[0-9a-f-]{36}$/.test(docId)) {
    const docs = await db(u, async (c) => (await c.query(`select d.id, d.title, d.width, d.height, d.status, d.current_version, v.render_asset_id from kmc.creative_docs d
      join kmc.creative_versions v on v.doc_id = d.id and v.version = d.current_version where d.status <> 'archived' order by d.updated_at desc limit 24`)).rows);
    return (
      <section className="card">
        <h2>Chọn thiết kế để chỉnh sửa</h2>
        <p className="muted">Hoặc mở ảnh có sẵn từ tab Thư viện (nút “Chỉnh sửa”).</p>
        {docs.length ? <div className="cs-gallery">{docs.map((x) => <Tile key={x.id} id={x.render_asset_id} title={x.title} href={`/creative?tab=edit&doc=${x.id}`} sub={`${x.width}×${x.height} · v${x.current_version}`} chips={<Chip m={REVIEW} v={({ approved: "approved", human_review_required: "human_review_required", revision_required: "revision_required", rejected: "rejected" } as Record<string, string>)[x.status] ?? "none"} />} />)}</div> : <Empty>Chưa có thiết kế.</Empty>}
      </section>
    );
  }
  const want = Number(one(sp.v)) || null;
  const d = await db(u, async (c) => {
    const doc = (await c.query("select id, title, width, height, current_version, status, template_id, style_id, sku, channel, auto_revisions, brief_id, source_asset_id from kmc.creative_docs where id = $1", [docId])).rows[0];
    if (!doc) return null;
    const ver = (await c.query("select version, doc, render_asset_id, checks, fidelity, note from kmc.creative_versions where doc_id = $1 and version = $2", [docId, want ?? doc.current_version])).rows[0] ?? (await c.query("select version, doc, render_asset_id, checks, fidelity, note from kmc.creative_versions where doc_id = $1 and version = $2", [docId, doc.current_version])).rows[0];
    const versions = (await c.query("select version, note, render_asset_id, created_at from kmc.creative_versions where doc_id = $1 order by version desc limit 60", [docId])).rows;
    const asset = (await c.query("select id, review_status, gpt_score, approved, category, description, keywords from kmc.media_assets where id = $1", [ver.render_asset_id])).rows[0];
    const review = (await c.query("select reviewer, total_score, decision, created_at from kmc.creative_reviews where doc_id = $1 order by created_at desc limit 1", [docId])).rows[0] ?? null;
    const articles = (await c.query("select id, title, channel from kmc.content_items where status in ('draft','qa_pass','approved','scheduled') order by created_at desc limit 30")).rows;
    return { doc, ver, versions, asset, review, articles };
  });
  if (!d) return <Empty>Không tìm thấy thiết kế.</Empty>;
  const { doc, ver, versions, asset } = d;
  const v1 = versions.find((x) => x.version === 1);
  const checks = (ver.checks?.items ?? []) as { id: string; label: string; status: string; detail: string }[];
  const fid = ver.fidelity?.overall as string | undefined;
  const isCurrent = ver.version === doc.current_version;
  return (
    <>
      <div className="row between card tight">
        <div style={{ minWidth: 0 }}><b>{doc.title}</b> <span className="muted">· {doc.width}×{doc.height} · {TEMPLATE_BY_ID[doc.template_id]?.name ?? doc.template_id} · {STYLE_BY_ID[doc.style_id]?.name ?? doc.style_id}{doc.sku ? ` · ${doc.sku}` : ""}</span>
          <div className="row" style={{ gap: 4 }}><Chip m={REVIEW} v={asset?.review_status} />{asset?.gpt_score !== null && asset?.gpt_score !== undefined && <span className="chip">GPT {asset.gpt_score}/100</span>}{fid && <span className={`chip ${fid === "PASS" ? "ok" : fid === "FAIL" ? "bad" : "warn"}`}>Product Lock: {fid === "PASS" ? "đạt" : fid === "FAIL" ? "sai lệch" : fid === "HUMAN_REVIEW_REQUIRED" ? "cần người kiểm" : "không có sản phẩm"}</span>}{d.review && <Chip m={DECISION} v={d.review.decision} />}{!isCurrent && <span className="chip warn">Đang xem v{ver.version} (chỉ xem)</span>}</div>
        </div>
        {perm.edit && isCurrent && <form action={submitReviewAction}><input type="hidden" name="doc" value={doc.id} /><input type="hidden" name="back" value={`/creative?tab=edit&doc=${doc.id}`} /><button className="btn primary">Gửi GPT kiểm duyệt</button></form>}
      </div>
      <CreativeEditor docId={doc.id} width={doc.width} height={doc.height} version={doc.current_version} viewing={ver.version} layers={ver.doc.layers}
        imageUrl={`/api/creative/asset/${ver.render_asset_id}`} originalUrl={v1 && v1.version !== ver.version ? `/api/creative/asset/${v1.render_asset_id}` : null}
        canEdit={perm.edit && isCurrent} exportBase={`/api/creative/asset/${ver.render_asset_id}`}
        versions={versions.map((x) => ({ version: x.version, note: x.note, thumb: thumb(x.render_asset_id, 120), when: new Date(x.created_at).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) }))} />
      <div className="grid two" style={{ marginTop: 12 }}>
        <section className="card">
          <h2>Kiểm tra bằng code (v{ver.version})</h2>
          <ul className="list">{checks.map((x) => <li key={x.id}><span className={`chip ${x.status === "pass" ? "ok" : x.status === "fail" ? "bad" : x.status === "warn" ? "warn" : ""}`}>{({ pass: "Đạt", fail: "Lỗi", warn: "Cảnh báo", na: "N/A" } as Record<string, string>)[x.status] ?? x.status}</span> <b>{x.label}</b><div className="muted" style={{ fontSize: 12 }}>{x.detail}</div></li>)}</ul>
        </section>
        {perm.edit && (
          <section className="card stack">
            <h2>Thao tác</h2>
            <form action={saveDraftAction} className="row"><input type="hidden" name="doc" value={doc.id} /><input name="title" defaultValue={doc.title} maxLength={120} style={{ flex: 1 }} aria-label="Tên thiết kế" /><button className="btn small">Lưu bản nháp</button></form>
            <form action={variantsAction} className="stack"><input type="hidden" name="doc" value={doc.id} />
              <b>Tạo biến thể / đổi khổ</b>
              <div className="row">{Object.keys(FORMATS).map((k) => <label key={k} className="check"><input type="checkbox" name="formats" value={k} /> {k}</label>)}</div>
              <div className="row"><label>Khổ tùy chỉnh <input name="formats" placeholder="1500x500" size={10} /></label><button className="btn small" disabled={!doc.brief_id}>Tạo biến thể</button></div>
              {!doc.brief_id && <p className="muted" style={{ fontSize: 12 }}>Ảnh sửa từ thư viện không có brief — biến thể chỉ cho thiết kế tạo ở tab Tạo ảnh.</p>}
              <p className="muted" style={{ fontSize: 12 }}>Bố cục tự tính lại theo khung mới (không cắt mất sản phẩm/logo) — thay cho cắt khung thủ công.</p>
            </form>
            {asset && <form action={saveToLibraryAction} className="stack"><input type="hidden" name="asset" value={asset.id} /><input type="hidden" name="back" value={`/creative?tab=edit&doc=${doc.id}`} />
              <b>Lưu thư viện</b>
              <div className="row"><select name="category" defaultValue={asset.category ?? ""}>{CATEGORIES.map((k) => <option key={k} value={k}>{CATEGORY_LABEL[k]}</option>)}</select><input name="keywords" placeholder="từ khóa, cách nhau dấu phẩy" defaultValue={(asset.keywords ?? []).join(", ")} style={{ flex: 1 }} /></div>
              <input name="description" placeholder="Mô tả ngắn" defaultValue={asset.description ?? ""} maxLength={500} />
              <button className="btn small">Lưu thư viện</button></form>}
            {asset && <form action={useForContentAction} className="stack"><input type="hidden" name="asset" value={asset.id} /><input type="hidden" name="back" value={`/creative?tab=edit&doc=${doc.id}`} />
              <b>Sử dụng cho bài viết</b>
              <div className="row"><select name="content_item_id" defaultValue=""><option value="">— Chỉ ghi kênh —</option>{d.articles.map((a) => <option key={a.id} value={a.id}>{a.title} ({a.channel})</option>)}</select>
                <select name="channel" defaultValue={doc.channel ?? "facebook"}>{CHANNELS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                <button className="btn small" disabled={!asset.approved}>Sử dụng</button></div>
              {!asset.approved && <p className="muted" style={{ fontSize: 12 }}>Chỉ ảnh đã duyệt (GPT ≥ 90, + người khi cần) mới dùng được cho bài viết.</p>}
            </form>}
            <p className="muted" style={{ fontSize: 12 }}>Tự sửa sau GPT: {doc.auto_revisions}/2 lần. Cập nhật <When d={versions[0]?.created_at} />.</p>
          </section>
        )}
      </div>
    </>
  );
}
