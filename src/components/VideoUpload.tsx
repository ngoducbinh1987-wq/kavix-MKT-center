"use client";
/* Ô kéo thả tư liệu cho AI Video Studio: tải thẳng lên Video Worker (HTTPS) bằng liên kết KMC ký cho từng tệp. */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { videoUploadUrlAction } from "@/app/actions/video";

const TYPES: Record<string, string> = { mp4: "video/mp4", mov: "video/quicktime", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", mp3: "audio/mpeg", wav: "audio/wav" };
const MAX = 2 * 1024 ** 3;
type Row = { name: string; size: number; pct: number; state: "chờ" | "đang tải" | "xong" | "lỗi" | "bỏ qua"; note?: string };

function put(url: string, f: File, type: string, onPct: (p: number) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("POST", url);
    x.setRequestHeader("content-type", type);
    x.setRequestHeader("x-filename", encodeURIComponent(f.name));
    x.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100));
    x.onload = () => (x.status === 200 ? resolve(x.responseText) : reject(new Error(`HTTP ${x.status} ${x.responseText.slice(0, 120)}`)));
    x.onerror = () => reject(new Error("Không kết nối được Video Worker (cổng HTTPS trên VPS). Trên VPS chạy: sudo kavix-caddy-keep — rồi kéo thả lại"));
    x.send(f);
  });
}

export default function VideoUpload({ ready }: { ready: boolean }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [owned, setOwned] = useState(true);
  const [tags, setTags] = useState("");
  const [subject, setSubject] = useState("factory");
  const input = useRef<HTMLInputElement>(null);
  const set = (i: number, p: Partial<Row>) => setRows((r) => r.map((x, k) => (k === i ? { ...x, ...p } : x)));

  async function start(files: File[]) {
    if (busy || !files.length) return;
    setBusy(true);
    const base = rows.length;
    setRows((r) => [...r, ...files.map((f) => ({ name: f.name, size: f.size, pct: 0, state: "chờ" as const }))]);
    for (let k = 0; k < files.length; k++) {
      const f = files[k], i = base + k;
      const type = TYPES[f.name.split(".").pop()?.toLowerCase() ?? ""];
      if (!type) { set(i, { state: "bỏ qua", note: "định dạng chưa hỗ trợ (HEIC: đổi sang JPG)" }); continue; }
      if (f.size > MAX) { set(i, { state: "bỏ qua", note: "lớn hơn 2 GB" }); continue; }
      try {
        const s = await videoUploadUrlAction({ owned, tags, subject });
        if (!s.url) throw new Error(s.error ?? "Không lấy được liên kết");
        set(i, { state: "đang tải" });
        const res = await put(s.url, f, type, (pct) => set(i, { pct }));
        set(i, { state: "xong", pct: 100, note: /"created":false/.test(res) ? "đã có trong thư viện" : "đang phân tích" });
      } catch (e) { set(i, { state: "lỗi", note: (e as Error).message }); }
    }
    setBusy(false);
    router.refresh();
  }

  if (!ready) return <p className="muted">Kéo thả tư liệu sẽ dùng được khi Video Worker mở HTTPS (chạy deploy/video/enable-https.sh trên VPS).</p>;
  return (
    <div>
      <div className="form compact" style={{ marginBottom: 8 }}>
        <label className="inline"><input type="checkbox" checked={owned} onChange={(e) => setOwned(e.target.checked)} /> Tư liệu của Kavix/BMT (dùng ngay trong video)</label>
        <select value={subject} onChange={(e) => setSubject(e.target.value)}>
          {[["factory", "Nhà máy"], ["product", "Sản phẩm"], ["test", "Thử nghiệm"], ["project", "Công trình"], ["people", "Con người"], ["event", "Sự kiện"], ["brand", "Thương hiệu"], ["other", "Khác"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="thẻ, vd: nha-may, day-chuyen" />
      </div>
      <div
        onDragOver={(e) => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => { e.preventDefault(); setOver(false); void start(Array.from(e.dataTransfer.files)); }}
        onClick={() => input.current?.click()}
        style={{ border: "2px dashed var(--border, #999)", borderRadius: 8, padding: 24, textAlign: "center", cursor: "pointer", background: over ? "rgba(0,120,255,.08)" : undefined }}
      >
        {busy ? "Đang tải lên… giữ trang này mở" : "Kéo thả video/ảnh vào đây hoặc bấm để chọn (MP4, MOV, JPG, PNG; tối đa 2 GB/tệp)"}
        <input ref={input} type="file" multiple accept=".mp4,.mov,.jpg,.jpeg,.png,.webp,.mp3,.wav" hidden onChange={(e) => { void start(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
      </div>
      {rows.length > 0 && (
        <ul className="list" style={{ marginTop: 8 }}>
          {rows.map((r, i) => <li key={i}>{r.name} · {(r.size / 1024 ** 2).toFixed(1)} MB · {r.state}{r.state === "đang tải" ? ` ${r.pct}%` : ""}{r.note ? ` · ${r.note}` : ""}</li>)}
        </ul>
      )}
    </div>
  );
}
