/* Tab Thư viện · Template · Kiểm duyệt (Creative Studio V4.3). */
import Link from "next/link";
import { Fragment } from "react";
import { db } from "@/lib/session";
import { Empty, When } from "@/components/ui";
import { creativeSettings } from "@/creative/settings";
import { parseSearch, describeFilters, searchLibrary } from "@/creative/search";
import { CATEGORIES, CATEGORY_LABEL, FORMATS } from "@/creative/types";
import { TEMPLATES } from "@/creative/templates";
import { STYLES } from "@/creative/styles";
import { RUBRIC, HARD_FAIL_LIST } from "@/creative/review";
import { uploadAssetAction, approveUploadAction, editAssetAction, submitReviewAction, humanDecisionAction } from "@/app/actions/creative";
import { one, REVIEW, DECISION, ORIGIN, Chip, Tile, thumb, vnd, type SP, type Perm, type U } from "./shared";

export async function LibraryTab({ u, sp, perm }: { u: U; sp: SP; perm: Perm }) {
  const q = one(sp.q).slice(0, 300);
  const cat = one(sp.cat);
  const f = parseSearch(q);
  if (cat && (CATEGORIES as readonly string[]).includes(cat)) f.category = cat;
  const d = await db(u, async (c) => ({
    rows: await searchLibrary(c, f, 60),
    s: await creativeSettings(c),
    counts: Object.fromEntries((await c.query("select category, count(*) filter (where approved)::int ok, count(*)::int n from kmc.media_assets where kind = 'image' and status <> 'archived' and category is not null group by category")).rows.map((r) => [r.category, r])) as Record<string, { ok: number; n: number }>,
  }));
  const chips = describeFilters(f);
  return (
    <>
      <form action="/creative" className="row card tight" role="search">
        <input type="hidden" name="tab" value="library" />
        <input name="q" defaultValue={q} placeholder='VD: "ảnh nhà máy thật", "ảnh F120 2x1.5 đã duyệt khổ ngang", "ảnh kỹ thuật chưa dùng 30 ngày"' style={{ flex: 1, minWidth: 220 }} aria-label="Tìm bằng tiếng Việt" />
        <button className="btn primary">Tìm</button>
        {(q || cat) && <Link className="btn" href="/creative?tab=library">Xóa lọc</Link>}
      </form>
      {chips.length > 0 && <p className="row" style={{ gap: 4 }}>{chips.map((x) => <span key={x} className="chip info">{x}</span>)}</p>}
      <nav className="row" style={{ marginBottom: 10, gap: 4 }} aria-label="Nhóm ảnh">
        {CATEGORIES.filter((k) => !["template", "original"].includes(k)).map((k) => <Link key={k} href={`/creative?tab=library&cat=${k}`} className={`btn small${f.category === k ? " primary" : ""}`}>{CATEGORY_LABEL[k]} ({d.counts[k]?.ok ?? 0}/{d.counts[k]?.n ?? 0})</Link>)}
      </nav>
      <section className="card">
        <h2>{d.rows.length} ảnh</h2>
        {d.rows.length ? (
          <div className="cs-gallery">
            {d.rows.map((a) => (
              <div key={a.id} className="stack">
                <Tile id={a.id} title={a.title} href={a.creative_doc_id ? `/creative?tab=edit&doc=${a.creative_doc_id}` : undefined}
                  sub={`${a.width}×${a.height} · ${a.origin ? ORIGIN[a.origin] ?? a.origin : a.source}${a.usage_count ? ` · dùng ${a.usage_count} lần` : ""}`}
                  chips={<><Chip m={REVIEW} v={a.approved && a.review_status === "none" ? "approved" : a.review_status} />{a.gpt_score !== null && <span className="chip">{a.gpt_score}đ</span>}{a.product_codes?.[0] && <span className="chip">{a.product_codes[0]}</span>}</>} />
                {perm.edit && !a.creative_doc_id && (
                  <details><summary className="muted" style={{ fontSize: 12 }}>Thao tác</summary>
                    <form action={editAssetAction} className="stack"><input type="hidden" name="asset" value={a.id} /><input name="headline" placeholder="Chú thích (tùy chọn)" maxLength={140} /><button className="btn small">Chỉnh sửa (giữ ảnh gốc)</button></form>
                    {["upload", "drive", "repo", "brand_asset"].includes(a.source) && !a.approved && (
                      <form action={approveUploadAction} className="row" style={{ marginTop: 6 }}><input type="hidden" name="asset" value={a.id} />
                        <select name="rights" defaultValue="owned"><option value="owned">Của Kavix/BMT</option><option value="licensed">Có giấy phép</option><option value="forbidden">Không được dùng</option></select>
                        <button className="btn small" name="decision" value="approve">Duyệt</button><button className="btn small" name="decision" value="reject">Loại</button>
                      </form>
                    )}
                  </details>
                )}
              </div>
            ))}
          </div>
        ) : <Empty>Không có ảnh khớp. Thử bỏ bớt điều kiện.</Empty>}
      </section>
      {perm.edit && (
        <section className="card">
          <h2>Tải ảnh lên</h2>
          <form action={uploadAssetAction} className="form stack" encType="multipart/form-data">
            <input type="file" name="file" accept="image/png,image/jpeg,image/webp" required />
            <div className="row">
              <label>Nhóm <select name="category" defaultValue="factory">{CATEGORIES.map((k) => <option key={k} value={k}>{CATEGORY_LABEL[k]}</option>)}</select></label>
              <label>Nguồn gốc <select name="origin" defaultValue="real_photo"><option value="real_photo">Ảnh chụp thật</option><option value="licensed">Có giấy phép</option><option value="reference">Tham chiếu</option><option value="technical">Bản vẽ kỹ thuật</option></select></label>
            </div>
            <input name="title" placeholder="Tiêu đề (VD: Dây chuyền bọc vỏ nhà máy BMT)" maxLength={120} />
            <input name="description" placeholder="Mô tả: nơi chụp, công trình, khu vực (giúp tìm kiếm)" maxLength={500} />
            <input name="product_codes" placeholder="Mã SP trong MES (nếu có), VD: F120-KV15S2LZ" maxLength={200} />
            <button className="btn primary">Tải lên</button>
            <p className="muted" style={{ fontSize: 12 }}>PNG/JPEG/WebP ≤ 4 MB. Máy chủ kiểm định dạng thật, xóa EXIF/GPS, chống trùng (SHA-256 + pHash). Ảnh nhà máy/thử nghiệm/công trình phải là ảnh thật. Ảnh mới chờ xác nhận quyền + duyệt; ảnh chưa duyệt không vào nguồn đăng tự động.</p>
          </form>
        </section>
      )}
      <section className="card">
        <h2>Độ phủ thư viện (mục tiêu dài hạn)</h2>
        <div className="table-wrap"><table><thead><tr><th>Nhóm</th><th>Đã duyệt</th><th>Mục tiêu</th><th>Tiến độ</th></tr></thead><tbody>
          {Object.entries(d.s.library_targets).map(([k, t]) => { const ok = d.counts[k]?.ok ?? 0; const pct = Math.min(100, Math.round((ok / t) * 100)); return (
            <tr key={k}><td>{CATEGORY_LABEL[k as keyof typeof CATEGORY_LABEL] ?? k}</td><td>{ok}</td><td>{t}</td><td style={{ minWidth: 120 }}><div className="meter"><span className={pct < 30 ? "bad" : pct < 70 ? "warn" : ""} style={{ width: `${pct}%` }} /></div></td></tr>); })}
        </tbody></table></div>
        <p className="muted" style={{ fontSize: 12 }}>Tổng mục tiêu {Object.values(d.s.library_targets).reduce((a, b) => a + b, 0)} ảnh — phát triển dần theo backlog, không sản xuất hàng loạt chỉ để đủ số.</p>
      </section>
    </>
  );
}

export async function TemplatesTab({ sp }: { sp: SP }) {
  const fmt = Object.keys(FORMATS).includes(one(sp.f)) ? one(sp.f) : "1080x1080";
  const NEED: Record<string, string> = { product: "ảnh sản phẩm gốc", background_photo: "ảnh nền thật", spec: "thông số MES", diagram: "sơ đồ từ MES", features: "ý chính", steps: "các bước" };
  return (
    <>
      <section className="card">
        <div className="row between"><h2>{TEMPLATES.length} template đang chạy</h2>
          <nav className="row" style={{ gap: 4 }}>{Object.keys(FORMATS).map((k) => <Link key={k} className={`btn small${k === fmt ? " primary" : ""}`} href={`/creative?tab=templates&f=${k}`}>{k}</Link>)}</nav>
        </div>
        <p className="muted" style={{ fontSize: 12 }}>Xem trước dựng bằng code với chữ MẪU + dữ liệu thật đang có (ảnh sản phẩm gốc đã duyệt, ảnh nhà máy, MES). Mỗi template tự tính lại bố cục cho 6 khổ + khổ tùy chỉnh và tự kiểm tràn chữ, tương phản, vùng an toàn, khoảng trống logo, tỉ lệ sản phẩm. Mục tiêu 50 template.</p>
        <div className="cs-gallery" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
          {TEMPLATES.map((t) => (
            <div key={t.id} className="cs-tile">
              <a className="thumb" href={`/api/creative/template/${t.id}?f=${fmt}`} target="_blank" rel="noreferrer" style={{ aspectRatio: `${FORMATS[fmt as keyof typeof FORMATS].w} / ${FORMATS[fmt as keyof typeof FORMATS].h}` }}>
                <img src={`/api/creative/template/${t.id}?f=${fmt}`} alt={t.name} loading="lazy" />
              </a>
              <div className="meta"><b>{t.name}</b><span className="muted">{t.use}</span><span className="muted">Cần: {t.needs.map((n) => NEED[n] ?? n).join(", ") || "—"}</span><span className="muted">Phong cách mặc định: {STYLES.find((s) => s.id === t.default_style)?.name}</span></div>
            </div>
          ))}
        </div>
      </section>
      <section className="card">
        <h2>{STYLES.length} phong cách</h2>
        <div className="table-wrap"><table><thead><tr><th>Phong cách</th><th>Bảng màu thiết kế</th><th>Bố cục · ánh sáng</th><th>Tránh</th><th>Nền AI</th></tr></thead><tbody>
          {STYLES.map((s) => (
            <tr key={s.id}><td><b>{s.name}</b><div className="muted" style={{ fontSize: 12 }}>{s.philosophy}</div></td>
              <td><span className="row" style={{ gap: 2 }}>{[s.palette.bg, s.palette.bg2, s.palette.ink, s.palette.muted].map((c, i) => <span key={i} title={c} style={{ width: 18, height: 18, borderRadius: 4, background: c, border: "1px solid #ccc", display: "inline-block" }} />)}</span></td>
              <td style={{ fontSize: 12 }}>{s.composition}<br />{s.lighting}</td><td style={{ fontSize: 12 }}>{s.negative.slice(0, 3).join("; ")}</td><td>{s.bg_prompt ? "Được (chỉ nền)" : "Không — ảnh thật/nền phẳng"}</td></tr>
          ))}
        </tbody></table></div>
      </section>
    </>
  );
}

type Rev = { reviewer: string; model: string | null; round: number; total_score: number | null; decision: string; scores: Record<string, number>; result: { issues?: { severity: string; location: string; description: string; cause?: string; fix: string; acceptance_criteria: string }[]; strengths?: string[]; notes?: string[]; critical_errors?: string[]; unverified_claims?: string[]; revision_instructions?: string[]; note?: string; checks?: { label: string; status: string; detail: string }[] }; hard_fail: boolean; created_by: string; created_at: string; version: number; cost_vnd: string };

export async function ReviewTab({ u, sp, perm }: { u: U; sp: SP; perm: Perm }) {
  const focus = one(sp.doc);
  const d = await db(u, async (c) => {
    const queue = (await c.query(`select d.id, d.title, d.status, d.width, d.height, d.auto_revisions, d.updated_at, v.version, v.render_asset_id, a.review_status, a.gpt_score
        from kmc.creative_docs d join kmc.creative_versions v on v.doc_id = d.id and v.version = d.current_version join kmc.media_assets a on a.id = v.render_asset_id
       where (d.status in ('human_review_required','revision_required','rejected','in_review') or a.review_status in ('pending_gpt_review','human_review_required')) ${/^[0-9a-f-]{36}$/.test(focus) ? "or d.id = $1" : "and $1::text is null"}
       order by (d.id::text = coalesce($1::text,'')) desc, (d.status = 'human_review_required') desc, d.updated_at desc limit 20`, [/^[0-9a-f-]{36}$/.test(focus) ? focus : null])).rows;
    const reviews: Record<string, Rev[]> = {};
    for (const q of queue.slice(0, 8)) reviews[q.id] = (await c.query(`select r.reviewer, r.model, r.round, r.total_score, r.decision, r.scores, r.result, r.hard_fail, r.created_by, r.created_at, r.cost_vnd, v.version
        from kmc.creative_reviews r join kmc.creative_versions v on v.id = r.version_id where r.doc_id = $1 order by r.created_at desc limit 6`, [q.id])).rows;
    return { queue, reviews };
  });
  return (
    <>
      <section className="card">
        <h2>GPT Art Director — thang 100 điểm</h2>
        <div className="grid two">
          <div className="cs-scores">{Object.entries(RUBRIC).map(([k, r]) => <Fragment key={k}><span>{r.label}</span><b>{r.max}</b></Fragment>)}</div>
          <ul className="list" style={{ fontSize: 13 }}>
            <li><span className="chip ok">90–100</span> Đạt (không lỗi nghiêm trọng, Product Lock đạt)</li>
            <li><span className="chip warn">80–89</span> Cần sửa — Designer tự sửa tối đa 2 lần, sau đó người xem</li>
            <li><span className="chip bad">&lt; 80 / lỗi chặn</span> Không đạt</li>
            <li><span className="chip warn">Không kiểm chứng được</span> Cần người duyệt</li>
            <li><span className="chip info">GPT tắt/lỗi</span> Chờ GPT — không tự duyệt</li>
          </ul>
        </div>
        <details><summary className="muted">Lỗi chặn (hard fail)</summary><p style={{ fontSize: 13 }}>{HARD_FAIL_LIST.join(" · ")}</p></details>
        <p className="muted" style={{ fontSize: 12 }}>Code kiểm trước GPT (độ phân giải, tràn chữ, tương phản, logo, Product Lock, số liệu ngoài MES, chứng nhận chưa duyệt). Backend tính lại tổng điểm, loại nhận xét chung chung, ràng buộc DB: Designer không ghi được kết quả GPT; người chỉ duyệt khi đã có GPT ≥ 90 trên đúng tệp. Duyệt ảnh không phải quyền đăng bài.</p>
      </section>
      {d.queue.length === 0 ? <Empty>Không có ảnh chờ kiểm duyệt.</Empty> : d.queue.map((q) => {
        const rs = d.reviews[q.id] ?? [];
        const g = rs.find((r) => r.reviewer === "openai");
        return (
          <section key={q.id} className={`card${q.id === focus ? " attention" : ""}`}>
            <div className="grid two">
              <div>
                <a href={`/api/creative/asset/${q.render_asset_id}`} target="_blank" rel="noreferrer">
                  <img src={thumb(q.render_asset_id, 640)!} alt={q.title} style={{ width: "100%", maxHeight: 520, objectFit: "contain", background: "#eef0ee", borderRadius: 8 }} loading="lazy" />
                </a>
              </div>
              <div className="stack">
                <div className="row between"><b>{q.title}</b><span className="row" style={{ gap: 4 }}><Chip m={REVIEW} v={q.review_status} />{q.gpt_score !== null && <span className="chip">{q.gpt_score}/100</span>}</span></div>
                <div className="muted" style={{ fontSize: 12 }}>v{q.version} · {q.width}×{q.height} · tự sửa {q.auto_revisions}/2 · cập nhật <When d={q.updated_at} /></div>
                {g ? (
                  <>
                    <div className="cs-scores">{Object.entries(RUBRIC).map(([k, r]) => <Fragment key={k}><span>{r.label}</span><b>{g.scores?.[k] ?? "—"}/{r.max}</b></Fragment>)}<span><b>Tổng (backend tính)</b></span><b>{g.total_score ?? "—"}/100</b></div>
                    <div className="muted" style={{ fontSize: 12 }}>GPT {g.model ?? ""} · v{g.version} · vòng {g.round} · {vnd(Number(g.cost_vnd))} · <Chip m={DECISION} v={g.decision} /></div>
                    {g.result.strengths?.length ? <p style={{ fontSize: 13 }}><b>Điểm mạnh:</b> {g.result.strengths.join("; ")}</p> : null}
                    {g.result.issues?.length ? (
                      <ul className="list" style={{ fontSize: 13 }}>{g.result.issues.map((i, k) => <li key={k}><span className={`chip ${i.severity === "critical" ? "bad" : i.severity === "major" ? "warn" : ""}`}>{i.severity}</span> <b>{i.location}</b>: {i.description}<div className="muted">Sửa: {i.fix} · Đạt khi: {i.acceptance_criteria}</div></li>)}</ul>
                    ) : null}
                    {g.result.unverified_claims?.length ? <p className="bad-text" style={{ fontSize: 13 }}>Không kiểm chứng được: {g.result.unverified_claims.join("; ")}</p> : null}
                    {g.result.notes?.length ? <p className="muted" style={{ fontSize: 12 }}>{g.result.notes.join(" · ")}</p> : null}
                  </>
                ) : <p className="muted">Chưa có kết quả GPT{rs[0] ? ` — gần nhất: ${rs[0].reviewer === "code" ? "code chặn" : rs[0].reviewer} (${DECISION[rs[0].decision]?.label ?? rs[0].decision})` : ""}.</p>}
                {rs.filter((r) => r.reviewer === "code").slice(0, 1).map((r, k) => <p key={k} className="muted" style={{ fontSize: 12 }}>Code: {(r.result.checks ?? []).filter((x) => x.status === "fail").map((x) => `${x.label}: ${x.detail}`).join("; ") || r.result.note || DECISION[r.decision]?.label}</p>)}
                {perm.edit && (
                  <div className="stack">
                    <div className="row"><Link className="btn small" href={`/creative?tab=edit&doc=${q.id}`}>Mở trình chỉnh sửa</Link>
                      <form action={submitReviewAction}><input type="hidden" name="doc" value={q.id} /><button className="btn small">Gửi GPT kiểm duyệt</button></form></div>
                    <form action={humanDecisionAction} className="stack"><input type="hidden" name="doc" value={q.id} />
                      <input name="note" placeholder="Ghi chú của người duyệt (bắt buộc khi loại/yêu cầu sửa)" maxLength={900} />
                      <div className="row">
                        <button className="btn small primary" name="decision" value="APPROVED" disabled={!g || (g.total_score ?? 0) < 90}>Duyệt</button>
                        <button className="btn small" name="decision" value="REVISION_REQUIRED">Yêu cầu sửa</button>
                        <button className="btn small" name="decision" value="REJECTED">Loại</button>
                      </div>
                      {(!g || (g.total_score ?? 0) < 90) && <p className="muted" style={{ fontSize: 12 }}>Nút Duyệt chỉ mở khi GPT đã chấm ≥ 90 trên đúng phiên bản này (ràng buộc DB).</p>}
                    </form>
                  </div>
                )}
              </div>
            </div>
          </section>
        );
      })}
    </>
  );
}
