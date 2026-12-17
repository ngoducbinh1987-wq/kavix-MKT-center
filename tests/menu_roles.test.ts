import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { menuFor, bottomFor, moreFor, homeFor, MENU, MORE_ITEMS } from "@/lib/menu";
import { ROLES, can, type Permission } from "@/lib/rbac";

const hrefs = (xs: { href: string }[]) => xs.map((x) => x.href);
const OPS_PAGES = ["/team", "/automation", "/quality", "/analytics/cost", "/ai-resources", "/system", "/director", "/ceo-tasks", "/tasks", "/dashboard", "/reports"];

describe("Menu theo vai trò (CEO 17/12/2026)", () => {
  it("CEO và Quản trị thấy đủ menu", () => {
    expect(hrefs(menuFor("ceo"))).toEqual(hrefs(MENU));
    expect(hrefs(menuFor("admin"))).toEqual(hrefs(MENU));
  });

  it("Sales chỉ thấy việc bán hàng, có Bảng giá, không thấy trang AI/chi phí", () => {
    expect(hrefs(menuFor("sales"))).toEqual(["/sales", "/crm/leads", "/pipeline", "/approvals", "/pricing", "/goals", "/knowledge", "/more"]);
    const more = hrefs(moreFor("sales"));
    for (const p of OPS_PAGES) expect(more).not.toContain(p);
    expect(more).toContain("/pricing");
    expect(homeFor("sales")).toBe("/sales");
    expect(hrefs(bottomFor("sales"))).toEqual(["/sales", "/crm/leads", "/approvals", "/pricing", "/more"]);
  });

  it("mọi vai trò: thanh dưới ≤ 5 mục, chỉ gồm mục trong menu của vai trò, trang mở đầu nằm trong menu", () => {
    for (const r of ROLES) {
      const mine = hrefs(menuFor(r));
      const bottom = bottomFor(r);
      expect(bottom.length).toBeLessThanOrEqual(5);
      for (const b of bottom) expect(mine).toContain(b.href);
      expect(mine).toContain(homeFor(r));
    }
  });

  it("menu không đưa ra trang mà máy chủ sẽ từ chối", () => {
    for (const item of [...MENU, ...MORE_ITEMS]) {
      const file = join("src/app/(app)", item.href === "/" ? "" : item.href, "page.tsx");
      if (!existsSync(file)) continue;
      const perm = /requirePage\("([^"]+)"\)/.exec(readFileSync(file, "utf8"))?.[1] as Permission | undefined;
      if (!perm) continue;
      for (const r of item.roles) expect(can(r, perm), `${r} → ${item.href} (${perm})`).toBe(true);
    }
  });

  it("trang điều hành AI/chi phí chặn theo ops.read (Sales mở bằng đường dẫn cũng bị từ chối)", () => {
    for (const p of OPS_PAGES) {
      const src = readFileSync(join("src/app/(app)", p, "page.tsx"), "utf8");
      expect(src, p).toContain('requirePage("ops.read")');
    }
    expect(can("sales", "ops.read")).toBe(false);
    expect(can("ceo", "ops.read")).toBe(true);
  });
});
