/* Tab Hiệu quả · Tài nguyên thương hiệu (Creative Studio V4.3). */
import { Fragment } from "react";
import { db } from "@/lib/session";
import { Empty, When } from "@/components/ui";
import { creativeSettings, FLAGS, FLAG_LABEL, agentModelLabel, providerDailyMax } from "@/creative/settings";
import { creativeKpis, learningSummary, MIN_EVIDENCE } from "@/creative/learning";
import { loadBrandKit, brandColors, missingBrandResources } from "@/creative/brand";
import { imageProviderStatus, imageUsageToday } from "@/creative/providers";
import { supabaseStorageReady, dbStorageUsedMb } from "@/creative/storage";
import { SKILLS } from "@/creative/skills";
import {
  syncLearningAction, proposePlaybookAction, decidePlaybookAction, brandColorsAction, approveBrandAction, setFlagAction, imageProviderAction,
  productRefAction, approveProductRefAction,
} from "@/app/actions/creative";
import { thumb, vnd, NA, type Perm, type U } from "./shared";

export async function PerformanceTab({ u, perm }: { u: U; perm: Perm }) {
  const d = await db(u, async (c) => ({
    k: await creativeKpis(c), sum: await learningSummary(c), s: await creativeSettings(c),
    playbooks: (await c.query("select version, rules, summary, status, proposed_by, approved_by, approved_at, created_at from kmc.creative_playbook order by version desc limit 10")).rows,
    feedback: (await c.query("select source, pattern_type, note, template_id, style_id, created_by, created_at from kmc.creative_feedback order by created_at desc limit 15")).rows,
    used: (await c.query("select count(*)::int n, count(distinct asset_id)::int assets from kmc.creative_asset_links")).rows[0],
  }));
  const PT: Record<string, string> = { successful: "Thành công", failed: "Thất bại", technical_error: "Lỗi kỹ thuật", brand_violation: "Vi phạm thương hiệu", layout: "Bố cục", color: "Màu", headline: "Tiêu đề", product_rule: "Quy tắc sản phẩm", concept: "Concept", human: "Người duyệt" };
  return (
    <>
      <section className="card">
        <h2>Hiệu quả sáng tạo</h2>
        <div className="kpis">
          <div><b>{d.k.approved}</b><span>ảnh đã duyệt</span></div>
          <div><b>{d.k.first_pass_rate === null ? NA : `${d.k.first_pass_rate}%`}</b><span>đạt GPT ngay lần đầu</span></div>
          <div><b>{d.k.avg_gpt ?? NA}</b><span>điểm GPT trung bình</span></div>
          <div><b>{d.used.n}</b><span>lượt dùng cho bài ({d.used.assets} ảnh)</span></div>
          <div><b>{vnd(d.k.cost_month_vnd)}</b><span>chi phí AI tháng này</span></div>
          <div><b>{NA}</b><span>lead đủ chuẩn từ ảnh</span></div>
        </div>
        <p className="muted" style={{ fontSize: 12 }}>Hiệu quả bài đăng (CTR, tương tác) lấy từ điểm nội dung hiện có (content_scores 7/28 ngày) qua liên kết ảnh ↔ bài. Chưa có dữ liệu → “chưa xác định”, không ghi 0.</p>
        {perm.edit && <div className="row">
          <form action={syncLearningAction}><button className="btn small">Đồng bộ hiệu quả bài đăng</button></form>
          <form action={proposePlaybookAction}><button className="btn small" disabled={!d.s.learning}>Đề xuất Playbook mới</button></form>
          {!d.s.learning && <span className="muted" style={{ fontSize: 12 }}>Cờ “Học tập sáng tạo” đang tắt.</span>}
        </div>}
      </section>
      <section className="card">
        <h2>Template theo kết quả</h2>
        {d.sum.templates.length ? <div className="table-wrap"><table><thead><tr><th>Template</th><th>Ảnh</th><th>Đã duyệt</th><th>Điểm GPT TB</th><th>Hiệu quả TB (100 = trung vị)</th></tr></thead><tbody>
          {d.sum.templates.map((t) => <tr key={t.key}><td>{t.label}</td><td>{t.n}</td><td>{t.approved}</td><td>{t.avg_gpt ?? NA}</td><td>{t.avg_perf ?? NA}</td></tr>)}
        </tbody></table></div> : <Empty>Chưa có dữ liệu.</Empty>}
        {d.sum.repeated_issues.length > 0 && <><h3>Lỗi lặp lại</h3><ul className="list">{d.sum.repeated_issues.slice(0, 10).map((i) => <li key={i.note}>{i.note} <span className="chip">{i.n} lần</span></li>)}</ul></>}
      </section>
      <section className="card">
        <h2>Creative Playbook (có phiên bản)</h2>
        <p className="muted" style={{ fontSize: 12 }}>Quy tắc chỉ rút ra khi có ≥ {MIN_EVIDENCE} bằng chứng; người duyệt mới áp dụng; không tự đổi bộ nhận diện, thông số sản phẩm hay chứng nhận; không huấn luyện lại model.</p>
        {d.playbooks.length ? d.playbooks.map((p) => (
          <div key={p.version} className="card tight">
            <div className="row between"><b>v{p.version} · {({ proposal: "Đề xuất", active: "Đang áp dụng", retired: "Đã thay", rejected: "Bị loại" } as Record<string, string>)[p.status]}</b><span className="muted"><When d={p.created_at} /></span></div>
            <ul className="list" style={{ fontSize: 13 }}>{(p.rules as { id: string; rule: string; evidence_count: number }[]).map((r) => <li key={r.id}>{r.rule} <span className="chip">{r.evidence_count} bằng chứng</span></li>)}</ul>
            {p.status === "proposal" && perm.approveRef && <form action={decidePlaybookAction} className="row"><input type="hidden" name="version" value={p.version} /><button className="btn small primary" name="decision" value="approve">Duyệt áp dụng</button><button className="btn small" name="decision" value="reject">Loại</button></form>}
          </div>
        )) : <Empty>Chưa có Playbook.</Empty>}
      </section>
      <section className="card">
        <h2>Phản hồi gần đây</h2>
        {d.feedback.length ? <ul className="list" style={{ fontSize: 13 }}>{d.feedback.map((f, i) => <li key={i}><span className="chip">{PT[f.pattern_type] ?? f.pattern_type}</span> {f.note} <span className="muted">· {f.source} · <When d={f.created_at} /></span></li>)}</ul> : <Empty>Chưa có phản hồi.</Empty>}
      </section>
    </>
  );
}

export async function BrandTab({ u, perm }: { u: U; perm: Perm }) {
  const d = await db(u, async (c) => {
    const s = await creativeSettings(c);
    return {
      s, kit: await loadBrandKit(c), missing: await missingBrandResources(c),
      versions: (await c.query("select version, status, approved_by, approved_at, created_at, spec->'colors'->'brand_official' official from kmc.creative_brand_versions order by version desc limit 10")).rows,
      refs: (await c.query(`select r.id, r.sku, r.version, r.asset_id, r.mask_method, r.status, r.view, r.notes, r.approved_by, r.created_at, a.title from kmc.product_references r join kmc.media_assets a on a.id = r.asset_id order by r.sku, r.version desc limit 60`)).rows,
      candidates: (await c.query("select id, title from kmc.media_assets where kind = 'image' and source in ('upload','drive','repo','brand_asset') and status <> 'archived' and (category in ('product','original') or subject = 'product') order by created_at desc limit 40")).rows,
      products: (await c.query("select code from kmc.mes_products where spec_status = 'RELEASED' order by code")).rows.map((r) => r.code as string),
      agents: [{ agent_id: "A13", ...(await agentModelLabel(c, "A13")) }, { agent_id: "A14", ...(await agentModelLabel(c, "A14")) }],
      imgUsed: await imageUsageToday(c),
      budgets: (await c.query("select scope, limit_amount, spent, approved_by from kmc.budgets where scope in ('ai:agent:A13:day','ai:agent:A14:day') and period_start = (now() at time zone 'Asia/Ho_Chi_Minh')::date")).rows,
      usage: Object.fromEntries((await c.query("select key, count(*)::int n from kmc.creative_versions v, jsonb_object_keys(v.skill_versions) key group by key")).rows.map((r) => [r.key, r.n])) as Record<string, number>,
      registry: (await c.query("select skill_id, version from kmc.skills_registry where skill_id = any($1::text[])", [SKILLS.map((x) => x.id)])).rows.map((r) => `${r.skill_id}@${r.version}`),
      dbMb: await dbStorageUsedMb(c),
    };
  });
  const col = brandColors(d.kit);
  const img = imageProviderStatus(d.s, "generate", d.imgUsed);
  return (
    <>
      {d.missing.length > 0 && (
        <section className="card attention">
          <h2>Còn thiếu</h2>
          <ul className="list">{d.missing.map((m) => <li key={m.key}><span className={`chip ${m.severity === "block" ? "bad" : "warn"}`}>{m.severity === "block" ? "Chặn" : "Cảnh báo"}</span> <b>{m.label}</b><div className="muted">{m.how}</div></li>)}</ul>
        </section>
      )}
      <section className="card">
        <h2>Bộ nhận diện {d.kit ? `${d.kit.label}` : ""}</h2>
        {d.kit ? (
          <div className="grid two">
            <div className="stack">
              <img src="/api/creative/logo" alt="Logo KAVIX gốc" style={{ maxWidth: 260, background: "#fff", padding: 12, border: "1px solid var(--line)", borderRadius: 8 }} />
              <p className="muted" style={{ fontSize: 12 }}>{d.kit.spec.logo.note} Rộng tối thiểu {d.kit.spec.logo.min_width_px}px; khoảng trống ≥ {Math.round(d.kit.spec.logo.clear_space_ratio * 100)}% chiều cao logo.</p>
            </div>
            <dl className="kv">
              <dt>Màu dựng ảnh</dt><dd><span className="row" style={{ gap: 4 }}><span style={{ width: 18, height: 18, background: col.dark, display: "inline-block", borderRadius: 4 }} /> {col.dark} <span style={{ width: 18, height: 18, background: col.accent, display: "inline-block", borderRadius: 4 }} /> {col.accent}</span>{col.official ? "Chính thức" : d.kit.spec.colors.product_lines?.length ? (d.kit.status === "active" ? "Ảnh có SKU dùng màu nhấn theo dòng sản phẩm; ảnh không có SKU dùng màu lấy mẫu từ logo" : "Bảng màu theo dòng sản phẩm chờ duyệt") : "Tạm: lấy mẫu từ tệp logo (chưa có bảng màu chính thức)"}</dd>
              <dt>Màu theo dòng SP</dt><dd>{d.kit.spec.colors.product_lines?.length
                ? <ul className="list">{d.kit.spec.colors.product_lines.map((l) => <li key={l.sku_prefix}><span className="row" style={{ gap: 6 }}><span style={{ width: 18, height: 18, background: l.hex, display: "inline-block", borderRadius: 4 }} /> <b>{l.line}</b> · {l.ral} · mã {l.sku_prefix}* · {l.hex}</span><div className="muted" style={{ fontSize: 11 }}>{l.hex_source}</div></li>)}</ul>
                : d.kit.spec.colors.product_reference.map((r) => `${r.ral} (${r.applies_to}) — ${r.hex ?? "chưa có HEX chính thức"}`).join("; ")}</dd>
              <dt>Chữ</dt><dd>{d.kit.spec.typography.family} · {d.kit.spec.typography.license}</dd>
              <dt>Giọng</dt><dd>{d.kit.spec.tone}</dd>
              <dt>CTA</dt><dd>{d.kit.spec.cta.join(" / ")}</dd>
              <dt>Cấm</dt><dd>{d.kit.spec.forbidden.join("; ")}</dd>
            </dl>
          </div>
        ) : <Empty>Chưa có bộ nhận diện (chạy migration 0100).</Empty>}
        <div className="table-wrap" style={{ marginTop: 10 }}><table><thead><tr><th>Phiên bản</th><th>Trạng thái</th><th>Màu chính thức</th><th>Duyệt</th><th></th></tr></thead><tbody>
          {d.versions.map((v) => <tr key={v.version}><td>v{v.version}</td><td>{({ draft: "Nháp", active: "Đang dùng", retired: "Đã thay" } as Record<string, string>)[v.status]}</td><td>{v.official ? `${v.official.dark} / ${v.official.accent}` : "—"}</td><td>{v.approved_by ? <When d={v.approved_at} /> : "—"}</td>
            <td>{v.status === "draft" && perm.ceo && <form action={approveBrandAction}><input type="hidden" name="version" value={v.version} /><button className="btn small primary">Duyệt</button></form>}</td></tr>)}
        </tbody></table></div>
        {perm.ceo && (
          <form action={brandColorsAction} className="row" style={{ marginTop: 8 }}>
            <label>Màu tối <input name="dark" placeholder="#222224" size={8} required pattern="#[0-9a-fA-F]{6}" /></label>
            <label>Màu nhấn <input name="accent" placeholder="#RRGGBB" size={8} required pattern="#[0-9a-fA-F]{6}" /></label>
            <input name="source" placeholder="Nguồn: tài liệu nhận diện gốc, trang…" required minLength={5} style={{ flex: 1, minWidth: 200 }} />
            <button className="btn small">Tạo bản nháp màu chính thức</button>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Ảnh sản phẩm gốc (Product Lock)</h2>
        <p className="muted" style={{ fontSize: 12 }}>Ảnh chụp thật, nền trơn đồng màu (tự tách nền) hoặc PNG nền trong suốt / kèm mặt nạ. Chỉ ảnh đã được Kỹ thuật/CEO duyệt mới dùng để ghép; mọi ảnh ghép được so lại điểm ảnh với ảnh gốc này.</p>
        {d.refs.length ? (
          <div className="table-wrap"><table><thead><tr><th>Ảnh</th><th>SKU</th><th>Tách nền</th><th>Trạng thái</th><th></th></tr></thead><tbody>
            {d.refs.map((r) => <tr key={r.id}>
              <td><img src={thumb(r.asset_id, 120)!} alt={r.title} width={64} height={64} style={{ objectFit: "contain", background: "#eef0ee", borderRadius: 6 }} /></td>
              <td>{r.sku} v{r.version}<div className="muted" style={{ fontSize: 12 }}>{r.view ?? ""} {r.notes ?? ""}</div></td>
              <td>{({ uploaded: "Mặt nạ tải lên", auto_uniform_bg: "Tự tách (nền đồng màu)", alpha: "PNG trong suốt" } as Record<string, string>)[r.mask_method] ?? "Chưa tách được → cần người kiểm"}</td>
              <td>{({ pending: "Chờ duyệt", approved: "Đã duyệt", retired: "Ngừng dùng" } as Record<string, string>)[r.status]}</td>
              <td>{perm.approveRef && r.status !== "retired" && <form action={approveProductRefAction} className="row" style={{ gap: 4 }}><input type="hidden" name="ref" value={r.id} />{r.status === "pending" && <button className="btn small primary" name="decision" value="approve">Duyệt</button>}<button className="btn small" name="decision" value="retire">Ngừng dùng</button></form>}</td>
            </tr>)}
          </tbody></table></div>
        ) : <Empty>Chưa có ảnh sản phẩm gốc nào. Tải ảnh ở tab Thư viện (nhóm “Ảnh sản phẩm”), rồi đăng ký ở đây.</Empty>}
        {perm.edit && (
          <form action={productRefAction} className="form stack" encType="multipart/form-data" style={{ marginTop: 10 }}>
            <div className="row">
              <label>Ảnh đã tải lên <select name="asset" required>{d.candidates.map((a) => <option key={a.id} value={a.id}>{a.title}</option>)}</select></label>
              <label>SKU <select name="sku" required>{d.products.map((p) => <option key={p} value={p}>{p}</option>)}</select></label>
            </div>
            <div className="row"><input name="view" placeholder="Góc chụp: đoạn cáp / mặt cắt / cuộn" maxLength={60} /><label>Mặt nạ PNG (tùy chọn) <input type="file" name="mask" accept="image/png" /></label></div>
            <button className="btn small" disabled={!d.candidates.length}>Đăng ký ảnh gốc</button>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Cờ tính năng & AI</h2>
        <ul className="list">
          {FLAGS.map((f) => {
            const paid = ["ai_generation", "ai_editing", "gpt_review"].includes(f);
            const allowed = paid ? perm.ceo : perm.config;
            return (
              <li key={f} className="row between">
                <span>{FLAG_LABEL[f]}</span>
                <span className="row" style={{ gap: 6 }}><span className={`chip ${d.s[f] ? "ok" : ""}`}>{d.s[f] ? "Bật" : "Tắt"}</span>
                  {allowed && <form action={setFlagAction}><input type="hidden" name="flag" value={f} /><input type="hidden" name="on" value={d.s[f] ? "0" : "1"} /><button className="btn small">{d.s[f] ? "Tắt" : "Bật"}</button></form>}</span>
              </li>
            );
          })}
        </ul>
        <dl className="kv" style={{ marginTop: 8 }}>
          {d.agents.map((a) => <Fragment key={a.agent_id}><dt>{a.agent_id === "A13" ? "A13 AI Creative Designer" : "A14 AI Art Director"}</dt><dd>{a.enabled ? "Bật" : "Tắt"} · {a.label ?? "chưa có tuyến model"} (cấu hình ở Nhân sự AI)</dd></Fragment>)}
          <dt>Ngân sách hôm nay</dt><dd>{d.budgets.length ? d.budgets.map((b) => `${b.scope}: ${vnd(Number(b.spent))}/${vnd(Number(b.limit_amount))}${b.approved_by ? "" : " (chưa duyệt)"}`).join(" · ") : "Chưa có ngân sách ai:agent:A13:day / ai:agent:A14:day → mọi lượt gọi AI tự chặn (Ngân sách & chi phí)"}</dd>
          <dt>Nền AI</dt><dd>{img.ready ? "Sẵn sàng" : img.reasons.join("; ")}</dd>
          <dt>Kho ảnh</dt><dd>{supabaseStorageReady() ? "Supabase Storage (riêng tư)" : `Trong DB: ${d.dbMb.toFixed(1)}/${d.s.db_storage_cap_mb} MB (chưa có SUPABASE_SERVICE_ROLE_KEY phía máy chủ)`}</dd>
        </dl>
        {perm.ceo && d.s.image_providers.map((p) => (
          <form key={p.id} action={imageProviderAction} className="row" style={{ marginTop: 6 }}>
            <input type="hidden" name="id" value={p.id} />
            <b style={{ minWidth: 70 }}>{p.id === "openai" ? "OpenAI" : "Gemini"}</b>
            <input name="model" defaultValue={p.model ?? ""} placeholder="model (theo trang giá chính thức)" size={22} />
            <input name="price" defaultValue={p.price_vnd_per_image ?? ""} placeholder="giá VNĐ/ảnh" size={10} inputMode="numeric" />
            <input name="max_per_day" defaultValue={p.max_per_day ?? ""} placeholder={providerDailyMax(p) === null ? "lượt/ngày: theo ngân sách" : `lượt/ngày: ${providerDailyMax(p)}`} size={14} inputMode="numeric" aria-label="Tối đa lượt/ngày" />
            <label className="check"><input type="checkbox" name="enabled" value="1" defaultChecked={p.enabled} /> Bật</label>
            <button className="btn small">Lưu</button>
            <span className="muted" style={{ fontSize: 12 }}>{p.price_verified_by ? `giá xác minh bởi ${p.price_verified_by.startsWith("user:") ? "người dùng" : p.price_verified_by}` : "chưa xác minh giá"} · hôm nay {d.imgUsed[p.id] ?? 0}{providerDailyMax(p) === null ? " lượt" : `/${providerDailyMax(p)} lượt`}</span>
          </form>
        ))}
      </section>

      <section className="card">
        <h2>Thư viện kỹ năng thị giác (6 skill)</h2>
        <p className="muted" style={{ fontSize: 12 }}>Đăng ký trong DB: {d.registry.length}/6. “Lượt dùng thực tế” = số phiên bản ảnh ghi nhận skill trong skill_versions (bằng chứng chạy, không phải tải tệp).</p>
        <div className="table-wrap"><table><thead><tr><th>Skill</th><th>Loại</th><th>Nguồn (commit)</th><th>Giấy phép</th><th>Kích hoạt</th><th>Lượt dùng</th></tr></thead><tbody>
          {SKILLS.map((s) => <tr key={s.id}><td><b>{s.name}</b> v{s.version}<div className="muted" style={{ fontSize: 12 }}>{s.summary}</div></td><td style={{ fontSize: 12 }}>{s.kinds.join(", ")}</td>
            <td style={{ fontSize: 12 }}>{s.source.url ? <a href={s.source.url} target="_blank" rel="noreferrer">{s.source.repo}</a> : s.source.repo}{s.source.commit ? ` @${s.source.commit.slice(0, 7)}` : ""}<div className="muted">{s.source.adapted}</div></td>
            <td>{s.source.license}</td><td style={{ fontSize: 12 }}>{s.triggers.join("; ")}</td><td>{d.usage[s.id] ?? 0}</td></tr>)}
        </tbody></table></div>
      </section>
    </>
  );
}
