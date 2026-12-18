/* Kế hoạch sáng tạo tuần (V4.3 P14): A01 đề xuất 2–3 chủ đề, người duyệt; trạng thái ảnh/video từng chủ đề. */
import Link from "next/link";
import { db } from "@/lib/session";
import { Empty, When } from "@/components/ui";
import { PILLARS, isoWeek, loadPlans } from "@/creative/plan";
import { decideCreativePlanAction } from "@/app/actions/creative";
import { vnd, type Perm, type U } from "./shared";

const ST: Record<string, string> = { proposal: "Chờ duyệt", approved: "Đã duyệt", rejected: "Bị loại" };
const IMG: Record<string, string> = { cho: "Chờ đến ngày", dang: "Đang dựng", xong: "A14 đã duyệt", loi: "Chưa đạt", bo_qua: "Bỏ qua" };

export async function PlanCard({ u, perm }: { u: U; perm: Perm }) {
  const plans = (await db(u, loadPlans)).slice(-3).reverse();
  const w = isoWeek(new Date()).week;
  return (
    <section className="card">
      <h2>Kế hoạch sáng tạo tuần</h2>
      <p className="muted" style={{ fontSize: 12 }}>A01 đề xuất 2–3 chủ đề mỗi tuần theo 3 trụ ({Object.values(PILLARS).join(" · ")}). Duyệt xong: video vào lịch Video Studio, ảnh do A13 dựng và A14 chấm theo ngày; bài viết A01 giao như thường.</p>
      {plans.length ? plans.map((p) => (
        <div key={`${p.week}-${p.at}`} className="card tight">
          <div className="row between"><b>{p.week}{p.week === w ? " (tuần này)" : ""} · {ST[p.status]}</b><span className="muted">{p.by} · <When d={p.at} /></span></div>
          <div className="table-wrap"><table><thead><tr><th>Ngày</th><th>Trụ</th><th>Chủ đề · góc kể</th><th>Mã SP</th><th>Ảnh</th><th>Video</th></tr></thead><tbody>
            {p.topics.map((t) => <tr key={t.id}>
              <td>{t.ngay}</td><td>{PILLARS[t.tru]}</td><td><b>{t.chu_de}</b><br /><span className="muted" style={{ fontSize: 12 }}>{t.goc}</span></td><td>{t.ma_san_pham ?? "—"}</td>
              <td>{IMG[t.image.status]}{t.image.diem != null ? ` · ${t.image.diem}/100` : ""}{t.image.cost_vnd ? ` · ${vnd(t.image.cost_vnd)}` : ""}
                {t.image.doc_id && <> · <Link href={`/creative?tab=edit&doc=${t.image.doc_id}`}>xem</Link></>}{t.image.note && <><br /><span className="muted" style={{ fontSize: 12 }}>{t.image.note}</span></>}</td>
              <td>{t.video_template ?? "—"}{t.video?.brief_id ? " · đã vào lịch" : ""}{t.video?.note ? ` · ${t.video.note}` : ""}</td>
            </tr>)}
          </tbody></table></div>
          {p.status === "proposal" && perm.approveRef && <form action={decideCreativePlanAction} className="row">
            <input type="hidden" name="week" value={p.week} />
            <input name="note" placeholder="Ghi chú (tùy chọn)" style={{ flex: 1, minWidth: 160 }} aria-label="Ghi chú" />
            <button className="btn small primary" name="decision" value="approve">Duyệt kế hoạch</button>
            <button className="btn small" name="decision" value="reject">Loại</button>
          </form>}
        </div>
      )) : <Empty>Chưa có kế hoạch. Thứ Hai 08:00 KMC nhắc A01 lập kế hoạch tuần.</Empty>}
    </section>
  );
}
