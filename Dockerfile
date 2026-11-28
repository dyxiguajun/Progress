FROM node:24-bookworm-slim AS build
WORKDIR /app
RUN npm install --global pnpm@12.9.1
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build && pnpm server:build

FROM node:24-bookworm-slim
WORKDIR /app
RUN mkdir -p /data && chown node:node /data
COPY --from=build /app/dist ./dist
COPY --from=build /app/server-dist ./server-dist
COPY package.json LICENSE THIRD_PARTY_NOTICES.md ./
USER node
ENV HOST=0.0.0.0 PORT=8787 PROGRESS_DATA_DIR=/data
EXPOSE 8787
CMD ["node", "server-dist/index.js"]
