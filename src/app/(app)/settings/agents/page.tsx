import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { agentConfigAction, setModelPriceAction, scheduleToggleAction } from "@/app/actions/domain";
import { Flash, PageHead, BackLink, Hidden, When } from "@/components/ui";
import { fmtVnd } from "@/lib/util";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function AgentsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("settings.read");
  const d = await db(u, async (c) => ({
    agents: (await c.query("select * from kmc.agent_configs where is_current order by agent_id")).rows,
    prices: (await c.query("select * from kmc.model_prices order by provider, model")).rows,
    schedules: (await c.query("select * from kmc.schedules order by name")).rows,
  }));
  const edit = can(u.role, "agent.config");
  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/settings">Cài đặt</BackLink>
      <PageHead title="Agent, model & lịch" sub="Mỗi thay đổi tạo phiên bản cấu hình mới; mỗi lượt chạy ghi phiên bản đã dùng." />
      <div className="banner warn">AI thật chỉ chạy khi đủ 4 điều kiện: Agent có provider+model, giá model đã nhập (có link nguồn), API key đặt ở máy chủ, và CEO đã duyệt hạn mức ngân sách. Thiếu một điều kiện → Agent chạy bằng luật hoặc bị chặn, không gọi model.</div>

      <section className="card">
        <h2>10 Agent</h2>
        <ul className="list">{d.agents.map((a) => (
          <li key={a.id}>
            <div className="row between"><span className="item-title">{a.agent_id} · {a.name}</span><span>{a.enabled ? <span className="chip ok">Bật</span> : <span className="chip">Tắt</span>} <span className="chip">{a.priority}</span> <span className="chip">v{a.version}</span></span></div>
            <div className="muted">{a.mission}</div>
            <div className="muted">Model: {a.provider ? `${a.provider}/${a.model}` : "chưa cấu hình (chạy bằng luật)"} · tier {a.model_tier} · trần {fmtVnd(a.daily_cap_vnd)}/ngày · công cụ: {a.tools.join(", ")}</div>
            {edit && (
              <form action={agentConfigAction} className="row" style={{ marginTop: 6 }}>
                <Hidden name="agent_id" value={a.agent_id} />
                <select name="provider" defaultValue={a.provider ?? ""} aria-label="Provider" style={{ flex: "1 1 110px" }}><option value="">Không dùng AI</option><option value="anthropic">anthropic</option><option value="openai">openai</option></select>
                <input type="text" name="model" defaultValue={a.model ?? ""} placeholder="Model ID đã kiểm tra" aria-label="Model" style={{ flex: "2 1 160px" }} />
                <label className="check"><input type="checkbox" name="enabled" defaultChecked={a.enabled} /> Bật</label>
                <button className="small">Lưu</button>
              </form>
            )}
            <details><summary className="muted">System prompt {a.prompt_version}</summary><pre className="mono" style={{ whiteSpace: "pre-wrap" }}>{a.system_prompt}</pre></details>
          </li>
        ))}</ul>
      </section>

      <section className="card">
        <h2>Giá model (bắt buộc trước khi gọi thật)</h2>
        {d.prices.length === 0 ? <p className="muted">Chưa có giá nào → không gọi model thật.</p> : (
          <div className="table-wrap"><table><thead><tr><th>Model</th><th className="num">Input USD/1M tok</th><th className="num">Output USD/1M tok</th><th className="num">Tỷ giá</th><th>Nguồn</th><th>Cập nhật</th></tr></thead>
            <tbody>{d.prices.map((p) => <tr key={p.provider + p.model}><td className="mono">{p.provider}/{p.model}</td><td className="num">{p.input_usd_per_mtok}</td><td className="num">{p.output_usd_per_mtok}</td><td className="num">{p.usd_vnd}</td><td className="muted" style={{ wordBreak: "break-all" }}>{p.source_ref}</td><td><When d={p.updated_at} /></td></tr>)}</tbody></table></div>
        )}
        {edit && (
          <form action={setModelPriceAction} className="grid two" style={{ marginTop: 8 }}>
            <select name="provider" aria-label="Provider"><option value="anthropic">anthropic</option><option value="openai">openai</option></select>
            <input type="text" name="model" placeholder="Model ID" required />
            <input type="text" name="input" inputMode="decimal" placeholder="Giá input USD / 1 triệu token" required />
            <input type="text" name="output" inputMode="decimal" placeholder="Giá output USD / 1 triệu token" required />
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
