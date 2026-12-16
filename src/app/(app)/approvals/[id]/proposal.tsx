/* Trang chi tiết phiếu duyệt — phần "AI đề xuất gì".
   CEO 17/12/2026: mở phiếu phải đọc được ngay nội dung đề xuất, duyệt thì xảy ra gì, từ chối thì sao.
   Mỗi loại phiếu có cách hiển thị riêng; loại chưa biết vẫn hiện tóm tắt + toàn bộ dữ liệu đề xuất dạng dễ đọc (không bao giờ để trống). */
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { fmtVnd } from "@/lib/util";
import { WORKFLOWS } from "@/core/workflows";

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

/** Dữ liệu bổ sung đọc thêm theo từng loại phiếu (xem page.tsx). */
export interface Extra {
  techAnswer?: string | null;
  fromTask?: string | null;
  message?: Row | null;
  quote?: Row | null;
  ad?: Row | null;
  campaign?: Row | null;
  company?: Row | null;
  itemTitle?: string | null;
}

export interface Described {
  body: ReactNode;
  approve: ReactNode;
  reject: ReactNode;
  /** Loại phiếu phải duyệt ở màn hình khác (duyệt ở đây không gửi đi được). */
  decideAt?: { href: string; label: string };
}

const PARAM_LABEL: Record<string, string> = { keyword: "Từ khóa", audience: "Đối tượng", provinces: "Tỉnh", product_sku: "Mã SP", priority: "Ưu tiên" };
const PILLAR: Record<string, string> = { f120: "F120 / PCCC", ctrl: "CTRL / BMS", homesafe: "HOMESAFE / nhà máy" };
const AUDIENCE: Record<string, string> = { nha_thau: "Nhà thầu", dai_ly: "Đại lý" };
const CHANNEL: Record<string, string> = { messenger: "Messenger", website: "Website", email: "Email", zalo: "Zalo", social: "Facebook", wordpress: "kavix.vn" };
const AD_KIND: Record<string, string> = {
  create_campaign: "Tạo chiến dịch mới (để ở trạng thái tạm dừng)", enable: "Bật chạy quảng cáo", set_daily_budget: "Đổi ngân sách ngày",
  pause: "Tạm dừng quảng cáo", add_negative_keyword: "Thêm từ khóa loại trừ",
};
const PLATFORM: Record<string, string> = { google: "Google Ads", meta: "Meta Ads (Facebook)" };

/** Nhãn tiếng Việt cho khóa dữ liệu hay gặp — dùng cho phần hiển thị chung. */
const KEY_LABEL: Record<string, string> = {
  question: "Câu hỏi", not_in_mes: "MES chưa có", proposal: "Đề xuất", title: "Tên", steps: "Các bước", why: "Lý do", cost_note: "Chi phí",
  mes_codes: "Mã sản phẩm MES liên quan", van_de: "Vấn đề", phuong_an: "Phương án", khuyen_nghi: "Khuyến nghị", summary: "Tóm tắt",
  action: "Việc đề xuất", issues: "Vấn đề", platform: "Nền tảng", kind: "Loại thay đổi", target: "Đối tượng", daily_budget_vnd: "Ngân sách ngày (đ)",
  channel: "Kênh", env: "Môi trường", page: "Trang", link: "Đường dẫn", month: "Tháng", items: "Danh sách", workflow_id: "Quy trình", params: "Tham số",
  missing: "Còn thiếu", runnable: "Việc chạy ngay khi duyệt", assign: "Việc giao người", waiting: "Đang chờ duyệt ở mục khác", reason: "Lý do",
};
/** Khóa kỹ thuật không cần cho người duyệt. */
const HIDE_KEYS = new Set(["once", "hash", "rule", "photo_sha256", "conversation_id", "task_id", "root_id", "run_root_id", "campaign_id", "quote_id", "author", "edited", "agent_id", "status", "retry", "payload", "sha256", "job_id"]);

const list = (xs: unknown): string[] => (Array.isArray(xs) ? xs.map((x) => (typeof x === "string" ? x : x && typeof x === "object" && "description" in x ? String((x as Row).description) : JSON.stringify(x))) : []);
const Para = ({ children }: { children: ReactNode }) => <p style={{ whiteSpace: "pre-line", margin: "4px 0 8px" }}>{children}</p>;
const H = ({ children }: { children: ReactNode }) => <h3 style={{ margin: "14px 0 4px", fontSize: 15 }}>{children}</h3>;
const Ul = ({ items }: { items: string[] }) => <ul style={{ margin: "4px 0 8px", paddingLeft: 20 }}>{items.map((x, i) => <li key={i} style={{ marginBottom: 4 }}>{x}</li>)}</ul>;
const Ol = ({ items }: { items: string[] }) => <ol style={{ margin: "4px 0 8px", paddingLeft: 20 }}>{items.map((x, i) => <li key={i} style={{ marginBottom: 6 }}>{x.replace(/^\s*Bước\s*\d+\s*[:.)-]\s*/i, "")}</li>)}</ol>;

/** Hiển thị chung mọi giá trị trong scope, dạng dễ đọc. */
export function ReadableValue({ v }: { v: unknown }): ReactNode {
  if (v === null || v === undefined || v === "") return <span className="muted">—</span>;
  if (typeof v === "boolean") return v ? "Có" : "Không";
  if (typeof v === "number") return v.toLocaleString("vi-VN");
  if (typeof v === "string") return <span style={{ whiteSpace: "pre-line" }}>{v}</span>;
  if (Array.isArray(v)) {
    if (!v.length) return <span className="muted">—</span>;
    if (v.every((x) => typeof x !== "object" || x === null)) return <Ul items={v.map(String)} />;
    return <ul style={{ margin: "4px 0", paddingLeft: 20 }}>{v.map((x, i) => <li key={i}><ReadableValue v={x} /></li>)}</ul>;
  }
  if (typeof v === "object") return <ReadableScope scope={v as Row} />;
  return String(v);
}

export function ReadableScope({ scope }: { scope: Row }) {
  const entries = Object.entries(scope ?? {}).filter(([k, v]) => !HIDE_KEYS.has(k) && v !== null && v !== undefined && v !== "");
  if (!entries.length) return null;
  return (
    <dl className="kv">
      {entries.map(([k, v]) => <Fragment key={k}><dt>{KEY_LABEL[k] ?? k}</dt><dd><ReadableValue v={v} /></dd></Fragment>)}
    </dl>
  );
}

/** Nội dung đề xuất + ý nghĩa của Duyệt / Từ chối, theo từng loại phiếu. */
export function describe(a: Row, x: Extra): Described {
  const sc: Row = a.scope ?? {};
  const t = a.action_type as string;

  if (t === "tech_proposal") {
    const p: Row = sc.proposal ?? {};
    const steps = Array.isArray(p.steps) ? p.steps.map(String) : p.steps ? [String(p.steps)] : [];
    return {
      body: (
        <>
          <H>Phương án A11 đề xuất</H>
          <Para><b>{p.title ?? "—"}</b></Para>
          {steps.length ? <Ol items={steps} /> : <p className="muted">A11 không ghi bước cụ thể.</p>}
          {p.why && <><H>Vì sao</H><Para>{p.why}</Para></>}
          <H>Chi phí</H><Para>{p.cost_note || "Chưa xác định"}</Para>
          <H>Bối cảnh: việc A11 được hỏi</H>
          <Para>{sc.question ?? "—"}</Para>
          {list(sc.not_in_mes).length ? <><H>Dữ liệu MES chưa có (lý do phải trình anh)</H><Ul items={list(sc.not_in_mes)} /></> : null}
          {x.techAnswer && (
            <details style={{ marginTop: 6 }}>
              <summary>Câu trả lời đầy đủ của A11 (dựa trên MES)</summary>
              <Para>{x.techAnswer}</Para>
            </details>
          )}
          {list(sc.mes_codes).length ? <p className="muted">Mã sản phẩm MES liên quan: {list(sc.mes_codes).join(", ")}</p> : null}
          {x.fromTask && <p className="muted"><Link href={`/tasks/${x.fromTask}`}>Xem việc gốc đã phát sinh câu hỏi này →</Link></p>}
        </>
      ),
      approve: <>KMC lưu phương án này thành <b>ghi chú kỹ thuật đã duyệt</b> trong Kho kiến thức; đội marketing/sales lấy đó làm căn cứ. Duyệt <b>không</b> tự sửa bài, <b>không</b> gửi mẫu thử, <b>không</b> phát sinh chi phí. Ghi chú của anh (nếu có) được lưu kèm.</>,
      reject: <>Không lưu phương án. Ghi rõ lý do hoặc hướng anh muốn để A11 làm lại.</>,
    };
  }

  if (t === "escalation") {
    // Hai dạng: A01 "xin_ceo_quyet" (van_de/phuong_an/khuyen_nghi) và vướng mắc tự động (summary/missing/runnable/assign).
    if (sc.van_de || sc.khuyen_nghi) {
      return {
        body: (
          <>
            <H>Cần anh quyết</H><Para><b>{sc.van_de ?? "—"}</b></Para>
            {list(sc.phuong_an).length ? <><H>Các phương án</H><Ol items={list(sc.phuong_an)} /></> : null}
            <H>A01 khuyến nghị</H><Para>{sc.khuyen_nghi ?? "—"}</Para>
            <p className="muted"><Link href={`/tasks/${a.target_id}`}>Xem việc của A01 →</Link></p>
          </>
        ),
        approve: <>Ghi nhận anh <b>đồng ý khuyến nghị của A01</b> (kèm ghi chú nếu có). Lưu ý: KMC hiện chưa tự chuyển quyết định này cho A01 — cần A01 làm ngay hoặc chọn phương án khác thì nhắn A01 ở mục Chat.</>,
        reject: <>Ghi nhận anh không đồng ý (kèm lý do). KMC chưa tự báo lại cho A01 — cần A01 đổi hướng thì nhắn A01 ở mục Chat.</>,
      };
    }
    return {
      body: (
        <>
          <H>Vướng mắc</H><Para>{sc.summary ?? a.summary}</Para>
          {list(sc.missing).length ? <><H>Còn thiếu</H><Ul items={list(sc.missing)} /></> : null}
          {list(sc.runnable).length ? <><H>Duyệt sẽ chạy ngay</H><Ul items={list(sc.runnable)} /></> : null}
          {Array.isArray(sc.assign) && sc.assign.length ? <><H>Duyệt sẽ giao việc</H><Ul items={(sc.assign as Row[]).map((r) => `${r.description} (${r.owner_role})`)} /></> : null}
          {list(sc.waiting).length ? <><H>Đang chờ duyệt ở mục khác</H><Ul items={list(sc.waiting)} /></> : null}
          <p className="muted">Agent {sc.agent_id ?? "—"} · <Link href={`/tasks/${sc.root_id ?? a.target_id}`}>Xem chuỗi việc →</Link></p>
        </>
      ),
      approve: sc.retry ? <>Cho chạy lại bước bị dừng{list(sc.runnable).length ? ", chạy các việc liệt kê ở trên" : ""}{Array.isArray(sc.assign) && sc.assign.length ? " và gửi thông báo giao việc" : ""}.</>
        : <>{list(sc.runnable).length ? "Chạy ngay các việc liệt kê ở trên. " : ""}{Array.isArray(sc.assign) && sc.assign.length ? "Gửi thông báo giao việc cho người phụ trách. " : ""}Đánh dấu vướng mắc đã được CEO xử lý.</>,
      reject: <>Dừng chuỗi việc này (ghi lý do).</>,
    };
  }

  if (t === "run_plan") {
    const wf = WORKFLOWS[sc.workflow_id];
    return {
      body: (
        <>
          <H>Việc Giám đốc AI xin chạy</H>
          <Para><b>{wf?.name ?? sc.workflow_id ?? "—"}</b></Para>
          <dl className="kv">
            {Object.entries((sc.params ?? {}) as Row).map(([k, v]) => (<Fragment key={k}><dt>{PARAM_LABEL[k] ?? k}</dt><dd>{Array.isArray(v) ? v.join(", ") : String(v)}</dd></Fragment>))}
          </dl>
          <p className="muted"><Link href={`/tasks/${a.target_id}`}>Xem kế hoạch của Giám đốc AI →</Link>{sc.run_root_id ? <> · <Link href={`/tasks/${sc.run_root_id}`}>Theo dõi tiến độ →</Link></> : null}</p>
        </>
      ),
      approve: <>Cho chạy ngay. Kết quả cuối (bài nháp, danh sách…) vẫn quay lại đây để anh duyệt trước khi đăng/gửi.</>,
      reject: <>Không chạy việc này.</>,
    };
  }

  if (t === "content_plan") {
    const items = (Array.isArray(sc.items) ? sc.items : []) as Row[];
    return {
      body: (
        <>
          <H>Kế hoạch chủ đề bài web tháng {String(sc.month ?? "").slice(5)}/{String(sc.month ?? "").slice(0, 4)} — {items.length} bài</H>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 14 }}>
            <thead><tr><th style={{ textAlign: "left", padding: 4 }}>#</th><th style={{ textAlign: "left", padding: 4 }}>Chủ đề / từ khóa</th><th style={{ textAlign: "left", padding: 4 }}>Dòng sản phẩm</th><th style={{ textAlign: "left", padding: 4 }}>Người đọc</th></tr></thead>
            <tbody>{items.map((it, i) => (
              <tr key={i} style={{ borderTop: "1px solid var(--line)" }}>
                <td style={{ padding: 4 }}>{i + 1}</td><td style={{ padding: 4 }}>{it.keyword}</td><td style={{ padding: 4 }}>{PILLAR[it.pillar] ?? it.pillar}</td><td style={{ padding: 4 }}>{AUDIENCE[it.audience] ?? it.audience}</td>
              </tr>))}</tbody>
          </table>
        </>
      ),
      approve: <>Lịch viết bài web (thứ Ba, thứ Sáu) lấy chủ đề lần lượt từ danh sách này. Mỗi bài vẫn qua QA trước khi đăng.</>,
      reject: <>A01 lập kế hoạch khác và bỏ các chủ đề trong danh sách này. Ghi lý do để A01 chọn đúng hơn.</>,
    };
  }

  if (t === "ads_change") {
    if (x.ad || sc.platform) {
      const ad = x.ad ?? {};
      const platform = ad.platform ?? sc.platform; const kind = ad.kind ?? sc.kind;
      const daily = ad.daily_budget_vnd ?? sc.daily_budget_vnd;
      return {
        body: (
          <>
            <H>Thay đổi quảng cáo</H>
            <dl className="kv">
              <dt>Nền tảng</dt><dd>{PLATFORM[platform] ?? platform ?? "—"}</dd>
              <dt>Thay đổi</dt><dd><b>{AD_KIND[kind] ?? kind ?? "—"}</b></dd>
              {(ad.target_external_id ?? sc.target) && (<><dt>Chiến dịch / nhóm</dt><dd><code>{ad.target_external_id ?? sc.target}</code></dd></>)}
              <dt>Ngân sách ngày</dt><dd>{daily ? fmtVnd(daily) : "Không đổi"}</dd>
            </dl>
            {ad.reason && <><H>Lý do</H><Para>{ad.reason}</Para></>}
            {ad.payload && Object.keys(ad.payload).length ? <details><summary>Cấu hình chi tiết gửi lên nền tảng</summary><ReadableScope scope={ad.payload} /></details> : null}
          </>
        ),
        approve: <>Cho phép KMC thực hiện đúng thay đổi trên trên {PLATFORM[platform] ?? "nền tảng quảng cáo"}, trong trần ngân sách anh đã duyệt.</>,
        reject: <>Không thực hiện thay đổi này.</>,
      };
    }
  }

  if (a.target_type === "campaign" && sc.action) {
    return {
      body: (
        <>
          <H>Đề xuất tối ưu chiến dịch{x.campaign?.name ? ` “${x.campaign.name}”` : ""}</H>
          <Para><b>{sc.action}</b></Para>
          {list(sc.issues).length ? <><H>Vấn đề A01 thấy trong số liệu</H><Ul items={list(sc.issues)} /></> : null}
        </>
      ),
      approve: <>Ghi nhận anh đồng ý việc tối ưu nêu trên. Phiếu này không tự thay đổi quảng cáo; thay đổi chi tiêu (bật, tăng ngân sách) vẫn có phiếu “Quảng cáo / ngân sách” riêng.</>,
      reject: <>Ghi nhận anh không đồng ý; chiến dịch giữ nguyên.</>,
    };
  }

  if (t === "send_external") {
    const m = x.message;
    return {
      body: (
        <>
          <H>Tin sẽ gửi cho khách{m?.display_name ? ` ${m.display_name}` : ""}{m?.channel ? ` qua ${CHANNEL[m.channel] ?? m.channel}` : ""}</H>
          {m?.body ? <div className="preview" style={{ whiteSpace: "pre-wrap", background: "var(--mute-soft)", padding: 10, borderRadius: 8 }}>{m.body}</div> : <p className="muted">Không đọc được nội dung tin.</p>}
          {(sc.conversation_id ?? m?.conversation_id) && <p className="muted"><Link href={`/sales?c=${sc.conversation_id ?? m?.conversation_id}`}>Xem cả hội thoại →</Link></p>}
        </>
      ),
      approve: <>KMC gửi <b>đúng nguyên văn</b> tin trên cho khách.</>,
      reject: <>Không gửi tin này.</>,
      ...(a.target_type === "sales_message" && (sc.conversation_id ?? m?.conversation_id) ? { decideAt: { href: `/sales?c=${sc.conversation_id ?? m?.conversation_id}`, label: "Mở hội thoại để duyệt và gửi" } } : {}),
    };
  }

  if (t === "price_commit" && x.quote) {
    const q = x.quote;
    const items = (Array.isArray(q.items) ? q.items : []) as Row[];
    return {
      body: (
        <>
          <H>Báo giá {q.quote_ref}</H>
          <Ul items={items.map((i) => `${i.sku}: ${Number(i.qty).toLocaleString("vi-VN")} ${i.unit ?? ""} × ${fmtVnd(i.unit_price)} = ${fmtVnd(i.amount)}`)} />
          <dl className="kv">
            <dt>Tổng</dt><dd><b>{q.amount_vnd != null ? fmtVnd(q.amount_vnd) : "Chưa xác định"}</b></dd>
            <dt>Hiệu lực đến</dt><dd>{q.valid_until ? String(q.valid_until instanceof Date ? q.valid_until.toISOString() : q.valid_until).slice(0, 10).split("-").reverse().join("/") : "—"}</dd>
            {q.pricing_snapshot?.terms?.payment && (<><dt>Thanh toán</dt><dd>{q.pricing_snapshot.terms.payment}</dd></>)}
            {q.pricing_snapshot?.terms?.shipping && (<><dt>Vận chuyển</dt><dd>{q.pricing_snapshot.terms.shipping}</dd></>)}
          </dl>
          <ReadableScope scope={sc} />
        </>
      ),
      approve: <>Chốt báo giá này đúng như trên.</>,
      reject: <>Không chốt; Sales điều chỉnh lại.</>,
      ...(q.conversation_id ? { decideAt: { href: `/sales?c=${q.conversation_id}`, label: "Mở hội thoại để duyệt báo giá" } } : {}),
    };
  }

  if (t === "claim_new") {
    return {
      body: <p>Claim kỹ thuật mới — nội dung, chứng cứ và tiêu chuẩn ở mục <b>“Claim cần duyệt”</b> bên dưới.</p>,
      approve: <>Claim được phép dùng trong nội dung marketing. Chỉ duyệt khi đã đối chiếu biên bản thử nghiệm/chứng nhận gốc, đúng mã và phiên bản.</>,
      reject: <>Claim không được dùng.</>,
    };
  }

  if (t === "outreach") {
    return {
      body: (
        <>
          <H>Xin liên hệ doanh nghiệp</H>
          <Para><b>{x.company?.legal_name ?? a.summary}</b></Para>
          <ReadableScope scope={sc} />
        </>
      ),
      approve: <>Cho phép Sales/KMC liên hệ doanh nghiệp này.</>,
      reject: <>Không liên hệ.</>,
    };
  }

  if (t === "publish_website") {
    const live = sc.env === "production" && sc.wp_status === "publish";
    return {
      body: <p>Bài <b>“{x.itemTitle ?? "—"}”</b> — toàn văn, kết quả QA và phần khác biệt ở các mục bên dưới.</p>,
      approve: live ? <>KMC <b>đăng công khai</b> bài này lên kavix.vn (đúng phiên bản đang xem).</> : <>KMC đưa bài lên kavix.vn dạng <b>bản nháp</b> (chưa công khai).</>,
      reject: <>Không đăng. Ghi lý do để AI sửa bài.</>,
    };
  }

  if (t === "publish_social") {
    if (sc.kind === "video") {
      return {
        body: (
          <>
            <p>Video <b>“{x.itemTitle ?? "—"}”</b>.</p>
            {Array.isArray(sc.renders) && <Ul items={(sc.renders as Row[]).map((r) => `Bản ${r.aspect} / ${r.variant} — điểm QA ${r.qa_score ?? "chưa có"}`)} />}
            {sc.cost_vnd != null && <p className="muted">Chi phí dựng: {fmtVnd(sc.cost_vnd)}</p>}
          </>
        ),
        approve: <>{a.summary?.includes("tự đăng") ? "KMC tự đăng bản điểm cao nhất lên Fanpage (kèm bản tải về)." : "Cho phép xuất bản video (tải về để đăng)."}</>,
        reject: <>Không đăng video này.</>,
      };
    }
    return {
      body: <p>Bài Facebook <b>“{x.itemTitle ?? "—"}”</b> — lời bài và ảnh ở mục bên dưới.</p>,
      approve: <>KMC đăng bài lên Trang Facebook {sc.page ?? "Kavix Việt Nam"} vào khung 09:00 thứ Ba/Năm/Bảy gần nhất còn trống.</>,
      reject: <>Không đăng. Ghi lý do để AI sửa bài.</>,
    };
  }

  // Loại chưa có cách hiển thị riêng: vẫn hiện đầy đủ dữ liệu đề xuất.
  const readable = <ReadableScope scope={sc} />;
  return {
    body: (
      <>
        <Para>{a.summary}</Para>
        {Object.keys(sc).some((k) => !HIDE_KEYS.has(k)) ? readable : <p className="muted">Phiếu này không kèm thêm dữ liệu nào ngoài tóm tắt trên.</p>}
      </>
    ),
    approve: <>Cho phép thực hiện đúng đề xuất trên.</>,
    reject: <>Không thực hiện.</>,
  };
}
