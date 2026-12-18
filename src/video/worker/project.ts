/* Video Worker — dựng thư mục dự án HyperFrames cho một lượt render.
   Chỉ chép tệp vào thư mục tạm của lượt đó; không đọc biến môi trường bí mật, không mạng. */
import fs from "node:fs";
import path from "node:path";
import type { CompiledProject } from "../compose";

/** Thư mục tài nguyên tĩnh do bộ cài worker chuẩn bị (gsap, font Be Vietnam Pro, sfx Pixabay). */
export interface Runtime {
  gsap: string;          // .../gsap.min.js
  fontsDir: string;      // chứa bvp-<subset>-<weight>.woff2
  sfxDir: string;        // chứa <name>.mp3
  musicDir: string;      // nhạc nền mặc định kmc-bed-<n>.mp3 (CEO cung cấp 18/12)
}

export function runtimeFromEnv(env = process.env): Runtime {
  const root = env.VIDEO_RUNTIME_DIR ?? "/opt/kmc-video/runtime";
  return { gsap: path.join(root, "gsap.min.js"), fontsDir: path.join(root, "fonts"), sfxDir: path.join(root, "sfx"), musicDir: path.join(root, "music") };
}

const BED_PATH = /^assets\/audio\/(kmc-bed-\d)\.mp3$/;

/** fetchFile(projectPath) → đường dẫn tệp cục bộ đã tải (media/audio/logo). */
export type Resolver = (projectPath: string) => Promise<string>;

const safeJoin = (dir: string, rel: string) => {
  const p = path.resolve(dir, rel);
  if (!p.startsWith(path.resolve(dir) + path.sep)) throw new Error(`Đường dẫn ngoài dự án: ${rel}`);
  return p;
};

export async function writeProject(dir: string, cp: CompiledProject, rt: Runtime, resolve: Resolver): Promise<void> {
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, content] of Object.entries(cp.files)) {
    const p = safeJoin(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  const copy = (from: string, rel: string) => {
    const p = safeJoin(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.copyFileSync(from, p);
  };
  copy(rt.gsap, "assets/gsap.min.js");
  for (const f of fs.readdirSync(rt.fontsDir)) if (/^bvp-[a-z]+-\d{3}\.woff2$/.test(f)) copy(path.join(rt.fontsDir, f), `assets/fonts/${f}`);
  for (const s of cp.needs.sfx) copy(path.join(rt.sfxDir, `${s}.mp3`), `assets/sfx/${s}.mp3`);
  const wanted = new Set<string>([cp.needs.logo, ...cp.needs.audio, ...cp.needs.media.map((m) => m.path)]);
  for (const rel of wanted) {
    const bed = rel.match(BED_PATH);
    copy(bed ? path.join(rt.musicDir, `${bed[1]}.mp3`) : await resolve(rel), rel);
  }
}
