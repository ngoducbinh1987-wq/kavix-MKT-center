# KMC Video Worker — chạy trên VPS OVH (không chạy trên Vercel). Build từ gốc repo:
#   docker build -f deploy/video/Dockerfile -t kmc-video-worker .
# Không có mật khẩu DB/khóa AI trong ảnh; bí mật nhận qua env-file lúc chạy (xem install-video-worker.sh).
FROM node:22-bookworm-slim
ENV DEBIAN_FRONTEND=noninteractive HYPERFRAMES_NO_TELEMETRY=1 DO_NOT_TRACK=1 NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates fonts-noto-core \
      libnss3 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 libasound2 libpango-1.0-0 libcairo2 \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/kmc-video
# Phiên bản ghim (đã kiểm 14/12/2026): HyperFrames 0.10.43 (Apache-2.0), GSAP 3.15.0, Be Vietnam Pro (OFL).
RUN npm init -y >/dev/null && npm i --no-audit --no-fund hyperframes@0.10.43 gsap@3.15.0 @fontsource/be-vietnam-pro@5 tsx@4 zod@4
RUN mkdir -p runtime/fonts runtime/sfx runtime/brand && cp node_modules/gsap/dist/gsap.min.js runtime/ \
    && for s in vietnamese latin; do for w in 400 600 800; do cp node_modules/@fontsource/be-vietnam-pro/files/be-vietnam-pro-$s-$w-normal.woff2 runtime/fonts/bvp-$s-$w.woff2; done; done
# Trình duyệt headless cho HyperFrames (tải bản chính thức của Chrome for Testing)
RUN useradd -m -u 10101 kmcvideo && chown -R kmcvideo /opt/kmc-video
USER kmcvideo
RUN npx hyperframes browser ensure
COPY --chown=kmcvideo deploy/video/sfx runtime/sfx
COPY --chown=kmcvideo deploy/video/music runtime/music
COPY --chown=kmcvideo deploy/video/brand runtime/brand
COPY --chown=kmcvideo video/kit video/kit
COPY --chown=kmcvideo src/video src/video
COPY --chown=kmcvideo deploy/video/tsconfig.json tsconfig.json
ENV VIDEO_RUNTIME_DIR=/opt/kmc-video/runtime VIDEO_KIT_DIR=/opt/kmc-video/video/kit VIDEO_DATA_DIR=/data HYPERFRAMES_BIN=/opt/kmc-video/node_modules/.bin/hyperframes PORT=8787
EXPOSE 8787
CMD ["npx", "tsx", "src/video/worker/main.ts"]
