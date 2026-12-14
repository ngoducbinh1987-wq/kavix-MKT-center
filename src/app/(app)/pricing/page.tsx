import { redirect } from "next/navigation";
import { requirePage, db } from "@/lib/session";
import { pricingAccess } from "@/pricing/store";

/** Mục Bảng giá: ID có quyền xem đối thủ vào thẳng bảng so sánh (CEO 15/12/2026), người khác vào Giá Kavix. */
export default async function PricingIndex() {
  const u = await requirePage("pricing.read");
  const acc = await db(u, (c) => pricingAccess(c, { userId: u.userId, orgId: u.orgId, role: u.role }));
  redirect(acc.intel ? "/pricing/model" : "/pricing/kavix");
}
