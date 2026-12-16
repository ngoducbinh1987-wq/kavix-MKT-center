import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { Flash, PageHead, Empty } from "@/components/ui";
import { fmtVnd } from "@/lib/util";
import { rmSettings } from "@/rm/gate";
import { maxOverview, spendToday, atRisk, agentTable, decisionHistory, designerProposals, type Period } from "@/rm/report";
import { ENFORCE_GROUPS, PRIORITY_LABEL, SOURCE_LABEL, type Priority } from "@/rm/policy";
import type { WindowState } from "@/rm/quota";
import { rmModeAction, rmOperatorAction, rmEmergencyAction, rmFinanceAction, rmAccountAction, rmManualQuotaAction } from "@/app/actions/rm";

type SP = Promise<Record<string, string | string[] | undefined>>;
const n = (x: number | string | null | undefined) => (x === null || x === undefined ? "N/A" : new Intl.NumberFormat("vi-VN").format(Math.round(Number(x))));
const vn = (d: Date | string | null | undefined) => (d ? new Date(d).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit" }) : "chưa xác định");
const ORIGIN_CLS: Record<string, string> = { VERIFIED: "ok", MANUAL: "info", ESTIMATED: "warn", UNKNOWN: "bad" };
const DEC_CLS: Record<string, string> = { RUN: "ok", DEFER: "warn", BLOCK: "bad", HUMAN_HANDOFF: "info" };
const OPS = [
  { op: "auto", label: "Auto", hint: "Điều phối theo chính sách" },
  { op: "ceo_priority", label: "Ưu tiên CEO", hint: "Chỉ hoãn việc nền dùng chung Max/Anthropic nặng với CEO" },
  { op: "saver", label: "Tiết kiệm", hint: "Chỉ P0–P2 và P3 gần hạn" },
  { op: "pause_background", label: "Tạm dừng việc nền", hint: "Hoãn P2–P5; Sales và CEO vẫn chạy" },
];
const GROUP_LABEL: Record<string, string> = { max: "Max (phiên A01 trên VPS)", api_background: "Việc nền API", creative: "Creative Studio (A13/A14)", sales: "Sales AI (P1)" };

function Win({ w, label }: { w: WindowState; label: string }) {
  const pct = w.remainingPct;
  return (
    <div style={{ marginBottom: 8 }}>
      <div className="row between"><span>{label}</span><span className="mono">{pct === null ? "chưa xác định" : `còn ${pct}%`}</span></div>
      <div className="meter" role="meter" aria-valuenow={pct ?? 0} aria-valuemin={0} aria-valuemax={100}><span className={pct === null ? "bad" : pct <= 25 ? "bad" : pct <= 40 ? "warn" : ""} style={{ width: `${pct ?? 0}%` }} /></div>
      <div className="muted" style={{ fontSize: 12 }}>
        <span className={`chip ${ORIGIN_CLS[w.origin]}`}>{w.origin}</span>{w.stale && <span className="chip warn">quá hạn</span>} reset {vn(w.resetsAt)} · đo {vn(w.measuredAt)}{w.why ? ` · ${w.why}` : ""}
      </div>
    </div>
  );
}

export default async function AiResourcesPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage("metrics.read");
  const period = (["day", "week", "cycle"].includes(String(sp.period)) ? sp.period : "day") as Period;
  const pick = (k: string) => (typeof sp[k] === "string" && /^[\w:-]{1,40}$/.test(sp[k] as string) ? (sp[k] as string) : undefined);
  const f = { period, provider: pick("provider"), agent: pick("agent"), taskType: pick("type"), status: pick("status") };
  const d = await db(u, async (c) => {
    const s = await rmSettings(c);
    return {
      s, mx: await maxOverview(c, s), spend: await spendToday(c, s), risk: await atRisk(c), table: await agentTable(c, f),
      hist: await decisionHistory(c, f.agent ?? null, 30), design: await designerProposals(c),
      funds: (await c.query(`select scope, limit_amount::float l, spent::float sp, reserved::float rs from kmc.budgets
         where approved_by is not null and period_start = kmc.budget_period(scope) and (scope in ('ai:day','ai:month') or scope like 'ai:bg:%' or scope like 'ai:agent:%') order by scope`)).rows,
      report: (await c.query("select day, body, created_at from kmc.rm_reports order by day desc limit 1")).rows[0] ?? null,
      shadow: (await c.query(`select decision, count(*)::int n from kmc.rm_decisions where created_at > now() - interval '7 days' group by 1`)).rows,
    };
  });
  const ceo = can(u.role, "budget.set"), ops = can(u.role, "killswitch.set");
  const { s, mx, spend } = d;
  const modeCls = s.mode === "enforce" ? "bad" : s.mode === "shadow" ? "info" : "";
  return (
    <>
      <Flash sp={sp} />
      <PageHead title="Tài nguyên AI" sub="Điều phối bằng code: bảo vệ thời gian CEO, phục vụ khách đang chờ, giảm chi phí trên mỗi kết quả đạt chuẩn. Giờ Việt Nam.">
        <span className={`chip ${modeCls}`}>{s.mode.toUpperCase()}{s.mode === "enforce" ? `: ${s.enforce.map((g) => GROUP_LABEL[g]).join(", ")}` : ""}</span>
        <span className="chip">{OPS.find((o) => o.op === s.operator)?.label}</span>
        {s.emergency?.active && <span className="chip bad">DỪNG KHẨN: {s.emergency.scope}</span>}
      </PageHead>

      <div className="grid three">
        <section className="card">
          <h2>CEO còn bao nhiêu hạn mức Max?</h2>
          <Win w={mx.st.five} label="Phiên 5 giờ" />
          <Win w={mx.st.week} label="Tuần (7 ngày)" />
          <p className="muted" style={{ fontSize: 12 }}>
            Dự báo tuần tại mốc reset: {mx.weekFc.pct === null ? "chưa xác định" : `còn ~${mx.weekFc.pct}%`} (tin cậy {mx.weekFc.confidence}{mx.burn !== null ? `, tốc độ ${mx.burn}%/giờ` : ", chưa đủ 2 số đo"}).
            {mx.accounts > 1 && <><br /><b>Cảnh báo:</b> có số đo từ {mx.accounts} tài khoản — chỉ dùng tài khoản đã đăng ký.</>}
            <br />Không quy đổi % Max sang tiền. Qua mốc reset chờ số đo mới.
          </p>
        </section>
        <section className="card">
          <h2>Hôm nay phát sinh bao nhiêu tiền ngoài credits?</h2>
          <div className="kpis">
            <div><b>{spend.outsideCredits === null ? "chưa đối soát" : fmtVnd(spend.outsideCredits)}</b><span>Ngoài credits</span></div>
            <div><b>{fmtVnd(spend.total)}</b><span>Theo đơn giá</span></div>
            <div><b>{fmtVnd(spend.reserved)}</b><span>Đang giữ chỗ</span></div>
          </div>
          {spend.rows.length === 0 ? <Empty>Chưa có lượt gọi API trả phí hôm nay.</Empty> : (
            <ul style={{ paddingLeft: 18, margin: "4px 0" }}>{spend.rows.map((r) => <li key={r.provider}>{SOURCE_LABEL[r.source as keyof typeof SOURCE_LABEL] ?? r.provider}: <b>{fmtVnd(r.cost)}</b> · {r.calls} lượt · credits bù {r.credits_offset === null ? "chưa đối soát" : fmtVnd(r.credits_offset)}{r.shared_external && <span className="chip warn">dùng chung với hệ thống ngoài</span>}</li>)}</ul>
          )}
          {spend.unknown > 0 && <p className="chip bad">{spend.unknown} khoản chi phí chưa rõ — chờ đối soát (đang chặn chi tiếp trên trần liên quan)</p>}
        </section>
        <section className="card">
          <h2>Việc nào có nguy cơ trễ, vì sao?</h2>
          {d.risk.length === 0 ? <Empty>Không có việc hạn trong 24 giờ đang chờ/hoãn.</Empty> : (
            <ul style={{ paddingLeft: 18, margin: "4px 0" }}>{d.risk.map((r) => <li key={r.id}><b>{r.title.slice(0, 70)}</b> · {r.agent_id} · hạn {vn(r.due_at)}<br /><span className="muted">{r.rm_reason ? `RM: ${r.rm_reason}${r.next_check ? `, xét lại ${vn(r.next_check)}` : ""}` : (r.last_error ?? r.status).slice(0, 120)}</span></li>)}</ul>
          )}
        </section>
      </div>

      <section className="card">
        <h2>Điều khiển</h2>
        <div className="row" style={{ flexWrap: "wrap", gap: 8 }}>
          {OPS.map((o) => (
            <form key={o.op} action={rmOperatorAction}><input type="hidden" name="op" value={o.op} />
              <button className={`btn small${s.operator === o.op ? " primary" : ""}`} disabled={!ops} title={o.hint}>{o.op === "auto" && s.operator !== "auto" ? "Tiếp tục (Auto)" : o.label}</button>
            </form>
          ))}
        </div>
        <p className="muted" style={{ fontSize: 12 }}>{OPS.find((o) => o.op === s.operator)?.hint}. Sales AI và tác vụ API có nguồn riêng vẫn chạy theo SLA.</p>
        {s.emergency?.active ? (
          <form action={rmEmergencyAction} className="row"><input type="hidden" name="active" value="0" /><input type="hidden" name="scope" value={s.emergency.scope} />
            <span className="chip bad">Dừng khẩn: {s.emergency.scope} — {s.emergency.reason}</span>
            <button className="btn small" disabled={!ceo}>Mở lại (chỉ CEO)</button>
          </form>
        ) : (
          <form action={rmEmergencyAction} className="row" style={{ flexWrap: "wrap", gap: 6 }}><input type="hidden" name="active" value="1" />
            <label>Phạm vi <select style={{ width: "auto" }} name="scope" defaultValue="background">
              <option value="background">Việc nền (P2–P5)</option><option value="ai">Mọi lệnh gọi AI</option><option value="source:claude_max">Claude Max</option>
              <option value="source:anthropic_api">Anthropic API</option><option value="source:openai_api">OpenAI API</option><option value="source:image_api">API ảnh</option><option value="pool:design">Thiết kế (A13/A14)</option><option value="all">Toàn bộ</option>
            </select></label>
            <input name="reason" placeholder="Lý do" maxLength={200} />
            <input name="confirm" placeholder="Gõ DUNG" maxLength={10} style={{ width: 90 }} />
            <button className="btn small danger" disabled={!ops}>Dừng khẩn</button>
          </form>
        )}
        <p className="muted" style={{ fontSize: 12 }}>Dừng khẩn chặn lệnh gọi MỚI trong phạm vi chọn; lượt đang chạy không hủy được giữa chừng, được giữ checkpoint và đối soát chi phí. Phạm vi "Toàn bộ" của kill switch hệ thống vẫn ở Cài đặt.</p>
      </section>

      <section className="card">
        <h2>Theo từng AI</h2>
        <form className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          <select style={{ width: "auto" }} name="period" defaultValue={period}><option value="day">Hôm nay</option><option value="week">7 ngày</option><option value="cycle">Chu kỳ (tháng)</option></select>
          <select style={{ width: "auto" }} name="provider" defaultValue={f.provider ?? ""}><option value="">Mọi provider</option><option value="anthropic">anthropic</option><option value="openai">openai</option><option value="gemini">gemini</option></select>
          <input name="agent" placeholder="Agent (A01…)" defaultValue={f.agent ?? ""} style={{ width: 110 }} />
          <input name="type" placeholder="Loại việc" defaultValue={f.taskType ?? ""} style={{ width: 120 }} />
          <select style={{ width: "auto" }} name="status" defaultValue={f.status ?? ""}><option value="">Mọi quyết định</option><option>RUN</option><option>DEFER</option><option>BLOCK</option><option>HUMAN_HANDOFF</option></select>
          <button className="btn small">Lọc</button>
        </form>
        {d.table.length === 0 ? <Empty>Chưa có dữ liệu trong kỳ.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>AI</th><th>Provider</th><th>Job</th><th>Phiên Max</th><th>Tỷ lệ đạt</th><th>Token vào/ra/cache</th><th>Đã dùng</th><th>Giữ chỗ</th><th>Trần còn</th><th>p95</th><th>Retry</th><th>Hoãn/chặn (lý do gần nhất)</th><th>Xét lại</th></tr></thead>
            <tbody>{d.table.map((r) => (
              <tr key={`${r.agent_id}-${r.provider}`}>
                <td><a href={`?period=${period}&agent=${r.agent_id}#hist`}>{r.agent_id}</a></td><td>{r.provider}</td><td>{r.jobs}</td><td>{r.max_runs || "—"}</td>
                <td>{r.pass_rate === null ? "N/A" : `${Math.round(r.pass_rate * 100)}%`}</td><td className="mono">{n(r.tin)}/{n(r.tout)}/{n(r.tcache)}</td>
                <td>{fmtVnd(r.cost)}</td><td>{fmtVnd(r.reserved)}</td><td>{r.cap_left === null ? "N/A" : fmtVnd(r.cap_left)}</td>
                <td>{r.p95 ? `${(Number(r.p95) / 1000).toFixed(1)} s` : "N/A"}</td><td>{Math.round(r.retry_rate * 100)}%</td>
                <td>{r.rm_not_run ? `${r.rm_not_run} (${r.last_reason})` : "—"}</td><td>{r.next_check ? vn(r.next_check) : "—"}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <div className="grid two">
        <section className="card">
          <h2>A13 / A14 — đề xuất hạn mức ngày mai</h2>
          {d.design.map((a) => (
            <div key={a.agent} style={{ marginBottom: 10 }}>
              <b>{a.agent}</b> <span className="muted">{a.role}</span><br />
              Việc còn: {a.jobs_open} · hôm nay {fmtVnd(a.today_cost)} ({a.today_calls} lượt) · chi phí/kết quả đạt: {a.cost_per_ok === null ? "N/A" : fmtVnd(a.cost_per_ok)} · trần đã duyệt {a.cap === null ? "chưa có" : fmtVnd(a.cap)}<br />
              Đề xuất: <b>{a.proposal.amount === null ? "chưa xác định" : fmtVnd(a.proposal.amount)}</b> {a.proposal.estimated && <span className="chip warn">ước tính</span>} <span className="muted">{a.proposal.why}</span>
            </div>
          ))}
          <p className="muted" style={{ fontSize: 12 }}>GPT là bên duyệt ảnh duy nhất; thiếu quỹ hoặc GPT lỗi → ảnh ở PENDING_GPT_REVIEW, không tự đăng. Tối đa 2 vòng sửa.</p>
        </section>
        <section className="card">
          <h2>Quỹ đang áp dụng</h2>
          {d.funds.map((b) => {
            const used = b.sp + b.rs, pct = b.l ? Math.min(100, (used / b.l) * 100) : 100;
            return <div key={b.scope}><div className="row between"><span className="mono">{b.scope}{b.scope.startsWith("ai:bg:") ? " (hạn mức nền RM)" : ""}</span><span className="mono">{fmtVnd(used)} / {fmtVnd(b.l)}</span></div>
              <div className="meter"><span className={pct >= 90 ? "bad" : pct >= 75 ? "warn" : ""} style={{ width: `${pct}%` }} /></div></div>;
          })}
          <p className="muted" style={{ fontSize: 12 }}>Cảnh báo trong KMC ở 50/75/90/100%. Từ 90% ngừng việc tùy chọn; 100% chặn giữ chỗ mới.</p>
        </section>
      </div>

      <section className="card" id="hist">
        <h2>Lịch sử quyết định {f.agent ? `— ${f.agent}` : ""}</h2>
        <p className="muted" style={{ fontSize: 12 }}>7 ngày: {d.shadow.map((x) => `${x.decision} ${x.n}`).join(" · ") || "chưa có"}. SHADOW = quyết định dự kiến, chưa thực thi. Không lưu prompt, nội dung khách hay khóa.</p>
        {d.hist.length === 0 ? <Empty>Chưa có quyết định.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Lúc</th><th>AI</th><th>Việc</th><th>Ưu tiên</th><th>Nguồn</th><th>Ước tính</th><th>Quyết định</th><th>Lý do</th><th>Xét lại</th></tr></thead>
            <tbody>{d.hist.map((h, i) => (
              <tr key={i}><td>{vn(h.created_at)}</td><td>{h.agent_id}</td><td>{h.purpose}<br /><span className="muted">{h.task_type} · {h.weight}</span></td>
                <td title={PRIORITY_LABEL[h.priority as Priority]}>{h.priority}</td><td>{h.source}<br /><span className="muted">{h.model ?? ""}</span></td><td>{fmtVnd(h.est)}</td>
                <td><span className={`chip ${DEC_CLS[h.decision]}`}>{h.decision}</span>{!h.applied && <span className="chip">{h.mode === "shadow" ? "dự kiến" : "chưa áp"}</span>}</td>
                <td style={{ maxWidth: 360 }}>{h.reason_code}: {h.explanation}</td><td>{h.next_check_at ? vn(h.next_check_at) : "—"}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Báo cáo 06:30</h2>
          {!d.report ? <Empty>Chưa có báo cáo (tạo tự động lúc 06:30 khi RM không ở OFF).</Empty> : (
            <>
              <p className="muted">{String(d.report.day).slice(0, 10)} · lập lúc {vn(d.report.created_at)}</p>
              <ul style={{ paddingLeft: 18, margin: "4px 0" }}>{(d.report.body.actions as string[]).map((a, i) => <li key={i}>{a}</li>)}</ul>
              <p className="muted" style={{ fontSize: 12 }}>Hoãn/chặn 12 giờ: {(d.report.body.deferred as { reason_code: string; n: number }[]).map((x) => `${x.reason_code} ${x.n}`).join(" · ") || "không"}</p>
            </>
          )}
        </section>
        <section className="card">
          <h2>Nhập số đo / cấu hình</h2>
          <form action={rmManualQuotaAction} className="row" style={{ flexWrap: "wrap", gap: 6 }}>
            <select style={{ width: "auto" }} name="window"><option value="five_hour">Phiên 5 giờ</option><option value="seven_day">Tuần</option></select>
            <input name="used" placeholder="% đã dùng (/status)" style={{ width: 140 }} />
            <input name="resets_at" type="datetime-local" title="Mốc reset (giờ VN)" />
            <input name="valid_hours" placeholder="Hạn dùng (giờ, ≤6)" defaultValue="2" style={{ width: 120 }} />
            <button className="btn small" disabled={!ops}>Nhập tay (MANUAL)</button>
          </form>
          {ceo && (
            <>
              <form action={rmModeAction} className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                <select style={{ width: "auto" }} name="mode" defaultValue={s.mode}><option value="off">OFF</option><option value="shadow">SHADOW</option><option value="enforce">ENFORCE</option></select>
                {ENFORCE_GROUPS.map((g) => <label key={g} style={{ fontSize: 12 }}><input type="checkbox" name="enforce" value={g} defaultChecked={s.enforce.includes(g)} /> {GROUP_LABEL[g]}</label>)}
                <button className="btn small">Lưu chế độ</button>
              </form>
              <form action={rmAccountAction} className="row" style={{ gap: 6, marginTop: 8 }}>
                <input name="label" placeholder="Nhãn tài khoản Max (trùng KMC_RM_ACCOUNT_LABEL)" style={{ minWidth: 260 }} />
                <button className="btn small">Đăng ký tài khoản</button>
              </form>
              <form action={rmFinanceAction} className="row" style={{ flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                <select style={{ width: "auto" }} name="source"><option value="anthropic_api">Anthropic API</option><option value="openai_api">OpenAI API</option></select>
                <input name="balance" placeholder="Số dư khả dụng (đ)" style={{ width: 150 }} />
                <input name="cycle_end" placeholder="Hết chu kỳ YYYY-MM-DD" style={{ width: 170 }} />
                <label style={{ fontSize: 12 }}><input type="checkbox" name="credits_only" value="1" /> Đã xác minh chỉ dùng credits (không auto-reload/mua thêm)</label>
                <label style={{ fontSize: 12 }}><input type="checkbox" name="shared" value="1" /> Có hệ thống ngoài dùng chung tổ chức API</label>
                <button className="btn small">Lưu số dư</button>
              </form>
            </>
          )}
          <p className="muted" style={{ fontSize: 12 }}>Bộ thu statusLine tự gửi số đo VERIFIED (xem docs/rm/README.md). Số nhập tay có hạn dùng; thiếu số đo không bao giờ được coi là còn 100%.</p>
        </section>
      </div>
    </>
  );
}
