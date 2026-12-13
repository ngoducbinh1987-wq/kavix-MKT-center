/* Xuất 12 Skill V4 thành thư mục Claude Code skills: <thư mục>/<id>/SKILL.md (có front matter name/description).
   npx tsx scripts/v4-export-skills.ts deploy/v4/a01/.claude/skills */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SKILLS4, skillBody } from "@/v4/skills";

const dir = process.argv[2];
if (!dir) { console.error("Cần thư mục đích"); process.exit(1); }
for (const s of SKILLS4) {
  mkdirSync(join(dir, s.id), { recursive: true });
  const desc = `${s.spec.pham_vi} Dùng khi: ${s.spec.dieu_kien_dung}`.replace(/\n/g, " ").slice(0, 300);
  writeFileSync(join(dir, s.id, "SKILL.md"), `---\nname: ${s.id}\ndescription: ${desc}\n---\n\n${skillBody(s)}\n`);
}
console.log(`Đã xuất ${SKILLS4.length} skill vào ${dir}`);
