/* 6 Visual Skills của Creative Studio (§III) — hồ sơ đầy đủ + nạp theo nhu cầu (progressive disclosure).
   Phân loại rõ:
   - kmc_runtime : chạy trong KMC (đoạn hướng dẫn nạp vào prompt A13/A14 + code TypeScript trong src/creative/*).
   - script      : xử lý ảnh bằng code (sharp/libvips) — thay cho lệnh ImageMagick, không chạy script ngoài.
   - external_api: API tạo/sửa ảnh trả phí — chỉ qua adapter, TẮT mặc định, fail closed.
   - claude_code : skill gốc dành cho Claude Code (không chạy trong KMC) — chỉ là nguồn phương pháp.
   Bằng chứng dùng thật: mỗi phiên bản ảnh ghi skill_versions (id@version) vào kmc.creative_versions + media_assets. */
import { z } from "zod";

export type SkillKind = "kmc_runtime" | "script" | "external_api" | "claude_code";
export interface SkillCase { name: string; input: string; expect: string }
export interface VisualSkill {
  id: string; name: string; version: string; description: string;
  source: { repo: string; path: string; commit: string | null; url: string | null; license: string; adapted: string };
  kinds: SkillKind[];
  allowed_tools: string[];
  input_schema: string; output_schema: string;
  triggers: string[];                 // mode / điều kiện kích hoạt
  examples: string[];
  validation: string[];               // kiểm chứng đầu ra (code)
  failure: string[];                  // xử lý khi lỗi
  tests: SkillCase[];                 // test case (tests/creative_*.test.ts)
  security: string;                   // truy cập tệp/mạng, chi phí
  summary: string;                    // nạp luôn (ngắn)
  details: string;                    // chỉ nạp khi skill được kích hoạt
}

const PIN = {
  canvas: "c82f95bc9d46711013adb11f692bcd915f559ce0",
  commercial: "e3419a0ee8942cdd178dcb3aebee9b24e5f34a3f",
  imagemagick: "6aff72d014ac1268c7ecbfbcbc393485dda8c412",
  baoyu: "bf1ff076e25f8da4a339eb1c8cf03361fea5ea4c",
};

export const SKILLS: VisualSkill[] = [
  {
    id: "creative-canvas-design", name: "Canvas Design (Kavix B2B)", version: "1.0.0",
    description: "Tư duy mỹ thuật có chủ đích: design philosophy → phân cấp thị giác → bố cục lưới → khoảng trống → typography → màu, chuyển thể cho ảnh công nghiệp B2B.",
    source: { repo: "anthropics/skills", path: "skills/canvas-design/SKILL.md", commit: PIN.canvas, url: `https://github.com/anthropics/skills/tree/${PIN.canvas}/skills/canvas-design`, license: "Apache-2.0", adapted: "Giữ phương pháp (triết lý → thể hiện → tinh chỉnh, 'tay nghề chuyên gia'); bỏ phần nghệ thuật trừu tượng, PDF, phông kèm theo; thêm ràng buộc B2B (tối thiểu chữ, sản phẩm là trung tâm)." },
    kinds: ["kmc_runtime"], allowed_tools: ["creative_brief", "creative_concepts"],
    input_schema: "CreativeRequest {request, mode, sku?, channel?, style?}", output_schema: "BriefT + ConceptT[3] (designer.ts)",
    triggers: ["text_to_image", "variant", "ad_design", "from_article", "batch"],
    examples: ["Ảnh quảng cáo F120 cho nhà thầu M&E → triết lý 'độ tin cậy kỹ thuật', bố cục 60/40 sản phẩm phải, 1 tiêu đề + 3 lợi ích"],
    validation: ["Đủ 3 concept khác biệt (template/phong cách/góc tiếp cận khác nhau)", "Không chồng lấn, không tràn chữ (checks.ts)", "≤ 2 phông chữ, ≤ 1 tiêu đề"],
    failure: ["Thiếu dữ kiện → needs_input (hỏi lại), không tự bịa", "Concept trùng nhau → loại, giữ concept hợp lệ"],
    tests: [{ name: "3 concept khác biệt", input: "Tạo ảnh quảng cáo F120 2x1.5", expect: "3 concept, template_id khác nhau ≥ 2" }],
    security: "Chỉ đọc brief + dữ kiện đã duyệt; không truy cập mạng/tệp.",
    summary: "Thiết kế có chủ đích: mỗi ảnh một ý chính, phân cấp rõ (tiêu đề → sản phẩm → lợi ích → CTA), khoảng trống rộng, tối đa 2 cỡ chữ chính.",
    details: [
      "Quy trình: (1) viết 1 câu triết lý thiết kế cho concept; (2) chọn lưới và điểm nhìn chính; (3) đặt sản phẩm là trung tâm thị giác;",
      "(4) chữ tối thiểu: 1 tiêu đề ≤ 12 từ, ≤ 3 lợi ích ngắn, 1 CTA; (5) khoảng trống ≥ 30% khung; (6) màu: nền trung tính + 1 màu nhấn thương hiệu;",
      "(7) tinh chỉnh như chuyên gia: căn lề thẳng hàng, khoảng cách đều, không phần tử chạm mép, không chồng lấn.",
      "Cấm: biến ảnh B2B thành tranh trừu tượng, hiệu ứng thừa, nhiều phông, nhồi chữ.",
    ].join(" "),
  },
  {
    id: "creative-commercial", name: "Commercial Product Design", version: "1.0.0",
    description: "Phương pháp ảnh thương mại sản phẩm: thứ tự dựng prompt (bất biến sản phẩm → vai trò → bối cảnh → ánh sáng → camera → bố cục → tông → ràng buộc), thay nền, vùng an toàn chữ.",
    source: { repo: "fal-ai-community/skills", path: "skills/claude.ai/commercial/SKILL.md", commit: PIN.commercial, url: `https://github.com/fal-ai-community/skills/tree/${PIN.commercial}/skills/claude.ai/commercial`, license: "MIT", adapted: "Chỉ lấy phương pháp, không dùng genmedia CLI/fal; không phụ thuộc nhà cung cấp; sản phẩm luôn ghép lại bằng code (PRODUCT LOCK) nên prompt AI chỉ tả NỀN." },
    kinds: ["kmc_runtime"], allowed_tools: ["creative_concepts", "image_background_prompt"],
    input_schema: "ConceptT + CreativeStyle", output_schema: "bg_prompt (EN, chỉ bối cảnh), layout plan",
    triggers: ["text_to_image", "ad_design", "product_studio", "variant"],
    examples: ["Nền studio than chì, strip light hai bên, mặt bàn trống cho sản phẩm — không vẽ cáp, không chữ"],
    validation: ["Prompt nền không chứa tên/mô tả sản phẩm cần vẽ", "Có 'no text, no logo'", "Vùng trống cho sản phẩm + chữ"],
    failure: ["Nhà cung cấp ảnh tắt/không giá → dùng nền phẳng/gradient theo phong cách (không gọi AI)"],
    tests: [{ name: "prompt nền không vẽ sản phẩm", input: "concept premium-industrial", expect: "bg_prompt chứa 'no cable' / không chứa 'F120'" }],
    security: "Không gửi dữ liệu nội bộ/khách hàng vào prompt ảnh.",
    summary: "Ảnh thương mại: sản phẩm thật là bất biến; AI (nếu bật) chỉ tạo bối cảnh/ánh sáng; chừa vùng an toàn cho chữ.",
    details: [
      "Thứ tự mô tả concept: bất biến sản phẩm (ảnh gốc đã duyệt, không đổi) → vai trò ảnh (hero/ứng dụng/thông số) → bối cảnh → ánh sáng (softbox, rim light) → góc máy → bố cục → tông màu → ràng buộc.",
      "Vật liệu cáp: vỏ LSZH mờ, lá AL/PET bạc ánh kim, ruột đồng — mô tả để chọn ánh sáng, KHÔNG để AI vẽ lại.",
      "Thay nền: giữ nguyên điểm ảnh sản phẩm, bóng đổ mềm cùng hướng sáng, nền không cạnh tranh với sản phẩm.",
    ].join(" "),
  },
  {
    id: "creative-image-processing", name: "Image Processing (sharp — thay ImageMagick)", version: "1.0.0",
    description: "Xử lý ảnh bằng sharp/libvips trong Node: kiểm tệp, xoay theo EXIF, bỏ metadata, resize, crop, chuyển định dạng, pHash, tách nền trơn, ghép lớp, xuất PNG/WebP/JPG.",
    source: { repo: "MarkusBitterman/claude-imagemagick-plugin", path: "skills/imagemagick/SKILL.md", commit: PIN.imagemagick, url: `https://github.com/MarkusBitterman/claude-imagemagick-plugin/tree/${PIN.imagemagick}`, license: "Apache-2.0", adapted: "Không cài plugin/hook/script; chỉ lấy nguyên tắc (không ghi đè gốc, bỏ EXIF, làm phẳng trước JPEG, kiểm trước khi xử lý). sharp đã có trong dự án (qua Next.js) nên không thêm ImageMagick." },
    kinds: ["script"], allowed_tools: ["imaging.ts", "render.ts", "fidelity.ts"],
    input_schema: "Buffer ảnh (PNG/JPEG/WebP ≤ 12 MB, ≤ 40 MP)", output_schema: "Buffer PNG/WebP/JPG + metadata (sha256, phash, kích thước)",
    triggers: ["upload", "render", "export", "edit"],
    examples: ["Tải ảnh .jpg 4000×3000 → xoay theo EXIF, bỏ GPS/EXIF, thu về ≤ 3000 px, lưu WebP q95"],
    validation: ["Giải mã toàn bộ ảnh trước khi nhận (chặn tệp giả)", "Không bao giờ ghi đè ảnh gốc (bản mới = asset mới)", "sha256 trùng khi đọc lại"],
    failure: ["Ảnh hỏng/sai định dạng → từ chối với lý do", "Ảnh quá lớn → từ chối, không xử lý"],
    tests: [{ name: "chặn SVG/PDF giả ảnh", input: "<svg onload=…>", expect: "IMAGE_INVALID" }, { name: "bỏ EXIF", input: "JPEG có EXIF", expect: "ảnh lưu không còn EXIF" }],
    security: "Không chạy lệnh shell; giới hạn điểm ảnh chống bom giải nén; xử lý trong bộ nhớ.",
    summary: "Mọi xử lý ảnh bằng code tất định (sharp), không gọi AI.",
    details: "Nguyên tắc: kiểm tra → xử lý trên bản sao → xuất bản mới; JPEG luôn làm phẳng nền trắng; giữ bản gốc để khôi phục.",
  },
  {
    id: "creative-image-gen", name: "AI Image Generation/Editing (adapter)", version: "1.0.0",
    description: "Adapter tạo/sửa ảnh qua API chính thức (OpenAI Images, Google Gemini Image) — chỉ tạo NỀN/BỐI CẢNH; tên model lấy từ cấu hình, không hardcode; tắt mặc định.",
    source: { repo: "JimLiu/baoyu-skills", path: "skills/baoyu-image-gen/SKILL.md (v2.2.0)", commit: PIN.baoyu, url: `https://github.com/JimLiu/baoyu-skills/tree/${PIN.baoyu}/skills/baoyu-image-gen`, license: "MIT", adapted: "Chọn lọc: quy tắc kích thước (bội 16, cạnh ≤ 3840, tỉ lệ ≤ 3:1), endpoint images/generations + images/edits (mask), Gemini generateContent IMAGE; câu giữ nhận dạng. Bỏ: codex-cli/đăng nhập không chính thức, tự bật nhà cung cấp, model mặc định cứng." },
    kinds: ["external_api"], allowed_tools: ["providers.ts"],
    input_schema: "{prompt (EN, chỉ nền), width, height, image?, mask?}", output_schema: "PNG + {provider, model, cost_vnd}",
    triggers: ["text_to_image (khi cờ ai_generation bật)", "edit (khi cờ ai_editing bật)"],
    examples: ["Nền nhà máy mờ cho ảnh ứng dụng — gắn nhãn 'Ảnh minh họa', origin ai_simulated"],
    validation: ["Có giá đã xác minh + trần ngân sách", "Ảnh trả về giải mã được, đúng kích thước yêu cầu (resize cover)", "Sản phẩm ghép lại bằng code sau đó"],
    failure: ["Thiếu khóa/giá/cờ → không gọi, dùng nền phẳng (fail closed)", "Lỗi nhà cung cấp → hủy đặt chỗ ngân sách, ghi llm_calls lỗi"],
    tests: [{ name: "fail closed khi chưa có giá", input: "image_providers.openai.enabled=false", expect: "usableImageProvider = null" }],
    security: "Khóa API chỉ ở máy chủ; không gửi ảnh khách hàng/nội bộ; không gửi ảnh sản phẩm để AI vẽ lại.",
    summary: "AI ảnh chỉ tạo nền/bối cảnh khi được bật và có ngân sách; không bao giờ vẽ lại sản phẩm, logo, chữ, chứng nhận.",
    details: "Prompt nền: tiếng Anh, mô tả bối cảnh + ánh sáng + vùng trống; luôn kèm 'no text, no logo, no cable, no product'. Ảnh nhà máy/công trình/phòng thí nghiệm AI chỉ là minh họa, phải gắn nhãn.",
  },
  {
    id: "kavix-brand-design", name: "Kavix Brand Design", version: "1.0.0",
    description: "Bộ nhận diện KAVIX có phiên bản (CEO duyệt): logo gốc (không vẽ lại/đổi màu), kích thước tối thiểu + vùng an toàn, phông Be Vietnam Pro, giọng điệu, CTA, danh sách cấm; RAL 6037 chỉ là màu tham chiếu sản phẩm.",
    source: { repo: "nội bộ KMC", path: "src/creative/brand.ts + kmc.creative_brand_versions", commit: null, url: null, license: "Nội bộ Kavix", adapted: "Cấu trúc theo anthropics/skills brand-guidelines (Apache-2.0); dữ liệu từ tài nguyên đã duyệt trong KMC." },
    kinds: ["kmc_runtime", "script"], allowed_tools: ["brand.ts", "checks.ts"],
    input_schema: "BrandKit (version, spec)", output_schema: "brandBrief (prompt) + kiểm tra logo/màu/CTA",
    triggers: ["mọi mode"],
    examples: ["Nền tối → logo gốc đặt trên ô trắng (chưa có bản logo nền tối được duyệt)"],
    validation: ["Logo ≥ 140 px, vùng an toàn 25% chiều cao logo", "Không có cụm cấm", "Màu chính thức chỉ khi đã duyệt"],
    failure: ["Thiếu tài nguyên → hiện ở tab Tài nguyên thương hiệu, cho tải lên + duyệt"],
    tests: [{ name: "logo nhỏ", input: "logo 90 px", expect: "FAIL logo" }],
    security: "Chỉ dùng tài nguyên đã duyệt.",
    summary: "Logo KAVIX gốc, không vẽ lại/đổi màu; Be Vietnam Pro; CTA chuẩn; không tự quy đổi RAL sang HEX.",
    details: "Giọng điệu: kỹ thuật, đáng tin, ngắn gọn; không so sánh tuyệt đối ('tốt nhất', 'số 1'); không tự đặt chứng nhận. Màu RAL 6037 (xanh lá) là màu vỏ sản phẩm HOMESAFE theo MES — không phải màu thương hiệu, không quy đổi HEX khi chưa có dữ liệu duyệt.",
  },
  {
    id: "kavix-product-fidelity", name: "Kavix Product Fidelity (PRODUCT LOCK)", version: "1.0.0",
    description: "Ưu tiên cao nhất: sản phẩm luôn là điểm ảnh của ảnh gốc đã duyệt, ghép bằng code; đối chiếu sau dựng; không kiểm chứng được → HUMAN_REVIEW_REQUIRED.",
    source: { repo: "nội bộ KMC", path: "src/creative/fidelity.ts + render.ts + kmc.product_references", commit: null, url: null, license: "Nội bộ Kavix", adapted: "Thiết kế riêng cho cáp KAVIX (số lõi, màu lõi, lớp chống nhiễu, dây thoát nhiễu, vật liệu theo MES)." },
    kinds: ["kmc_runtime", "script"], allowed_tools: ["render.ts", "fidelity.ts", "technical.ts (MES)"],
    input_schema: "ProductLayer + ảnh gốc + mặt nạ + ảnh tham chiếu duyệt", output_schema: "FidelityResult (PASS | FAIL | HUMAN_REVIEW_REQUIRED, lệch trung bình, % bị che)",
    triggers: ["mọi ảnh có lớp sản phẩm"],
    examples: ["AI thay nền → ghép lại cáp gốc → lệch 0,0/255 → PASS (nếu ảnh tham chiếu đã duyệt)"],
    validation: ["Lệch trung bình ≤ 2,5/255 trong vùng mặt nạ", "≤ 0,5% diện tích bị che", "Không phóng to > 150%", "Có SKU + ảnh tham chiếu duyệt"],
    failure: ["Không tách được nền / mặt nạ kém / chưa có ảnh duyệt → HUMAN_REVIEW_REQUIRED", "Sản phẩm bị đổi → FAIL, không cho duyệt"],
    tests: [{ name: "sản phẩm bị vẽ đè", input: "phủ màu lên vùng sản phẩm", expect: "FAIL" }, { name: "chưa có ảnh duyệt", input: "refApproved=false", expect: "HUMAN_REVIEW_REQUIRED" }],
    security: "MES chỉ đọc; thông số chỉ lấy từ MES/claim đã duyệt.",
    summary: "PRODUCT LOCK: không vẽ lại, không đổi màu/số lõi/kết cấu sản phẩm; chỉ dời/đổi cỡ giữ tỉ lệ; số liệu chỉ từ MES.",
    details: "Quy trình: ảnh gốc đã duyệt → mặt nạ → khóa vùng → AI chỉ tạo nền → ghép lại sản phẩm thật bằng code → đối chiếu sai lệch → GPT kiểm. Không chắc chắn → HUMAN_REVIEW_REQUIRED. Hard fail: sai số lõi, màu lõi, lớp chống nhiễu, dây thoát nhiễu, vật liệu, cỡ, chữ in trên vỏ, tiêu chuẩn.",
  },
];
export const SKILL_BY_ID = Object.fromEntries(SKILLS.map((s) => [s.id, s])) as Record<string, VisualSkill>;

/** Skill áp dụng cho một mode (+ có sản phẩm/AI ảnh hay không). Luôn có brand + fidelity khi có sản phẩm. */
export function skillsFor(mode: string, o: { product: boolean; aiImage: boolean }): VisualSkill[] {
  const ids = new Set<string>(["kavix-brand-design", "creative-image-processing"]);
  if (o.product) ids.add("kavix-product-fidelity");
  for (const s of SKILLS) if (s.triggers.some((t) => t.split(" ")[0] === mode)) ids.add(s.id);
  if (o.aiImage) ids.add("creative-image-gen"); else ids.delete("creative-image-gen");
  return SKILLS.filter((s) => ids.has(s.id));
}
/** Progressive disclosure: summary của mọi skill liên quan + details chỉ của skill được kích hoạt cho lượt này. */
export function skillPrompt(active: VisualSkill[]): string {
  return active.map((s) => `### ${s.name} v${s.version}\n${s.summary}\n${s.details}`).join("\n\n");
}
export function skillVersions(active: VisualSkill[]): Record<string, string> {
  return Object.fromEntries(active.map((s) => [s.id, s.version]));
}
export const SkillMeta = z.object({ id: z.string(), version: z.string() });
