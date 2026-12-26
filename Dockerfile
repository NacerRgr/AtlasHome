FROM node:24-alpine AS backend
WORKDIR /app
COPY apps/webhook/package.json apps/webhook/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM backend AS webhook
COPY apps/webhook/controllers/ ./controllers/
COPY apps/webhook/server.mjs apps/webhook/retry.mjs ./
USER node
CMD ["node", "server.mjs"]

FROM backend AS responder
COPY apps/webhook/routes/ ./routes/
COPY apps/webhook/auto.mjs apps/webhook/ai-safety.mjs apps/webhook/catalog.mjs apps/webhook/embeddings.mjs ./
COPY apps/webhook/orders.mjs apps/webhook/policies.mjs apps/webhook/reply.mjs apps/webhook/retry.mjs ./
USER node
CMD ["node", "auto.mjs"]

FROM node:24-alpine AS build
WORKDIR /project/apps/dashboard
ENV NEXT_TELEMETRY_DISABLED=1 DASHBOARD_STANDALONE=1
COPY apps/dashboard/package*.json ./
RUN npm ci --no-audit --no-fund
COPY apps/dashboard/tsconfig.json apps/dashboard/next.config.ts apps/dashboard/postcss.config.mjs ./
COPY apps/dashboard/app/ ./app/
COPY apps/dashboard/public/ ./public/
COPY apps/webhook/reply.mjs apps/webhook/dashboard-reply.mjs apps/webhook/embeddings.mjs apps/webhook/retry.mjs ../webhook/
# Only the public browser configuration is needed to compile Next.js.
ARG SUPABASE_URL
ARG SUPABASE_PUBLISHABLE_KEY
RUN npm run build

FROM node:24-alpine AS dashboard
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
COPY --from=build --chown=node:node /project/apps/dashboard/.next/standalone/ ./
WORKDIR /app/dashboard
COPY --from=build --chown=node:node /project/apps/dashboard/.next/static/ ./.next/static/
COPY --from=build --chown=node:node /project/apps/dashboard/public/ ./public/
USER node
CMD ["node", "server.js"]
