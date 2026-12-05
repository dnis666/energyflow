# syntax=docker/dockerfile:1.7
# Build context: services/commercial-service
FROM node:24.23.0-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts

FROM deps AS build
COPY . .
RUN npx prisma generate && npx nest build && npm prune --omit=dev --ignore-scripts

# One-shot job: apply migrations and (optionally) load a seed profile.
#   docker build --target migrate -t energyflow/commercial-migrate .
#   docker run --rm -e DATABASE_URL=... -v $PWD/../../data/seed:/seed -e SEED_DIR=/seed/full energyflow/commercial-migrate
FROM deps AS migrate
COPY prisma ./prisma
COPY prisma.config.ts ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/src/generated ./src/generated
CMD ["sh", "-c", "npx prisma migrate deploy && if [ -n \"$SEED_DIR\" ]; then node dist/seed/run-seed.js --dir=$SEED_DIR; fi"]

FROM node:24.23.0-alpine AS runtime
ENV NODE_ENV=production PORT=8083
WORKDIR /app
RUN apk upgrade --no-cache && apk add --no-cache wget \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 8083
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=5 CMD wget -qO- http://127.0.0.1:8083/health/ready || exit 1
STOPSIGNAL SIGTERM
CMD ["node", "--import", "./dist/tracing.js", "dist/main.js"]
