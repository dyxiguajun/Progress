FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@12.9.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm server:build && mkdir -p /runtime/data && touch /runtime/data/.keep

FROM gcr.io/distroless/nodejs24-debian13:nonroot
WORKDIR /app
COPY --from=build --chown=65532:65532 /runtime/data /data
COPY --from=build /app/dist ./dist
COPY --from=build /app/server-dist ./server-dist
COPY --chmod=0644 package.json LICENSE THIRD_PARTY_NOTICES.md ./
USER 65532:65532
ENV HOST=0.0.0.0 PORT=8787 PROGRESS_DATA_DIR=/data
EXPOSE 8787
CMD ["server-dist/index.js"]
