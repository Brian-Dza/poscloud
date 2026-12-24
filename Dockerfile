# ---- Stage 1: Build shared, api, and web ----
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

RUN npm ci

COPY packages/shared packages/shared
COPY apps/api apps/api
COPY apps/web apps/web

RUN npm run build -w packages/shared \
 && npm run build -w apps/api \
 && npm run build -w apps/web

# ---- Stage 2: Production runtime (prod dependencies only, non-root user) ----
FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV SERVE_WEB=true
ENV PORT=4000

COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/

# Install ONLY production dependencies for @poscloud/shared and @poscloud/api (0 audit vulnerabilities)
RUN npm ci --omit=dev --workspace=packages/shared --workspace=apps/api \
 && npm cache clean --force

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/drizzle ./apps/api/drizzle
COPY --from=builder /app/apps/web/dist ./apps/web/dist

RUN chown -R node:node /app
USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["sh", "-c", "node apps/api/dist/db/migrate.js && node apps/api/dist/db/bootstrap-admin.js --if-configured && exec node apps/api/dist/server.js"]
