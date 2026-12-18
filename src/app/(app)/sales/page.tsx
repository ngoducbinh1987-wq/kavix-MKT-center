/* KMC — Bán hàng = Sales Workspace (17/12/2026): một màn hình tác nghiệp, 3 vùng — hàng đợi | hội thoại | hồ sơ khách.
   Trên cùng: 6 KPI (bấm để lọc hàng đợi) + dải tóm tắt; 17 chỉ số cũ, bảng Zalo trưởng phòng ở "Chi tiết chỉ số".
   Dữ liệu: DB hiện có, 0 lượt gọi AI. Chỉ tải tin của hội thoại đang chọn. Deep link /sales?c=<id> giữ nguyên.
   Quản trị khách hàng/cơ hội ở /crm/leads; phễu ở /pipeline — trang này không phải CRM thứ hai. */
import Link from "next/link";
import { requirePage, db } from "@/lib/session";
import { can } from "@/lib/rbac";
import { Flash, Hidden } from "@/components/ui";
import { salesBoard } from "@/v41/dashboard";
import { zaloManagerBoard, leadOptions } from "@/v41/zalo/view";
import { isSalesManager, canViewAllZalo, leadsByConvPhone } from "@/v41/zalo/access";
import { salesQueue, salesKpis, conversationDetail, leadSearch, parseFilters, filterQuery } from "@/v41/workspace";
import type { RuleCtx } from "@/v41/workspace_rules";
import { setSalesDrafting } from "@/app/actions/sales";
import { KpiStrip, QueuePane, ConversationPane, NoConversation, ProfilePane, type Perm } from "@/components/sales/workspace";
import { SummaryStrip } from "@/components/sales/summary";

export default async function SalesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  const f = parseFilters(sp);
  const sel = sp.c && /^[0-9a-f-]{36}$/.test(sp.c) ? sp.c : null;
  const kv = sp.kv === "one" ? "one" : "all";   // khách nhiều kênh: mặc định xem gộp mọi kênh, "one" = chỉ kênh đang chọn
  const lk = typeof sp.lk === "string" ? sp.lk.trim().slice(0, 60) : "";
  const showCost = u.role === "ceo" || u.role === "admin";
  const d = await db(u, async (c) => {
    const mgr = await isSalesManager(c, { userId: u.userId, role: u.role, orgId: u.orgId });
    // mgr (trưởng phòng/CEO): lọc theo người phụ trách + xem khách CRM của mọi Sales. Chat Zalo của người khác: chỉ CEO (D41-18).
    const v = { userId: u.userId, allZalo: canViewAllZalo({ role: u.role }), salesOnly: !mgr && u.role === "sales" };
    const settings = (await c.query("select key, value from kmc.org_settings where key in ('sales_channels','sales_ai')")).rows;
    const ch = settings.find((x) => x.key === "sales_channels")?.value ?? {};
    const ai = settings.find((x) => x.key === "sales_ai")?.value ?? {};
    const queue = await salesQueue(c, v, f);
    // Màn hình rộng: chưa chọn khách → mở sẵn khách ưu tiên nhất (chỉ tải 1 hội thoại). Điện thoại vẫn hiện danh sách trước.
    const shown = sel ?? queue.rows[0]?.id ?? null;
    const detail = shown ? await conversationDetail(c, v, shown, { merged: kv === "all" }) : null;
    const zleads = detail?.conv.channel === "zalo" ? (detail.conv.lead_id ? await leadOptions(c, detail.conv.lead_id) : await leadsByConvPhone(c, detail.conv.id)) : [];
    const lkRes = lk && detail?.conv.channel === "zalo" && !detail.conv.lead_id ? await leadSearch(c, v, lk) : [];
    const ks = detail ? (await c.query("select 1 from kmc.control_flags where active and scope in ('all','outreach','channel:' || $1) limit 1", [detail.conv.channel])).rowCount! > 0 : false;
    return {
      mgr, ch, ai, detail, zleads, lkRes, ks, queue, shown,
      kpis: await salesKpis(c, v, showCost),
      board: await salesBoard(c),
      zalo: await zaloManagerBoard(c, { userId: u.userId, role: u.role, orgId: u.orgId }),
      orphanQuotes: (await c.query(
        `select q.id, q.quote_ref, q.amount_vnd, q.items, q.required_role from kmc.quotes q where q.status = 'pending_approval' and q.conversation_id is null order by q.created_at limit 10`)).rows,
      owners: mgr ? (await c.query("select id, full_name from kmc.users where status = 'active' and (role in ('sales','ceo') or is_sales_lead) order by full_name")).rows as { id: string; full_name: string }[] : [],
    };
  });

  const approverRoles: string[] = ["ceo", ...((d.ai?.approver_roles as string[]) ?? [])];
  const conv = d.detail?.conv;
  const p: Perm = {
    role: u.role, isApprover: approverRoles.includes(u.role), isCeo: u.role === "ceo",
    canWrite: can(u.role, "approval.decide.send_external") || u.role === "sales",
    canPrice: can(u.role, "approval.decide.price_commit"), showAiMeta: showCost,
    canMode: ["ceo", "sales", "admin"].includes(u.role),
    canEditZalo: canViewAllZalo({ role: u.role }) || (!!conv && conv.owner_user_id === u.userId),
  };
  const chSend = !!conv && !!d.ch?.[conv.channel]?.send_enabled;
  const rc: RuleCtx = { now: Date.now(), isApprover: p.isApprover, isCeo: p.isCeo, channelSendOn: chSend, killSwitch: d.ks };
  const back = `/sales${filterQuery(f, { c: d.shown })}`;
  const listHref = `/sales${filterQuery(f)}`;

  return (
    <div className={`sw${sel ? " has-c" : ""}`}>
      <div className="sw-head">
        <div className="sw-title">
          <h1>Bán hàng</h1>
          <p>Hội thoại, chăm sóc và phê duyệt trong một màn hình · AI không tự gửi khách</p>
        </div>
        <div className="sw-head-acts">
          {u.role === "ceo" ? (
            <form action={setSalesDrafting}><Hidden name="on" value={d.ai?.drafting === true ? "0" : "1"} />
              <button className="small" title="Trần 10.000 đ/ngày · tin nháp chờ CEO duyệt, không tự gửi khách" aria-pressed={d.ai?.drafting === true}>
                <span className={`sw-dot ${d.ai?.drafting === true ? "on" : ""}`} aria-hidden />{`AI soạn nháp: ${d.ai?.drafting === true ? "bật" : "tắt"}`}
              </button></form>
          ) : <span className="sw-st gray"><span className={`sw-dot ${d.ai?.drafting === true ? "on" : ""}`} aria-hidden />AI soạn nháp {d.ai?.drafting === true ? "bật" : "tắt"}</span>}
          {canViewAllZalo({ role: u.role }) && <Link className="btn small" href="/sales/zalo/chat" prefetch={false} title="Xem chat Zalo của từng Sales (CEO, Quản trị; chỉ đọc)">Chat Zalo nhân viên</Link>}
          {canViewAllZalo({ role: u.role }) && <Link className="btn small sw-hide-sm" href="/sales/bao-cao" prefetch={false} title="Báo cáo Sales ngày: số liệu + nhận định A01 (CEO, Quản trị)">Báo cáo Sales</Link>}
          {["ceo", "admin"].includes(u.role) && <Link className="btn small sw-hide-sm" href="/sales/zalo" prefetch={false}>Nick Zalo</Link>}
          <Link className="btn small primary" href="/crm/leads" prefetch={false}>Mở CRM</Link>
        </div>
      </div>
      <Flash sp={sp} />
      <KpiStrip k={d.kpis} f={f} />
      <SummaryStrip k={d.kpis} b={d.board} zalo={d.zalo} orphanQuotes={d.orphanQuotes} showCost={showCost} canPrice={p.canPrice} zaloAdmin={["ceo", "admin"].includes(u.role)} zaloChat={canViewAllZalo({ role: u.role })}
        waitingHref={`/sales${filterQuery({ ...f, tab: "waiting", limit: 60 })}`} />
      <div className="sw-main" id="sw-main" data-profile="closed">
        <QueuePane rows={d.queue.rows} counts={d.queue.counts} f={f} selected={d.shown} selectedLead={d.detail?.conv.lead_id ?? null} owners={d.owners} mgr={d.mgr} />
        {d.detail ? (
          <>
            <ConversationPane d={d.detail} p={p} rc={rc} back={back} mobileBack={listHref} drafting={d.ai?.drafting === true} hrefFor={(id, k) => `/sales${filterQuery(f, { c: id, kv: k === "one" ? "one" : null })}`} />
            <ProfilePane d={d.detail} p={p} rc={rc} back={back} ai={d.ai} chSend={chSend} zleads={d.zleads} lk={lk} lkRes={d.lkRes} />
          </>
        ) : (
          <>
            <NoConversation msg={sel ? "Không tìm thấy hội thoại hoặc bạn không có quyền xem." : "Không có hội thoại trong mục này"} />
            <aside className="sw-profile sw-profile-empty" id="sw-profile" aria-label="Thông tin khách hàng"><div className="sw-pane-head"><h2>Thông tin khách hàng</h2></div><p className="sw-empty">Hồ sơ hiện khi chọn một khách.</p></aside>
          </>
        )}
      </div>
    </div>
  );
}
