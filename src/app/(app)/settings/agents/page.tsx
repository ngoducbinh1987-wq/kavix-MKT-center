import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { agentConfigAction, setModelPriceAction, scheduleToggleAction, modelRouteAction, aiFeaturesAction } from "@/app/actions/domain";
import { Flash, PageHead, BackLink, Hidden, When } from "@/components/ui";
import { fmtVnd } from "@/lib/util";
import { DECISION_RIGHTS } from "@/core/autonomy";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function AgentsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("settings.read");
  const d = await db(u, async (c) => ({
    agents: (await c.query("select * from kmc.agent_configs where is_current order by agent_id")).rows,
    prices: (await c.query("select * from kmc.model_prices order by provider, model")).rows,
    schedules: (await c.query("select * from kmc.schedules order by name")).rows,
    routes: (await c.query("select * from kmc.model_routes order by tier")).rows,
    a01: (await c.query("select d.created_at, d.action, d.level, d.owner_role, d.reason, d.root_id, t.title from kmc.a01_decisions d left join kmc.tasks t on t.id = d.task_id order by d.created_at desc limit 15")).rows,
    features: Object.fromEntries((await c.query("select key, value from kmc.org_settings where key in ('ai_features','ai_batch')")).rows.map((r) => [r.key, r.value])),
  }));
  const f = (d.features.ai_features ?? {}) as Record<string, boolean>;
  const batchOn = (d.features.ai_batch as { enabled?: boolean } | undefined)?.enabled ?? false;
  const TIER_LABEL: Record<string, string> = { cheap: "Mặc định (rẻ)", strong: "Nâng cấp khi chất lượng không đạt" };
  const edit = can(u.role, "agent.config");
  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/settings">Cài đặt</BackLink>
      <PageHead title="Agent, model & lịch" sub="Mỗi thay đổi tạo phiên bản cấu hình mới; mỗi lượt chạy ghi phiên bản đã dùng." />
      <div className="banner warn">AI thật chỉ chạy khi đủ 4 điều kiện: có tuyến model (tầng rẻ), giá model đã nhập (có link nguồn), API key đặt ở máy chủ, và CEO đã duyệt hạn mức ngân sách. Thiếu một điều kiện → Agent chạy bằng luật hoặc bị chặn, không gọi model. Chi tiết chi phí: <a href="/analytics/cost">Token & chi phí AI</a>.</div>

      <section className="card" id="a01">
        <h2>Phân cấp quyết định</h2>
        <p className="muted">CEO giao mục tiêu. A01 tự chốt vướng mắc vận hành và giao đúng người; chỉ ngân sách và cam kết giá mới trình CEO. Mọi quyết định của A01 được ghi lại dưới đây và tóm tắt trong báo cáo ngày.</p>
        <div className="table-wrap"><table><thead><tr><th>Cấp</th><th>Ai</th><th>Tự quyết</th></tr></thead>
          <tbody>{DECISION_RIGHTS.map((r, i) => <tr key={r.level}><td>{i + 1}</td><td>{r.who}</td><td>{r.decides.join("; ")}</td></tr>)}</tbody></table></div>
        <h3 style={{ marginTop: 12 }}>A01 đã tự xử lý gần đây</h3>
        {d.a01.length === 0 ? <p className="muted">Chưa có vướng mắc nào.</p> : (
          <ul className="list">{d.a01.map((x, i) => (
            <li key={i}><div className="row between"><a href={`/tasks/${x.root_id}`}>{x.title ?? "Việc"}</a><span className="muted"><When d={x.created_at} /></span></div>
              <div className="muted">{({ retry: "Chạy lại", launch: "Chạy phương án", assign: "Giao người", accept: "Nhận kết quả", handoff: "Chuyển quản trị", escalate_ceo: "Trình CEO" } as Record<string, string>)[x.action] ?? x.action}{x.owner_role ? ` → ${x.owner_role}` : ""}: {x.reason}</div></li>))}</ul>
        )}
      </section>

      <section className="card" id="routes">
        <h2>Tuyến model theo độ khó</h2>
        <p className="muted">Mọi Agent bắt đầu ở tầng rẻ. Chỉ nâng lên tầng mạnh khi bài kiểm tra chất lượng (luật QA) báo lỗi và Agent được phép nâng (A04, A10). Chọn tuyến dựa trên kết quả benchmark.</p>
        <ul className="list">{["cheap", "strong"].map((tier) => {
          const r = d.routes.find((x) => x.tier === tier);
          return (
            <li key={tier}>
              <div className="row between"><span className="item-title">{TIER_LABEL[tier]}</span><span className="mono">{r && r.enabled ? `${r.provider}/${r.model}` : "chưa đặt"}</span></div>
              {edit && (
                <form action={modelRouteAction} className="row" style={{ marginTop: 6 }}>
                  <Hidden name="tier" value={tier} />
                  <select name="provider" defaultValue={r?.provider ?? ""} aria-label="Provider" style={{ flex: "1 1 110px" }}><option value="">Tắt tầng này</option><option value="anthropic">anthropic</option><option value="openai">openai</option></select>
                  <select name="model" defaultValue={r?.model ?? ""} aria-label="Model" style={{ flex: "2 1 160px" }}><option value="">—</option>{d.prices.map((p) => <option key={p.provider + p.model} value={p.model}>{p.provider}/{p.model}</option>)}</select>
                  <button className="small">Lưu</button>
                </form>
              )}
            </li>
          );
        })}</ul>
      </section>

      <section className="card" id="features">
        <h2>Bước dùng AI (mặc định: luật trước)</h2>
        <p className="muted">Các bước dưới đây có phiên bản chạy bằng luật/mẫu không tốn tiền. Chỉ bật AI khi cần chất lượng cao hơn.</p>
        <form action={aiFeaturesAction} className="stack">
          <label className="check"><input type="checkbox" name="brief_outline" defaultChecked={!!f.brief_outline} disabled={!edit} /> A03: dàn ý brief bằng AI (tắt = dùng mẫu theo đối tượng)</label>
          <label className="check"><input type="checkbox" name="ceo_narrative" defaultChecked={!!f.ceo_narrative} disabled={!edit} /> A01: lời bình báo cáo CEO bằng AI (tắt = số liệu + nhận định theo luật)</label>
          <label className="check"><input type="checkbox" name="qa_ai_review" defaultChecked={!!f.qa_ai_review} disabled={!edit} /> A10: rà soát thêm bằng AI sau khi bài đã qua luật QA</label>
          <label className="check"><input type="checkbox" name="batch" defaultChecked={batchOn} disabled={!edit} /> Gửi việc không gấp qua Batch API (rẻ hơn, chậm vài phút đến vài giờ)</label>
          {edit && <button className="small primary">Lưu</button>}
        </form>
      </section>

      <section className="card">
        <h2>10 Agent</h2>
        <ul className="list">{d.agents.map((a) => (
          <li key={a.id}>
            <div className="row between"><span className="item-title">{a.agent_id} · {a.name}</span><span>{a.enabled ? <span className="chip ok">Bật</span> : <span className="chip">Tắt</span>} <span className="chip">{a.priority}</span> <span className="chip">v{a.version}</span></span></div>
            <div className="muted">{a.mission}</div>
            <div className="muted">Model: {a.provider ? `${a.provider}/${a.model} (ghi đè tầng rẻ)` : "theo tuyến chung"} · tối đa tầng {a.max_tier} · trần {fmtVnd(a.daily_cap_vnd)}/ngày · công cụ: {a.tools.join(", ")}</div>
            <div className="muted">Giới hạn: vào ≤ {a.max_input_tokens} token · ra ≤ {a.max_tokens} token · ≤ {a.max_llm_calls} lượt gọi/việc · nâng ≤ {a.max_escalations} lần · cache {a.cache_ttl_hours} giờ · Batch {a.batch_allowed ? "có" : "không"}</div>
            {edit && (
              <form action={agentConfigAction} className="row" style={{ marginTop: 6 }}>
                <Hidden name="agent_id" value={a.agent_id} />
                <select name="provider" defaultValue={a.provider ?? ""} aria-label="Provider" style={{ flex: "1 1 110px" }}><option value="">Không dùng AI</option><option value="anthropic">anthropic</option><option value="openai">openai</option></select>
                <input type="text" name="model" defaultValue={a.model ?? ""} placeholder="Model ID đã kiểm tra" aria-label="Model" style={{ flex: "2 1 160px" }} />
                <label className="check"><input type="checkbox" name="enabled" defaultChecked={a.enabled} /> Bật</label>
                <button className="small">Lưu</button>
              </form>
            )}
            {edit && (
              <details><summary className="muted">Sửa giới hạn token</summary>
                <form action={agentConfigAction} className="grid two" style={{ marginTop: 6 }}>
                  <Hidden name="agent_id" value={a.agent_id} /><Hidden name="limits" value="1" />
                  <Hidden name="provider" value={a.provider ?? ""} /><Hidden name="model" value={a.model ?? ""} />
                  {a.enabled && <Hidden name="enabled" value="on" />}
                  <label>Token vào tối đa<input type="text" inputMode="numeric" name="max_input_tokens" defaultValue={a.max_input_tokens} /></label>
                  <label>Token ra tối đa<input type="text" inputMode="numeric" name="max_tokens" defaultValue={a.max_tokens} /></label>
                  <label>Lượt gọi/việc<input type="text" inputMode="numeric" name="max_llm_calls" defaultValue={a.max_llm_calls} /></label>
                  <label>Tầng cao nhất<select name="max_tier" defaultValue={a.max_tier}><option value="cheap">Chỉ rẻ</option><option value="strong">Cho phép nâng</option></select></label>
                  <label>Số lần nâng<input type="text" inputMode="numeric" name="max_escalations" defaultValue={a.max_escalations} /></label>
                  <label>Giữ cache (giờ)<input type="text" inputMode="numeric" name="cache_ttl_hours" defaultValue={a.cache_ttl_hours} /></label>
                  <label>Trần/ngày (đ)<input type="text" inputMode="numeric" name="daily_cap_vnd" defaultValue={Number(a.daily_cap_vnd)} /></label>
                  <label className="check"><input type="checkbox" name="batch_allowed" defaultChecked={a.batch_allowed} /> Cho phép Batch</label>
                  <button className="small">Lưu phiên bản mới</button>
                </form>
              </details>
            )}
            <details><summary className="muted">System prompt {a.prompt_version}</summary><pre className="mono" style={{ whiteSpace: "pre-wrap" }}>{a.system_prompt}</pre></details>
          </li>
        ))}</ul>
      </section>

      <section className="card">
        <h2>Giá model (bắt buộc trước khi gọi thật)</h2>
        {d.prices.length === 0 ? <p className="muted">Chưa có giá nào → không gọi model thật.</p> : (
          <div className="table-wrap"><table><thead><tr><th>Model</th><th className="num">Input USD/1M tok</th><th className="num">Output USD/1M tok</th><th className="num">Cache đọc/ghi</th><th className="num">Hệ số Batch</th><th className="num">Tỷ giá</th><th>Nguồn</th><th>Cập nhật</th></tr></thead>
            <tbody>{d.prices.map((p) => <tr key={p.provider + p.model}><td className="mono">{p.provider}/{p.model}</td><td className="num">{p.input_usd_per_mtok}</td><td className="num">{p.output_usd_per_mtok}</td><td className="num">{p.cache_read_usd_per_mtok ?? "—"}/{p.cache_write_usd_per_mtok ?? "—"}</td><td className="num">{p.batch_discount}</td><td className="num">{p.usd_vnd}</td><td className="muted" style={{ wordBreak: "break-all" }}>{p.source_ref}</td><td><When d={p.updated_at} /></td></tr>)}</tbody></table></div>
        )}
        {edit && (
          <form action={setModelPriceAction} className="grid two" style={{ marginTop: 8 }}>
            <select name="provider" aria-label="Provider"><option value="anthropic">anthropic</option><option value="openai">openai</option></select>
            <input type="text" name="model" placeholder="Model ID" required />
            <input type="text" name="input" inputMode="decimal" placeholder="Giá input USD / 1 triệu token" required />
            <input type="text" name="output" inputMode="decimal" placeholder="Giá output USD / 1 triệu token" required />
            <input type="text" name="cache_read" inputMode="decimal" placeholder="Giá đọc cache USD / 1 triệu token (để trống nếu chưa rõ)" />
            <input type="text" name="cache_write" inputMode="decimal" placeholder="Giá ghi cache USD / 1 triệu token (để trống nếu chưa rõ)" />
            <input type="text" name="batch_discount" inputMode="decimal" placeholder="Hệ số Batch (vd 0.5; để trống = 1)" />
            <input type="text" name="usd_vnd" inputMode="decimal" placeholder="Tỷ giá USD→VND" required />
            <input type="text" name="source_ref" placeholder="Link trang giá chính thức + ngày kiểm tra" required />
            <button className="small primary">Lưu giá</button>
          </form>
        )}
      </section>

      <section className="card">
        <h2>Lịch chạy (giờ Việt Nam)</h2>
        <ul className="list">{d.schedules.map((s) => (
          <li key={s.id}>
            <div className="row between"><span className="item-title">{s.name}</span><span className="mono">{s.cron} · {s.workflow_id}</span></div>
            <div className="muted">{s.enabled ? "Đang bật" : "Đang tắt"}{s.last_fired_for && <> · lần gần nhất <When d={s.last_fired_for} /></>} · tham số {JSON.stringify(s.params)}</div>
            {edit && (
              <form action={scheduleToggleAction} className="row" style={{ marginTop: 4 }}>
                <Hidden name="id" value={s.id} />
                <input type="text" name="params" defaultValue={JSON.stringify(s.params)} aria-label="Tham số JSON" className="mono" style={{ flex: "2 1 200px" }} />
                <label className="check"><input type="checkbox" name="enabled" defaultChecked={s.enabled} /> Bật</label>
                <button className="small">Lưu</button>
              </form>
            )}
          </li>
        ))}</ul>
      </section>
    </>
  );
}
