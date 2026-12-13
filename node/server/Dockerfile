FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY node/core ./node/core
COPY node/server ./node/server
RUN pnpm install --frozen-lockfile=false
RUN pnpm --filter @argus-lib/captcha-core build && pnpm --filter @argus-lib/captcha-server build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/node/core/dist ./node/core/dist
COPY --from=build /app/node/core/package.json ./node/core/package.json
COPY --from=build /app/node/server/dist ./node/server/dist
COPY --from=build /app/node/server/package.json ./node/server/package.json
COPY --from=build /app/package.json /app/pnpm-workspace.yaml ./
WORKDIR /app/node/server
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8080/v1/healthz || exit 1
CMD ["node", "dist/main.js"]
