import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { killSwitchAction } from "@/app/actions/core";
import { setBudgetAction, reconcileCostAction, orgSettingAction, dlqReplayAction, integrationModeAction, integrationTestAction } from "@/app/actions/domain";
import { TESTABLE } from "@/core/integration-test";
import { Flash, PageHead, Empty, When, Hidden } from "@/components/ui";
import { fmtVnd } from "@/lib/util";

type SP = Promise<Record<string, string | string[] | undefined>>;
const SCOPES = [["ai:day", "AI — mỗi ngày"], ["ai:month", "AI — mỗi tháng"], ...["A01", "A02", "A03", "A04", "A07", "A10"].map((a) => [`ai:agent:${a}:day`, `AI — ${a} mỗi ngày`]), ["ads:month", "Quảng cáo — mỗi tháng"]];
const MODES = ["disabled", "csv_import", "manual_export", "read", "write_staging", "write_production"];

export default async function SettingsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("settings.read");
  const d = await db(u, async (c) => ({
    flags: (await c.query("select * from kmc.control_flags order by scope")).rows,
    budgets: (await c.query("select * from kmc.budgets where period_start >= (current_date - 31) order by scope, period_start desc")).rows,
    unknown: (await c.query("select * from kmc.cost_reservations where status = 'unknown' order by created_at")).rows,
    integ: (await c.query("select * from kmc.integrations order by provider")).rows,
    settings: (await c.query("select * from kmc.org_settings where key in ('dealer_targets','lead_sla')")).rows,
    dlq: (await c.query("select * from kmc.dead_letters where replayed_at is null order by created_at desc limit 30")).rows,
    audit: (await c.query("select * from kmc.audit_logs order by id desc limit 60")).rows,
  }));
  const st = Object.fromEntries(d.settings.map((s) => [s.key, s]));
  const tgt = st.dealer_targets?.value ?? {};

  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Cài đặt & nhật ký">
        <Link className="btn small" href="/settings/agents">Agent & lịch</Link>
        <Link className="btn small" href="/settings/users">Người dùng</Link>
        <Link className="btn small" href="/settings/account">Tài khoản</Link>
      </PageHead>

      <section className="card" id="killswitch">
        <h2>Kill switch</h2>
        <p className="muted">Bật “all”: dừng nhận việc mới và chặn mọi ghi ra ngoài. Việc đã gửi đi sẽ được đối soát trước khi thử lại.</p>
        <ul className="list">{d.flags.map((f) => (
          <li key={f.scope}>
            <div className="row between"><b>{f.scope}</b>{f.active ? <span className="chip bad">ĐANG BẬT</span> : <span className="chip ok">Tắt</span>}</div>
            {f.reason && <div className="muted">{f.reason} · {f.set_by} · <When d={f.set_at} /></div>}
            {can(u.role, "killswitch.set") && (
              <form action={killSwitchAction} className="row" style={{ marginTop: 6 }}>
                <Hidden name="scope" value={f.scope} /><Hidden name="active" value={f.active ? "off" : "on"} />
                {!f.active && <input type="text" name="reason" placeholder="Lý do" required style={{ flex: "1 1 160px" }} />}
                <button className={`small ${f.active ? "" : "danger"}`}>{f.active ? "Tắt kill switch" : "Bật kill switch"}</button>
              </form>
            )}
          </li>
        ))}</ul>
      </section>

      <section className="card" id="budget">
        <h2>Ngân sách (fail closed)</h2>
        <p className="muted">Chưa có hạn mức được CEO duyệt → mọi lệnh gọi AI trả phí bị chặn. Chi phí tính từ số token API trả về × bảng giá đã xác minh, không do model tự khai.</p>
        {d.budgets.length === 0 ? <Empty>Chưa có hạn mức nào — AI trả phí đang bị chặn.</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Phạm vi</th><th>Kỳ</th><th className="num">Hạn mức</th><th className="num">Đã chi</th><th className="num">Giữ chỗ</th><th>Duyệt bởi</th></tr></thead>
            <tbody>{d.budgets.map((b) => <tr key={b.id}><td>{b.scope}</td><td>{new Date(b.period_start).toLocaleDateString("vi-VN")}</td><td className="num">{fmtVnd(b.limit_amount)}</td><td className="num">{fmtVnd(b.spent)}</td><td className="num">{fmtVnd(b.reserved)}</td><td>{b.approved_by ? "CEO" : <span className="chip warn">Chưa duyệt</span>}</td></tr>)}</tbody></table></div>
        )}
        {can(u.role, "budget.set") && (
          <form action={setBudgetAction} className="row" style={{ marginTop: 8 }}>
            <select name="scope" aria-label="Phạm vi" style={{ flex: "1 1 160px" }}>{SCOPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <input type="text" name="limit" inputMode="numeric" placeholder="Hạn mức (đ)" required style={{ flex: "1 1 120px" }} />
            <button className="small primary">CEO duyệt hạn mức</button>
          </form>
        )}
        {d.unknown.length > 0 && (
          <div className="banner bad" style={{ marginTop: 10 }}>
            {d.unknown.length} lượt gọi AI chưa rõ chi phí (mất kết nối giữa chừng). Chi tiêu AI đang bị chặn cho đến khi đối soát.
            {can(u.role, "agent.config") && d.unknown.map((r) => (
              <form key={r.id} action={reconcileCostAction} className="row" style={{ marginTop: 6 }}>
                <Hidden name="id" value={r.id} /><span className="muted">Giữ chỗ {fmtVnd(r.amount)} · <When d={r.created_at} /></span>
                <input type="text" name="actual" inputMode="decimal" placeholder="Chi phí thực (đ) theo usage nhà cung cấp" style={{ flex: "1 1 160px" }} required />
                <button className="small">Đối soát</button>
              </form>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2>Quy tắc kinh doanh {st.dealer_targets?.status === "approved" ? <span className="chip ok">Đã chốt</span> : <span className="chip warn">Chờ CEO chốt</span>}</h2>
        <form action={orgSettingAction} className="stack">
          <Hidden name="key" value="dealer_targets" />
          <label htmlFor="pri">Tỉnh mục tiêu chính (25 điểm)</label><input id="pri" type="text" name="primary" defaultValue={(tgt.primary ?? []).join(", ")} placeholder="Hưng Yên, Hà Nội" />
          <label htmlFor="sec">Tỉnh mục tiêu phụ (15 điểm)</label><input id="sec" type="text" name="secondary" defaultValue={(tgt.secondary ?? []).join(", ")} />
          {can(u.role, "budget.set") && <label className="check"><input type="checkbox" name="approve" /> CEO chốt</label>}
          <button className="small">Lưu</button>
        </form>
        <div className="divider" />
        <form action={orgSettingAction} className="row">
          <Hidden name="key" value="lead_sla" />
          <label htmlFor="sla" style={{ margin: 0 }}>SLA liên hệ lead đầu tiên (giờ)</label>
          <input id="sla" type="text" inputMode="numeric" name="first_contact_hours" defaultValue={st.lead_sla?.value?.first_contact_hours ?? 24} style={{ width: 90 }} />
          {can(u.role, "budget.set") && <label className="check"><input type="checkbox" name="approve" /> Chốt</label>}
          <button className="small">Lưu</button>
          <span className="muted">{st.lead_sla?.status === "approved" ? "Đã chốt" : "Giả định — chờ Sales chốt"}</span>
        </form>
      </section>

      <section className="card" id="integrations">
        <h2>Kết nối</h2>
        <div className="table-wrap"><table><thead><tr><th>Nguồn</th><th>Chế độ</th><th>Tình trạng</th><th>Secret (tên biến)</th><th>Đồng bộ</th><th>Ghi chú</th><th></th></tr></thead>
          <tbody>{d.integ.map((i) => (
            <tr key={i.provider}>
              <td>{i.provider}</td>
              <td>{can(u.role, "integration.manage") ? (
                <form action={integrationModeAction} className="row"><Hidden name="provider" value={i.provider} />
                  <select name="mode" defaultValue={i.mode} aria-label={`Chế độ ${i.provider}`} style={{ minWidth: 130 }}>{MODES.map((m) => <option key={m}>{m}</option>)}</select><button className="small">Lưu</button></form>
              ) : i.mode}</td>
              <td><span className={`chip ${i.health === "ok" ? "ok" : i.health === "error" ? "bad" : ""}`}>{i.health}</span></td>
              <td className="mono">{i.secret_ref ?? "—"}</td><td>{i.last_sync_at ? <When d={i.last_sync_at} /> : "—"}</td><td className="muted">{i.last_error}</td>
              <td>{can(u.role, "integration.manage") && TESTABLE.includes(i.provider) && (
                <form action={integrationTestAction}><Hidden name="provider" value={i.provider} /><button className="small">Kiểm tra</button></form>
              )}</td>
            </tr>
          ))}</tbody></table></div>
        <p className="muted" style={{ marginTop: 6 }}>Secret chỉ đặt trong biến môi trường máy chủ, không nhập ở giao diện, không gửi qua chat.</p>
      </section>

      <section className="card" id="dlq">
        <h2>Hàng đợi lỗi (DLQ)</h2>
        {d.dlq.length === 0 ? <Empty>Không có lỗi tồn đọng</Empty> : (
          <ul className="list">{d.dlq.map((x) => (
            <li key={x.id}><b>{x.source_type}</b> {x.reason} <When d={x.created_at} />
              {can(u.role, "dlq.replay") && <form action={dlqReplayAction} style={{ marginTop: 4 }}><Hidden name="id" value={x.id} /><button className="small">Chạy lại (đối soát trước)</button></form>}
              {x.source_type === "task" && <> · <Link href={`/tasks/${x.source_id}`}>Xem</Link></>}
            </li>
          ))}</ul>
        )}
      </section>

      {can(u.role, "audit.read") && (
        <section className="card">
          <h2>Nhật ký (60 mục gần nhất)</h2>
          <div className="table-wrap"><table><thead><tr><th>Thời gian</th><th>Người/Agent</th><th>Hành động</th><th>Đối tượng</th><th>Kết quả</th></tr></thead>
            <tbody>{d.audit.map((a) => <tr key={a.id}><td><When d={a.created_at} /></td><td className="mono">{a.actor}</td><td>{a.action}</td><td className="mono">{a.target_type}{a.target_id ? `:${String(a.target_id).slice(0, 12)}` : ""}</td><td>{a.result === "ok" ? "ok" : <span className="chip bad">{a.result}</span>}</td></tr>)}</tbody></table></div>
        </section>
      )}
    </>
  );
}
