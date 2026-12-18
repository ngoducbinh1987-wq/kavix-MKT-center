import Link from "next/link";

/** Tab chung của mục Báo giá & doanh thu. */
export function QuoteTabs({ active, ceo }: { active: "quotes" | "invoices" | "settings"; ceo: boolean }) {
  const t = [{ k: "quotes", h: "/sales/quotes", l: "Báo giá & hợp đồng" }, { k: "invoices", h: "/sales/invoices", l: "Doanh thu (hóa đơn MISA)" },
    ...(ceo ? [{ k: "settings", h: "/sales/quotes?tab=settings", l: "Cài đặt mẫu báo giá" }] : [])];
  return (
    <div className="row" role="tablist" style={{ marginBottom: 10 }}>
      {t.map((x) => <Link key={x.k} href={x.h} role="tab" aria-selected={active === x.k} className={`btn small${active === x.k ? " primary" : ""}`}>{x.l}</Link>)}
    </div>
  );
}

export const QUOTE_CHIP: Record<string, string> = {
  draft: "", pending_approval: "warn", approved: "info", sent: "info", accepted: "ok", rejected: "bad", expired: "", superseded: "",
};
