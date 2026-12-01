FROM node:24-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS node-base

FROM node-base AS build
WORKDIR /app
RUN npm install --global pnpm@12.9.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm server:build && mkdir -p /runtime/data && touch /runtime/data/.keep

FROM node-base AS runtime
WORKDIR /app
RUN groupadd --gid 65532 progress \
 && useradd --uid 65532 --gid 65532 --no-create-home --no-log-init progress \
 && install -d -m 0755 /nodejs/bin \
 && ln -s /usr/local/bin/node /nodejs/bin/node
COPY --from=build --chown=65532:65532 /runtime/data /data
COPY --from=build /app/dist ./dist
COPY --from=build /app/server-dist ./server-dist
COPY --chmod=0644 package.json LICENSE THIRD_PARTY_NOTICES.md ./
USER 65532:65532
ENV HOST=0.0.0.0 PORT=8787 PROGRESS_DATA_DIR=/data
EXPOSE 8787
ENTRYPOINT ["/nodejs/bin/node"]
CMD ["server-dist/index.js"]

FROM build AS codex-download
ARG TARGETARCH
ARG CODEX_VERSION=0.172.0
RUN case "$TARGETARCH" in amd64) arch=x64 ;; arm64) arch=arm64 ;; *) exit 1 ;; esac \
 && npm pack --pack-destination /tmp "@openai/codex@${CODEX_VERSION}-linux-${arch}" > /tmp/codex-archive \
 && tar -xzf "/tmp/$(cat /tmp/codex-archive)" -C /tmp \
 && binary="$(find /tmp/package/vendor -type f -name codex -print -quit)" \
 && install -m 0755 "$binary" /tmp/codex \
 && install -d -m 0700 /runtime/codex && touch /runtime/codex/.keep

FROM runtime AS codex
COPY --from=codex-download /tmp/codex /usr/local/bin/codex
COPY --from=codex-download --chown=65532:65532 /runtime/codex /codex
ENV PROGRESS_CODEX=1 CODEX_HOME=/codex PROGRESS_CODEX_BIN=/usr/local/bin/codex HOME=/codex TMPDIR=/tmp

FROM runtime
