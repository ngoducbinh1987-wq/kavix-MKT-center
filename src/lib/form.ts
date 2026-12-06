/** FormData readers (no server-only import, so they are unit-testable). */
export const str = (f: FormData, k: string, max = 5000) => String(f.get(k) ?? "").trim().slice(0, max);
export const num = (f: FormData, k: string) => {
  const v = String(f.get(k) ?? "").replace(/[.\s]/g, "").replace(",", ".");
  return v === "" ? null : Number(v);
};
/** Decimal (prices in USD, ratios): "3.75", "3,75", "1.234,5" all work. Use num() for VND amounts ("2.000.000"). */
export const dec = (f: FormData, k: string) => {
  let v = String(f.get(k) ?? "").replace(/\s/g, "");
  if (v === "") return null;
  if (v.includes(",")) v = v.replace(/\./g, "").replace(",", ".");
  else if ((v.match(/\./g) ?? []).length > 1) v = v.replace(/\./g, "");
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
};
