FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY packages ./packages
COPY server ./server
COPY backends/node ./backends/node
RUN pnpm install --frozen-lockfile=false
RUN pnpm --filter @argus-captcha/core build && pnpm --filter @argus-captcha/server build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages/core/dist ./packages/core/dist
COPY --from=build /app/packages/core/package.json ./packages/core/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/node_modules/@argus-captcha ./node_modules/@argus-captcha
WORKDIR /app/server
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8080/v1/healthz || exit 1
CMD ["node", "dist/main.js"]
