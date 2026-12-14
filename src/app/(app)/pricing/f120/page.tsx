import { redirect } from "next/navigation";
/** CEO 15/12/2026 00:29: bỏ mục So sánh F120 — dùng Bảng so sánh giá (theo Excel đã duyệt). Dữ liệu cũ giữ nguyên trong DB. */
export default function F120Removed() { redirect("/pricing/model"); }
