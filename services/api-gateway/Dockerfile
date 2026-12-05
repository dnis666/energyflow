FROM nginx:1.30-alpine
RUN apk upgrade --no-cache
ENV FINANCIAL_UPSTREAM=financial-service:8081 \
    ENERGY_UPSTREAM=energy-trading-service:8082 \
    COMMERCIAL_UPSTREAM=commercial-service:8083 \
    INTELLIGENCE_UPSTREAM=intelligence-service:8084 \
    WEB_UPSTREAM=web:8080 \
    RESOLVE_UPSTREAM=
COPY nginx.conf /etc/nginx/templates/nginx.conf.template
COPY 05-prefer-ipv4.sh /docker-entrypoint.d/05-prefer-ipv4.sh
ENV NGINX_ENVSUBST_OUTPUT_DIR=/etc/nginx
ENV NGINX_ENVSUBST_FILTER=_UPSTREAM
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/gateway/health || exit 1
