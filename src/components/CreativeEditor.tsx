"use client";
/* Trình chỉnh sửa ảnh Creative Studio (V4.3): xem trước trên canvas, phóng to/thu nhỏ, kéo khung nhìn, chọn lớp, kéo dời, kéo góc đổi cỡ, xoay, lật,
   khóa/ẩn/thứ tự lớp, sửa chữ, chọn vùng, hoàn tác/làm lại, trước/sau, lệnh AI tiếng Việt. Mọi thay đổi chỉ là BẢN XEM TRƯỚC cho tới khi bấm
   "Lưu phiên bản" → máy chủ dựng lại + kiểm tra + Product Lock → phiên bản mới (không ghi đè bản cũ). Sản phẩm luôn khóa điểm ảnh. */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Box = { x: number; y: number; w: number; h: number };
type Layer = { id: string; type: string; name?: string; role?: string; text?: string; x?: number; y?: number; w?: number; h?: number; size?: number; locked: boolean; visible: boolean; rotate?: number; flip?: boolean };
type Op = Record<string, unknown> & { op: string };
const LOGO_RATIO = 0.3;

function boxOf(l: Layer): Box | null {
  if (l.type === "background") return null;
  if (l.type === "logo") return { x: l.x ?? 0, y: l.y ?? 0, w: l.w ?? 0, h: Math.round((l.w ?? 0) * LOGO_RATIO) };
  if (typeof l.x === "number" && typeof l.y === "number" && typeof l.w === "number" && typeof l.h === "number") return { x: l.x, y: l.y, w: l.w, h: l.h };
  return null;
}
const TYPE_LABEL: Record<string, string> = { product: "Sản phẩm (khóa điểm ảnh)", logo: "Logo", text: "Chữ", shape: "Hình", table: "Bảng thông số", diagram: "Sơ đồ mặt cắt", image: "Ảnh", background: "Nền" };
const EXAMPLES = ["Giữ nguyên toàn bộ sợi cáp, thay nền thành nhà máy", "Giảm kích thước logo 15%", "Cho sản phẩm sang bên phải và tiêu đề sang bên trái", "Thay đổi phong cách cao cấp hơn", "Xóa toàn bộ chữ, giữ nguyên sản phẩm", "Chỉ chỉnh sửa vùng tôi đã chọn"];

export default function CreativeEditor(p: {
  docId: string; width: number; height: number; version: number; layers: Layer[]; imageUrl: string; originalUrl: string | null; canEdit: boolean;
  exportBase: string; versions: { version: number; note: string | null; thumb: string | null; when: string }[]; viewing: number;
}) {
  const router = useRouter();
  const W = p.width, H = p.height;
  const [ops, setOps] = useState<Op[]>([]);
  const [redo, setRedo] = useState<Op[]>([]);
  const [layers, setLayers] = useState<Layer[]>(p.layers);
  const [img, setImg] = useState(p.imageUrl);
  const [sel, setSel] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [tool, setTool] = useState<"select" | "pan" | "region">("select");
  const [region, setRegion] = useState<Box | null>(null);
  const [cmd, setCmd] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [compare, setCompare] = useState(50);
  const [showCompare, setShowCompare] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ kind: "move" | "resize" | "pan" | "region"; id?: string; sx: number; sy: number; box?: Box; pan?: { x: number; y: number } } | null>(null);
  const [ghost, setGhost] = useState<{ id: string; box: Box } | null>(null);

  // Khớp khung: tỉ lệ hiển thị = bề rộng vùng xem / W.
  const [fit, setFit] = useState(0.5);
  useEffect(() => {
    const el = stage.current; if (!el) return;
    const ro = new ResizeObserver(() => setFit(Math.min((el.clientWidth - 18) / W, (window.innerHeight * 0.68) / H)));
    ro.observe(el); return () => ro.disconnect();
  }, [W, H]);
  const scale = fit * zoom;

  const toDoc = useCallback((e: { clientX: number; clientY: number }) => {
    const r = stage.current!.querySelector(".cs-canvas")!.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  }, [scale]);

  const preview = useCallback(async (next: Op[], command?: string) => {
    if (!next.length && !command) { setImg(p.imageUrl); setLayers(p.layers); return; }
    setBusy(true);
    try {
      const res = await fetch(`/api/creative/doc/${p.docId}/preview`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ops: next, command: command || undefined, selection: region }) });
      const j = await res.json();
      if (!res.ok) { setMsg({ ok: false, text: j.message ?? "Lỗi xem trước" }); return; }
      if (j.image) { setImg(j.image); if (j.layers) setLayers(j.layers); }
      const parts = [j.applied?.length ? `Áp dụng: ${j.applied.join("; ")}` : "", j.refused?.length ? `Từ chối: ${j.refused.join("; ")}` : "", j.reason && !j.image ? j.reason : "", j.warnings?.length ? `Cảnh báo: ${j.warnings.slice(0, 3).join("; ")}` : ""].filter(Boolean);
      setMsg({ ok: !!j.image && !j.refused?.length, text: parts.join(" · ") || "Không có thay đổi" });
    } catch { setMsg({ ok: false, text: "Không kết nối được máy chủ" }); }
    finally { setBusy(false); }
  }, [p.docId, p.imageUrl, p.layers, region]);

  const push = (op: Op) => { const next = [...ops, op]; setOps(next); setRedo([]); void preview(next); };
  const undo = () => { if (!ops.length) return; const last = ops[ops.length - 1]; const next = ops.slice(0, -1); setOps(next); setRedo([...redo, last]); void preview(next); };
  const redoOp = () => { if (!redo.length) return; const op = redo[redo.length - 1]; const next = [...ops, op]; setOps(next); setRedo(redo.slice(0, -1)); void preview(next); };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "TEXTAREA") return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redoOp(); else undo(); }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") { e.preventDefault(); redoOp(); }
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  });

  async function save(command?: string) {
    if (!ops.length && !command) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/creative/doc/${p.docId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ops, command: command || undefined, selection: region }) });
      const j = await res.json();
      if (!res.ok || !j.ok) { setMsg({ ok: false, text: j.message ?? j.reason ?? "Không lưu được" }); return; }
      const fails = (j.checks?.items ?? []).filter((x: { status: string }) => x.status === "fail").map((x: { label: string }) => x.label);
      setOps([]); setRedo([]); setCmd("");
      setMsg({ ok: !fails.length, text: `Đã lưu phiên bản v${j.version}${j.refused?.length ? ` · Từ chối: ${j.refused.join("; ")}` : ""}${fails.length ? ` · Kiểm tra lỗi: ${fails.join(", ")}` : " · kiểm tra code đạt"}` });
      router.refresh();
    } catch { setMsg({ ok: false, text: "Không kết nối được máy chủ" }); }
    finally { setBusy(false); }
  }

  async function restore(v: number) {
    setBusy(true);
    try {
      const res = await fetch(`/api/creative/doc/${p.docId}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ restore: v }) });
      const j = await res.json();
      setMsg({ ok: res.ok && j.ok, text: res.ok ? `Đã khôi phục nội dung v${v} thành phiên bản mới v${j.version}` : j.message });
      router.refresh();
    } finally { setBusy(false); }
  }

  useEffect(() => { setImg(p.imageUrl); setLayers(p.layers); setOps([]); setRedo([]); }, [p.imageUrl, p.layers]);

  const selected = useMemo(() => layers.find((l) => l.id === sel) ?? null, [layers, sel]);

  function onDown(e: React.PointerEvent, id?: string, kind: "move" | "resize" = "move") {
    if (!p.canEdit && tool !== "pan") return;
    e.stopPropagation(); (e.target as Element).setPointerCapture?.(e.pointerId);
    const pt = toDoc(e);
    if (tool === "pan") { drag.current = { kind: "pan", sx: e.clientX, sy: e.clientY, pan }; return; }
    if (tool === "region") { drag.current = { kind: "region", sx: pt.x, sy: pt.y }; setRegion({ x: pt.x, y: pt.y, w: 1, h: 1 }); return; }
    if (!id) { setSel(null); return; }
    setSel(id);
    const l = layers.find((x) => x.id === id)!; const b = boxOf(l); if (!b) return;
    drag.current = { kind, id, sx: pt.x, sy: pt.y, box: b };
  }
  function onMove(e: React.PointerEvent) {
    const d = drag.current; if (!d) return;
    if (d.kind === "pan") { setPan({ x: d.pan!.x + e.clientX - d.sx, y: d.pan!.y + e.clientY - d.sy }); return; }
    const pt = toDoc(e);
    if (d.kind === "region") { setRegion({ x: Math.min(d.sx, pt.x), y: Math.min(d.sy, pt.y), w: Math.abs(pt.x - d.sx), h: Math.abs(pt.y - d.sy) }); return; }
    const b = d.box!;
    if (d.kind === "move") setGhost({ id: d.id!, box: { ...b, x: Math.round(b.x + pt.x - d.sx), y: Math.round(b.y + pt.y - d.sy) } });
    else { const f = Math.max(0.2, Math.min(3, (b.w + pt.x - d.sx) / b.w)); setGhost({ id: d.id!, box: { x: b.x + (b.w - b.w * f) / 2, y: b.y + (b.h - b.h * f) / 2, w: b.w * f, h: b.h * f } }); }
  }
  function onUp() {
    const d = drag.current; drag.current = null;
    if (!d || d.kind === "pan") return;
    if (d.kind === "region") { setRegion((r) => (r && r.w > 8 && r.h > 8 ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) } : null)); return; }
    const g = ghost; setGhost(null);
    if (!g || !d.box) return;
    if (d.kind === "move" && (Math.abs(g.box.x - d.box.x) > 1 || Math.abs(g.box.y - d.box.y) > 1)) push({ op: "move", target: d.id!, x: g.box.x, y: g.box.y });
    if (d.kind === "resize") { const f = Math.round((g.box.w / d.box.w) * 100) / 100; if (Math.abs(f - 1) > 0.01) push({ op: "scale", target: d.id!, factor: f }); }
  }

  const shownLayers = layers.filter((l) => l.type !== "background");
  return (
    <div className="cs-editor">
      <div className="cs-toolbar row">
        <div className="row" role="group" aria-label="Công cụ">
          <button type="button" className={`btn small${tool === "select" ? " primary" : ""}`} onClick={() => setTool("select")} title="Chọn / kéo dời / kéo góc đổi cỡ">Chọn</button>
          <button type="button" className={`btn small${tool === "pan" ? " primary" : ""}`} onClick={() => setTool("pan")} title="Kéo khung nhìn">Kéo khung</button>
          <button type="button" className={`btn small${tool === "region" ? " primary" : ""}`} onClick={() => setTool("region")} title="Chọn vùng để chỉ sửa trong vùng đó">Chọn vùng</button>
          {region && <button type="button" className="btn small" onClick={() => setRegion(null)}>Bỏ vùng</button>}
        </div>
        <div className="row" role="group" aria-label="Thu phóng">
          <button type="button" className="btn small" onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))} aria-label="Thu nhỏ">−</button>
          <span className="muted" style={{ minWidth: 48, textAlign: "center" }}>{Math.round(scale * 100)}%</span>
          <button type="button" className="btn small" onClick={() => setZoom((z) => Math.min(6, z * 1.25))} aria-label="Phóng to">+</button>
          <button type="button" className="btn small" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>Vừa khung</button>
        </div>
        <div className="row" role="group" aria-label="Lịch sử">
          <button type="button" className="btn small" onClick={undo} disabled={!ops.length || busy} title="Ctrl+Z">Hoàn tác</button>
          <button type="button" className="btn small" onClick={redoOp} disabled={!redo.length || busy} title="Ctrl+Shift+Z">Làm lại</button>
          {p.originalUrl && <button type="button" className={`btn small${showCompare ? " primary" : ""}`} onClick={() => setShowCompare((v) => !v)}>Trước / sau</button>}
        </div>
      </div>

      <div className="cs-workspace">
        <div ref={stage} className={`cs-stage tool-${tool}`} onWheel={(e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom((z) => Math.min(6, Math.max(0.25, z * (e.deltaY < 0 ? 1.1 : 0.9)))); } }}
          onPointerMove={onMove} onPointerUp={onUp} onPointerDown={(e) => onDown(e)}>
          <div className="cs-canvas" style={{ width: W * scale, height: H * scale, transform: `translate(${pan.x}px, ${pan.y}px)` }}>
            <img src={img} alt="Xem trước thiết kế" width={W * scale} height={H * scale} draggable={false} style={{ opacity: busy ? 0.6 : 1 }} />
            {showCompare && p.originalUrl && (
              <div className="cs-before" style={{ width: `${compare}%` }}>
                <img src={p.originalUrl} alt="Bản đầu tiên" width={W * scale} height={H * scale} draggable={false} />
                <span className="chip">Trước (v1)</span>
              </div>
            )}
            <svg className="cs-overlay" viewBox={`0 0 ${W} ${H}`} width={W * scale} height={H * scale}>
              {shownLayers.map((l) => {
                const b = ghost?.id === l.id ? ghost.box : boxOf(l); if (!b || !l.visible) return null;
                const on = l.id === sel;
                return (
                  <g key={l.id}>
                    <rect x={b.x} y={b.y} width={b.w} height={b.h} className={`cs-box${on ? " on" : ""}${l.type === "product" ? " product" : ""}`} vectorEffect="non-scaling-stroke"
                      onPointerDown={(e) => onDown(e, l.id)} />
                    {on && p.canEdit && tool === "select" && l.type !== "table" && l.type !== "diagram" && (
                      <rect x={b.x + b.w - 14 / scale} y={b.y + b.h - 14 / scale} width={28 / scale} height={28 / scale} className="cs-handle" onPointerDown={(e) => onDown(e, l.id, "resize")} />
                    )}
                  </g>
                );
              })}
              {region && <rect x={region.x} y={region.y} width={region.w} height={region.h} className="cs-region" vectorEffect="non-scaling-stroke" />}
            </svg>
          </div>
        </div>
        {showCompare && <label className="row" style={{ marginTop: 6 }}>Trước ↔ Sau <input type="range" min={0} max={100} value={compare} onChange={(e) => setCompare(Number(e.target.value))} style={{ flex: 1 }} /></label>}
        {msg && <p className={msg.ok ? "flash ok" : "flash err"} role="status">{msg.text}</p>}
        {busy && <p className="muted" role="status">Đang dựng lại ảnh…</p>}
      </div>

      <aside className="cs-side">
        {p.canEdit && (
          <section className="card tight">
            <h3>Chỉnh sửa bằng AI (tiếng Việt)</h3>
            <textarea value={cmd} onChange={(e) => setCmd(e.target.value)} rows={2} maxLength={600} placeholder="VD: Giảm kích thước logo 15%" style={{ width: "100%" }} />
            <div className="row" style={{ marginTop: 6 }}>
              <button type="button" className="btn small" disabled={!cmd.trim() || busy} onClick={() => preview(ops, cmd)}>Xem trước</button>
              <button type="button" className="btn small primary" disabled={!cmd.trim() || busy} onClick={() => save(cmd)}>Áp dụng → phiên bản mới</button>
            </div>
            <details style={{ marginTop: 6 }}><summary className="muted">Lệnh mẫu</summary>
              <ul className="list">{EXAMPLES.map((x) => <li key={x}><button type="button" className="btn small" onClick={() => { setCmd(x); if (/vùng/.test(x)) setTool("region"); }}>{x}</button></li>)}</ul>
            </details>
            <p className="muted" style={{ fontSize: 12 }}>Hiểu lệnh bằng quy tắc (0 đ). Sản phẩm luôn khóa điểm ảnh: chỉ dời/đổi cỡ giữ tỉ lệ/lật, không đổi màu/kết cấu. Logo không nhỏ hơn mức tối thiểu, không ẩn.</p>
          </section>
        )}
        <section className="card tight">
          <h3>Lớp</h3>
          <ul className="list cs-layers">
            {[...layers].reverse().map((l) => (
              <li key={l.id} className={l.id === sel ? "on" : ""}>
                <button type="button" className="link" onClick={() => setSel(l.id)}>{TYPE_LABEL[l.type] ?? l.type}{l.role ? ` · ${l.role}` : ""}{!l.visible ? " (ẩn)" : ""}</button>
                {p.canEdit && l.type !== "background" && (
                  <span className="row" style={{ gap: 4 }}>
                    <button type="button" className="btn small" title={l.visible ? "Ẩn" : "Hiện"} disabled={l.type === "logo"} onClick={() => push({ op: "visibility", target: l.id, visible: !l.visible })}>{l.visible ? "Ẩn" : "Hiện"}</button>
                    <button type="button" className="btn small" title={l.locked ? "Mở khóa" : "Khóa"} disabled={l.type === "product"} onClick={() => push({ op: "lock", target: l.id, locked: !l.locked })}>{l.locked ? "Mở khóa" : "Khóa"}</button>
                    <button type="button" className="btn small" title="Lên trên" onClick={() => push({ op: "order", target: l.id, dir: "up" })}>↑</button>
                    <button type="button" className="btn small" title="Xuống dưới" onClick={() => push({ op: "order", target: l.id, dir: "down" })}>↓</button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
        {selected && p.canEdit && selected.type !== "background" && (
          <section className="card tight">
            <h3>{TYPE_LABEL[selected.type] ?? selected.type}{selected.locked ? " · đã khóa" : ""}</h3>
            <div className="row">
              <button type="button" className="btn small" onClick={() => push({ op: "scale", target: selected.id, factor: 0.9 })}>Nhỏ 10%</button>
              <button type="button" className="btn small" onClick={() => push({ op: "scale", target: selected.id, factor: 1.1 })}>Lớn 10%</button>
              {selected.type !== "logo" && <button type="button" className="btn small" onClick={() => push({ op: "rotate", target: selected.id, deg: ((selected.rotate ?? 0) - 5) })}>Xoay −5°</button>}
              {selected.type !== "logo" && <button type="button" className="btn small" onClick={() => push({ op: "rotate", target: selected.id, deg: ((selected.rotate ?? 0) + 5) })}>Xoay +5°</button>}
              {selected.type === "product" && <button type="button" className="btn small" onClick={() => push({ op: "flip", target: selected.id })}>Lật ngang</button>}
              {(["left", "center", "right"] as const).map((s) => <button key={s} type="button" className="btn small" onClick={() => push({ op: "align", target: selected.id, side: s })}>{s === "left" ? "Trái" : s === "right" ? "Phải" : "Giữa"}</button>)}
            </div>
            {selected.type === "text" && (
              <form className="stack" style={{ marginTop: 8 }} onSubmit={(e) => { e.preventDefault(); const t = String(new FormData(e.currentTarget).get("t") ?? ""); if (t.trim()) push({ op: "set_text", target: selected.id, text: t.slice(0, 400) }); }}>
                <textarea name="t" defaultValue={selected.text} key={selected.id + (selected.text ?? "")} rows={2} maxLength={400} style={{ width: "100%" }} />
                <div className="row">
                  <button type="submit" className="btn small">Đổi chữ</button>
                  <button type="button" className="btn small" onClick={() => push({ op: "text_size", target: selected.id, factor: 0.9 })}>Chữ nhỏ hơn</button>
                  <button type="button" className="btn small" onClick={() => push({ op: "text_size", target: selected.id, factor: 1.1 })}>Chữ lớn hơn</button>
                </div>
                <p className="muted" style={{ fontSize: 12 }}>Số liệu/chứng nhận không có trong MES/claim đã duyệt sẽ bị kiểm tra code chặn.</p>
              </form>
            )}
          </section>
        )}
        {p.canEdit && (
          <section className="card tight">
            <div className="row">
              <button type="button" className="btn primary" disabled={!ops.length || busy} onClick={() => save()}>Lưu phiên bản ({ops.length} thay đổi)</button>
              {!!ops.length && <button type="button" className="btn" disabled={busy} onClick={() => { setOps([]); setRedo([]); void preview([]); }}>Bỏ thay đổi</button>}
            </div>
          </section>
        )}
        <section className="card tight">
          <h3>Lịch sử phiên bản</h3>
          <ul className="list cs-versions">
            {p.versions.map((v) => (
              <li key={v.version} className={v.version === p.viewing ? "on" : ""}>
                {v.thumb && <img src={v.thumb} alt={`v${v.version}`} width={56} height={56} loading="lazy" />}
                <div style={{ minWidth: 0, flex: 1 }}>
                  <b>v{v.version}</b>{v.version === p.version ? " (hiện tại)" : ""} <span className="muted" style={{ fontSize: 12 }}>{v.when}</span>
                  <div className="muted" style={{ fontSize: 12, wordBreak: "break-word" }}>{v.note ?? ""}</div>
                  <div className="row" style={{ gap: 4 }}>
                    <a className="btn small" href={`?tab=edit&doc=${p.docId}&v=${v.version}`}>Xem</a>
                    {p.canEdit && v.version !== p.version && <button type="button" className="btn small" disabled={busy} onClick={() => restore(v.version)}>{v.version === 1 ? "Khôi phục bản gốc" : "Khôi phục"}</button>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
        <section className="card tight">
          <h3>Tải xuống v{p.viewing}</h3>
          <div className="row">
            {(["png", "jpg", "webp"] as const).map((f) => <a key={f} className="btn small" href={`${p.exportBase}?dl=${f}`}>{f.toUpperCase()}</a>)}
          </div>
          <p className="muted" style={{ fontSize: 12 }}>Ảnh chưa duyệt chỉ dùng nội bộ; ảnh đăng tự động phải đạt GPT ≥ 90 (+ người khi cần).</p>
        </section>
      </aside>
    </div>
  );
}
