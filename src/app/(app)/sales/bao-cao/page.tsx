/* Báo cáo Sales ngày (D41-24): số liệu do code tính + nhận định A01 (chạy gói Max ban đêm). Có nội dung Zalo → chỉ CEO và Quản trị. */
import { redirect } from "next/navigation";
import { canViewAllZalo } from "@/v41/zalo/access";
import { requirePage, db } from "@/lib/session";
import { PageHead, Empty, BackLink } from "@/components/ui";
import { latestSalesReports, careStats, digestStats, reportDay } from "@/v41/digest";

type Row = { sales: string; channel: string; khach_nhan: number; khach_moi: number; tin_khach: number; tin_kavix: number; chua_tra_loi: number };
type Body = { tong_quan: string; theo_sales: { sales: string; nhan_dinh: string; khach_nong: string[]; khach_bi_bo_quen: string[]; rui_ro: string[] }[]; viec_can_ceo: string[]; so_lieu: Row[] };
const KENH: Record<string, string> = { messenger: "Messenger", zalo: "Zalo" };
const vn = (d: string) => d.split("-").reverse().join("/");
const cell: React.CSSProperties = { padding: "6px 10px", borderBottom: "1px solid var(--line)", textAlign: "left" };

export default async function SalesReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const u = await requirePage("crm.read");
  if (!canViewAllZalo({ role: u.role })) redirect("/sales?denied=sales.report");
  const d = await db(u, async (c) => {
    const reports = await latestSalesReports(c, 14);
    const pick = reports.find((r) => r.ngay === sp.d) ?? reports[0] ?? null;
    const live = pick ? null : await digestStats(c, reportDay());
    return { reports, pick, live, care: await careStats(c) };
  });
  const body = d.pick?.body as Body | undefined;
  const rows: Row[] = body?.so_lieu ?? (d.live?.theo_sales as Row[] | undefined) ?? [];
  return (
    <div>
      <BackLink href="/sales">Bán hàng</BackLink>
      <PageHead title="Báo cáo Sales ngày" sub="Messenger + Zalo: số liệu do hệ thống đếm, nhận định do A01 đọc hội thoại ban đêm (gói Claude Max). Chỉ CEO và Quản trị xem." />
      {d.reports.length > 0 && (
        <p className="muted" style={{ margin: "0 0 12px" }}>Ngày: {d.reports.map((r, i) => (
          <a key={r.ngay} href={`/sales/bao-cao?d=${r.ngay}`} style={{ marginRight: 8, fontWeight: r.ngay === d.pick?.ngay ? 700 : 400 }}>{vn(r.ngay)}{i === 0 ? " (mới nhất)" : ""}</a>))}</p>
      )}
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Hội thoại {d.pick ? `ngày ${vn(d.pick.ngay)}` : `hôm qua (${vn(d.live!.ngay)}, chưa có nhận định A01)`}</h3>
        {rows.length ? (
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead><tr>{["Sales", "Kênh", "Khách nhắn", "Khách mới", "Tin khách", "Tin Kavix", "Chưa trả lời"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => <tr key={r.sales + r.channel}><td style={cell}><b>{r.sales}</b></td><td style={cell}>{KENH[r.channel] ?? r.channel}</td>
              <td style={cell}>{r.khach_nhan}</td><td style={cell}>{r.khach_moi}</td><td style={cell}>{r.tin_khach}</td><td style={cell}>{r.tin_kavix}</td><td style={cell}>{r.chua_tra_loi}</td></tr>)}</tbody>
          </table>
        ) : <Empty>Chưa có hội thoại.</Empty>}
      </section>
      <section className="card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>Chăm sóc khách (hiện tại)</h3>
        {d.care.length ? (
          <table style={{ borderCollapse: "collapse", width: "100%" }}>
            <thead><tr>{["Người phụ trách", "Việc chăm sóc mở", "Quá hạn", "Khách quá hạn liên hệ lần đầu"].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
            <tbody>{d.care.map((r) => <tr key={r.sales}><td style={cell}><b>{r.sales}</b></td><td style={cell}>{r.viec_mo}</td><td style={cell}>{r.viec_qua_han}</td><td style={cell}>{r.lead_qua_han}</td></tr>)}</tbody>
          </table>
        ) : <Empty>Không có việc chăm sóc đang mở.</Empty>}
      </section>
      {body && (
        <section className="card">
          <h3 style={{ marginTop: 0 }}>Nhận định A01</h3>
          <p>{body.tong_quan}</p>
          {body.theo_sales.map((s) => (
            <div key={s.sales} style={{ marginTop: 12 }}>
              <b>{s.sales}</b>: {s.nhan_dinh}
              <ul>
                {s.khach_nong.map((x) => <li key={"n" + x}>Khách nóng: {x}</li>)}
                {s.khach_bi_bo_quen.map((x) => <li key={"q" + x}>Bị bỏ quên: {x}</li>)}
                {s.rui_ro.map((x) => <li key={"r" + x}>Rủi ro: {x}</li>)}
              </ul>
            </div>
          ))}
          {body.viec_can_ceo.length > 0 && <><b>Việc cần CEO</b><ul>{body.viec_can_ceo.map((x) => <li key={x}>{x}</li>)}</ul></>}
        </section>
      )}
    </div>
  );
}
