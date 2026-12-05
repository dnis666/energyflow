FROM node:24.23.0-alpine AS build
WORKDIR /src
COPY packages/design-tokens packages/design-tokens
COPY apps/web/package.json apps/web/package-lock.json apps/web/
RUN cd apps/web && npm ci --no-audit --no-fund
COPY apps/web apps/web
RUN cd apps/web && npx ng build

FROM nginx:1.30-alpine
RUN apk upgrade --no-cache
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /src/apps/web/dist/web/browser /usr/share/nginx/html
EXPOSE 8080
