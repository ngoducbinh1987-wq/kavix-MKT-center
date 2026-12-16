/* Logo KAVIX gốc (tệp nguyên bản, không vẽ lại) cho tab Tài nguyên thương hiệu. Cần đăng nhập. */
import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { errorResponse } from "@/lib/api";
import { requireAction } from "@/lib/session";
import { LOGO_FILE } from "@/creative/storage";

export async function GET() {
  try {
    await requireAction("content.read");
    const b = await fs.readFile(LOGO_FILE());
    return new NextResponse(new Uint8Array(b), { headers: { "content-type": "image/png", "cache-control": "private, max-age=86400" } });
  } catch (e) {
    return errorResponse(e);
  }
}
