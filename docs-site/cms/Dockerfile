FROM node:24.22.1-bookworm-slim AS dependencies
WORKDIR /opt/app
COPY package.json package-lock.json ./
COPY patches ./patches
# Strapi peers on vulnerable Router 6; install the patched Router 7 override.
RUN npm ci --force

FROM node:24.22.1-bookworm-slim AS builder
WORKDIR /opt/app
ENV DATABASE_CLIENT=postgres \
    DATABASE_HOST=127.0.0.1 \
    DATABASE_PORT=5432 \
    DATABASE_NAME=chargepilot_docs \
    DATABASE_USERNAME=chargepilot_docs \
    DATABASE_PASSWORD=build-only-not-a-secret \
    APP_KEYS=build-one,build-two,build-three,build-four \
    ADMIN_JWT_SECRET=build-only-not-a-secret \
    API_TOKEN_SALT=build-only-not-a-secret \
    TRANSFER_TOKEN_SALT=build-only-not-a-secret \
    ENCRYPTION_KEY=build-only-not-a-secret \
    JWT_SECRET=build-only-not-a-secret
COPY --from=dependencies /opt/app/node_modules ./node_modules
COPY . .
RUN npm run build \
    && npm prune --omit=dev \
    && rm -rf node_modules/vite

FROM node:24.22.1-bookworm-slim AS runner
WORKDIR /opt/app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=1337 \
    STRAPI_TELEMETRY_DISABLED=true
RUN apt-get update \
    && DEBIAN_FRONTEND=noninteractive apt-get upgrade --yes --no-install-recommends \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 10001 strapi \
    && useradd --system --uid 10001 --gid strapi strapi \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
COPY --from=builder --chown=strapi:strapi /opt/app ./
USER 10001:10001
EXPOSE 1337
CMD ["node", "./node_modules/@strapi/strapi/bin/strapi.js", "start"]
