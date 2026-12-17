import Link from "next/link";
import { requirePage } from "@/lib/session";
import { moreFor } from "@/lib/menu";
import { PageHead } from "@/components/ui";

export default async function MorePage() {
  const u = await requirePage();
  const items = moreFor(u.role);
  return (
    <>
      <PageHead title="Thêm" />
      <section className="card">
        <ul className="list">{items.map((i) => (
          <li key={i.href}><Link href={i.href} className="item-title">{i.label}</Link>{i.sub && <div className="muted">{i.sub}</div>}</li>
        ))}</ul>
      </section>
    </>
  );
}
