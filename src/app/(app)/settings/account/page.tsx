import { requirePage } from "@/lib/session";
import { changePasswordAction } from "@/app/actions/core";
import { ROLE_LABEL } from "@/lib/rbac";
import { Flash, PageHead, BackLink } from "@/components/ui";

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function AccountPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const u = await requirePage();
  return (
    <>
      <Flash sp={sp} />
      <BackLink href="/more">Thêm</BackLink>
      <PageHead title="Tài khoản" sub={`${u.fullName} · ${u.email} · ${ROLE_LABEL[u.role]}`} />
      <section className="card">
        <h2>Đổi mật khẩu</h2>
        <form action={changePasswordAction} className="stack">
          <input type="password" name="current" placeholder="Mật khẩu hiện tại" autoComplete="current-password" required />
          <input type="password" name="next" placeholder="Mật khẩu mới (tối thiểu 10 ký tự)" autoComplete="new-password" minLength={10} required />
          <button className="primary">Đổi mật khẩu</button>
        </form>
      </section>
    </>
  );
}
