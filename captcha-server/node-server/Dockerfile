# Argus CAPTCHA — pure-API verification service (single container).
# Serves the challenge API (/v1/challenge/*, /v1/siteverify, /v1/verify,
# /v1/session, /v1/providers), asset images (/v1/asset/*), health, and the admin
# config API. It does NOT serve widget/frontend files — the browser widget is the
# standalone @argus-lib/captcha-web SDK, rendered inline by the host page.
FROM node:22-alpine AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* tsconfig.base.json ./
COPY backend-sdk/captcha-nodejs ./backend-sdk/captcha-nodejs
COPY captcha-server/node-server ./captcha-server/node-server
RUN pnpm install --frozen-lockfile=false
RUN pnpm --filter @argus-lib/captcha-core build \
 && pnpm --filter @argus-lib/captcha-server build

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=build /app/backend-sdk/captcha-nodejs ./backend-sdk/captcha-nodejs
COPY --from=build /app/captcha-server/node-server ./captcha-server/node-server
WORKDIR /app/captcha-server/node-server
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://localhost:8080/v1/healthz || exit 1
CMD ["node", "dist/main.js"]
