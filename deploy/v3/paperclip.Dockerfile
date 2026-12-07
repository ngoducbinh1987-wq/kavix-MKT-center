FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git tini && npm i -g paperclipai@2026.1202.0 && mkdir /data && chown node /data
USER node
WORKDIR /data
ENTRYPOINT ["tini","--"]
CMD ["paperclipai","run"]
