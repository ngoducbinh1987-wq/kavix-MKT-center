"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const I = {
  home: "M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  tasks: "M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01",
  crm: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  content: "M4 4h16v16H4zM8 8h8M8 12h8M8 16h5",
  approve: "M9 12l2 2 4-4M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20",
  chart: "M3 3v18h18M7 15l4-4 3 3 5-6",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5V21h16",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  target: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10M12 12h.01",
  team: "M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6M5 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6M19 22a3 3 0 1 0 0-6 3 3 0 0 0 0 6M12 8v4M5 16v-2h14v2",
  flow: "M4 4h6v6H4zM14 14h6v6h-6zM10 7h4a3 3 0 0 1 3 3v4",
  chat: "M4 5h16v11H8l-4 4V5z",
  megaphone: "M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1zM15 9a3 3 0 0 1 0 6M18 6a7 7 0 0 1 0 12",
  tag: "M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01",
  image: "M4 5h16v14H4zM4 15l4-4 4 4 3-3 5 5M15.5 9.5h.01",
  clip: "M9 4h6v3H9zM8 5H6a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2M9 13l2 2 4-4",
};
function Icon({ d }: { d: string }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}

export const NAV = [
  { href: "/", label: "Tổng quan", icon: I.home },
  { href: "/chat", label: "Trao đổi với CMO AI", short: "Trao đổi", icon: I.chat },
  { href: "/goals", label: "Mục tiêu", icon: I.target },
  { href: "/sales", label: "Bán hàng (Sales AI)", short: "Bán hàng", icon: I.chat },
  { href: "/sales/quotes", label: "Báo giá & doanh thu", short: "Báo giá", icon: I.clip },
  { href: "/crm/leads", label: "Khách hàng (CRM)", short: "CRM", icon: I.crm },
  { href: "/pipeline", label: "Phễu khách hàng", short: "Khách", icon: I.crm },
  { href: "/approvals", label: "Phê duyệt", short: "Duyệt", icon: I.approve },
  { href: "/content", label: "Nội dung", icon: I.content },
  { href: "/creative", label: "Creative Studio", short: "Ảnh", icon: I.image },
  { href: "/ads", label: "Quảng cáo", icon: I.megaphone },
  { href: "/pricing", label: "Bảng giá", icon: I.tag },
  { href: "/team", label: "Nhân sự AI", icon: I.team },
  { href: "/automation", label: "Workflow", icon: I.flow },
  { href: "/quality", label: "Chất lượng & hiệu quả", icon: I.clip },
  { href: "/analytics/cost", label: "Ngân sách & chi phí", icon: I.chart },
  { href: "/ai-resources", label: "Tài nguyên AI", icon: I.chart },
  { href: "/knowledge", label: "Kho kiến thức", icon: I.book },
  { href: "/more", label: "Thêm", icon: I.more },
];

const hit = (p: string, href: string) => (href === "/" ? p === "/" : p === href || p.startsWith(href + "/"));
/** Mục khớp dài nhất mới sáng (vd /sales/quotes không làm sáng cả /sales). */
const active = (p: string, href: string) => hit(p, href) && !NAV.some((n) => n.href.length > href.length && hit(p, n.href));

export function SideNav({ pending }: { pending: number }) {
  const p = usePathname();
  return (
    <nav className="sidenav" aria-label="Điều hướng chính">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} className={active(p, n.href) ? "active" : ""} title={n.label}>
          <Icon d={n.icon} />
          <span>{n.label}</span>
          {n.href === "/approvals" && pending > 0 && <span className="chip warn" style={{ marginLeft: "auto" }}>{pending}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function BottomNav({ pending }: { pending: number }) {
  const p = usePathname();
  const pick = (h: string) => NAV.find((n) => n.href === h)!;
  const items = [pick("/"), pick("/chat"), pick("/sales"), pick("/approvals"), { href: "/more", label: "Thêm", short: "Thêm", icon: I.more }];
  return (
    <nav className="bottomnav" aria-label="Điều hướng">
      {items.map((n) => {
        const isMore = n.href === "/more";
        const on = isMore ? ["/pipeline", "/goals", "/team", "/automation", "/quality", "/system", "/ceo-tasks", "/ads", "/dashboard", "/director", "/tasks", "/crm", "/content", "/analytics", "/knowledge", "/settings", "/more", "/notifications", "/pricing", "/creative"].some((x) => active(p, x)) : active(p, n.href);
        return (
          <Link key={n.href} href={n.href} className={on ? "active" : ""}>
            <Icon d={n.icon} />
            <span>{("short" in n && n.short) || n.label}{n.href === "/approvals" && pending > 0 ? ` (${pending})` : ""}</span>
          </Link>
        );
      })}
    </nav>
  );
}
