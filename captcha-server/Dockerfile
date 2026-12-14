# Argus CAPTCHA — single-container verification service.
# Serves: API (/v1/challenge/*, /v1/siteverify), the widget (/v1/widget/*),
# assets (/v1/asset/*), and an optional built-in demo page at "/".
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY node/core ./node/core
COPY captcha-server ./captcha-server
COPY captcha-server/web ./captcha-server/web
RUN pnpm install --frozen-lockfile=false
RUN pnpm --filter @argus-lib/captcha-core build \
 && pnpm --filter @argus-lib/captcha-server build \
 && pnpm --filter @argus-lib/captcha-web build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=build /app/node/core ./node/core
COPY --from=build /app/captcha-server ./captcha-server
# Widget files served at /v1/widget/*
COPY --from=build /app/captcha-server/web/dist ./captcha-server/web/dist
ENV ARGUS_WIDGET_DIR=/app/captcha-server/web/dist
WORKDIR /app/captcha-server
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8080/v1/healthz || exit 1
CMD ["node", "dist/main.js"]
