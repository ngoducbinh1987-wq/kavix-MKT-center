import Link from "next/link";
import { requirePage } from "@/lib/session";
import { can } from "@/lib/rbac";
import { PageHead, Flash } from "@/components/ui";
import { OverviewTab, CreateTab, EditTab } from "./tabs-work";
import { LibraryTab, TemplatesTab, ReviewTab } from "./tabs-library";
import { PerformanceTab, BrandTab } from "./tabs-brand";
import { PlanCard } from "./plan-card";
import { one, type SP } from "./shared";

/* Creative Studio (KMC V4.3): một mô-đun, 8 tab. AI Creative Designer (A13, Claude) thiết kế; AI Art Director (A14, GPT) kiểm duyệt độc lập.
   Duyệt ảnh ≠ quyền đăng: đăng bài vẫn theo trang Phê duyệt hiện có. */
export const maxDuration = 300;   // tạo ảnh/kiểm duyệt có thể gọi AI (khi đã bật + có ngân sách)

const TABS = [
  ["overview", "Tổng quan"], ["create", "Tạo ảnh"], ["edit", "Chỉnh sửa"], ["library", "Thư viện"],
  ["templates", "Template"], ["review", "Kiểm duyệt"], ["performance", "Hiệu quả"], ["brand", "Tài nguyên thương hiệu"],
] as const;
type Tab = (typeof TABS)[number][0];

export default async function CreativePage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const u = await requirePage("content.read");
  const tab = (TABS.find((t) => t[0] === one(sp.tab))?.[0] ?? "overview") as Tab;
  const perm = { edit: can(u.role, "content.edit"), approveRef: can(u.role, "knowledge.approve"), ceo: can(u.role, "budget.set"), config: can(u.role, "agent.config") };
  return (
    <div className="cs">
      <PageHead title="Creative Studio" sub="Thiết kế ảnh marketing KAVIX: sản phẩm luôn là ảnh thật (Product Lock), số liệu chỉ từ MES/claim đã duyệt, GPT Art Director chấm độc lập ≥ 90 điểm mới vào nguồn đăng." />
      <nav className="cs-tabs" aria-label="Creative Studio">
        {TABS.map(([k, label]) => <Link key={k} href={`/creative?tab=${k}`} className={`btn small${k === tab ? " primary" : ""}`} aria-current={k === tab ? "page" : undefined}>{label}</Link>)}
      </nav>
      <Flash sp={sp} />
      {tab === "overview" && <PlanCard u={u} perm={perm} />}
      {tab === "overview" && <OverviewTab u={u} sp={sp} />}
      {tab === "create" && <CreateTab u={u} sp={sp} perm={perm} />}
      {tab === "edit" && <EditTab u={u} sp={sp} perm={perm} />}
      {tab === "library" && <LibraryTab u={u} sp={sp} perm={perm} />}
      {tab === "templates" && <TemplatesTab sp={sp} />}
      {tab === "review" && <ReviewTab u={u} sp={sp} perm={perm} />}
      {tab === "performance" && <PerformanceTab u={u} perm={perm} />}
      {tab === "brand" && <BrandTab u={u} perm={perm} />}
    </div>
  );
}
