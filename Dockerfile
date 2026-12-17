FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG OA_MODULE=platform
ARG OA_VERSION
RUN node --import tsx scripts/oa-app-sdk.ts
RUN test -n "$OA_VERSION" && OA_EXPECTED_VERSION="$OA_VERSION" npm run release:core -- "$OA_MODULE"

FROM node:24-bookworm-slim AS runtime
ARG OA_MODULE=platform
ARG OA_VERSION
LABEL org.opencontainers.image.version=$OA_VERSION
ENV OA_MODULE=$OA_MODULE NODE_ENV=production HOST=0.0.0.0
WORKDIR /app
COPY --from=build /app/dist/releases/${OA_MODULE}/package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist/releases/${OA_MODULE}/ ./
USER node
CMD ["node", "--import", "tsx", "scripts/oa-start.ts"]

# This trusted controller talks to the host Docker daemon. Application containers never receive that socket.
FROM runtime AS worker
USER root
RUN apt-get update && apt-get install -y --no-install-recommends docker.io procps ca-certificates && rm -rf /var/lib/apt/lists/*

FROM node:24-bookworm-slim AS provision
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY apps/platform ./apps/platform
COPY packages ./packages
COPY shared ./shared
COPY scripts/oa-database.ts scripts/oa-provision-production.ts ./scripts/
ENV NODE_ENV=production SEED_DEMO=false MYSQL_HOST=mysql MYSQL_PORT=3306
CMD ["node", "--import", "tsx", "scripts/oa-provision-production.ts"]

# Build and pin the resulting digest as OA_APP_PREVIEW_IMAGE. No network or credentials are passed to jobs.
FROM debian:bookworm-slim AS preview
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer libreoffice-calc libreoffice-impress fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
USER 10001:10001
