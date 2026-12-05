# syntax=docker/dockerfile:1.7
# Build context: services/intelligence-service (knowledge/ is bundled; run `npm run kb:sync` before building)
FROM node:24.23.0-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM deps AS build
COPY . .
RUN npx prisma generate && npx nest build && npm prune --omit=dev --ignore-scripts

FROM deps AS migrate
COPY prisma ./prisma
COPY prisma.config.ts ./
CMD ["npx", "prisma", "migrate", "deploy"]

FROM node:24.23.0-alpine AS runtime
ENV NODE_ENV=production PORT=8084
WORKDIR /app
RUN apk upgrade --no-cache && apk add --no-cache wget \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/knowledge ./knowledge
COPY --from=build --chown=node:node /app/eval ./eval
USER node
EXPOSE 8084
HEALTHCHECK --interval=15s --timeout=3s --start-period=20s --retries=5 CMD wget -qO- http://127.0.0.1:8084/health/ready || exit 1
STOPSIGNAL SIGTERM
CMD ["node", "--import", "./dist/tracing.js", "dist/main.js"]
