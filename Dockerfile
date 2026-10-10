FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
ARG OA_MODULE=platform
RUN if [ "$OA_MODULE" = gateway ]; then npm run build; else npm run build:module -- "$OA_MODULE"; fi

FROM node:24-bookworm-slim AS runtime
ARG OA_MODULE=platform
ENV OA_MODULE=$OA_MODULE NODE_ENV=production HOST=0.0.0.0 LIBREOFFICE_BIN=/usr/bin/libreoffice
RUN apt-get update && apt-get install -y --no-install-recommends libreoffice-writer libreoffice-calc libreoffice-impress fonts-noto-cjk ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/apps/${OA_MODULE} ./apps/${OA_MODULE}
COPY --from=build /app/packages ./packages
COPY --from=build /app/shared ./shared
COPY --from=build /app/scripts/oa-start.ts /app/scripts/oa-database.ts ./scripts/
COPY --from=build /app/dist/web ./dist/web
USER node
CMD ["node", "--import", "tsx", "scripts/oa-start.ts"]

FROM node:24-bookworm-slim AS provision
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY apps ./apps
COPY packages ./packages
COPY shared ./shared
COPY scripts/oa-database.ts scripts/oa-provision-production.ts ./scripts/
ENV NODE_ENV=production SEED_DEMO=false MYSQL_HOST=mysql MYSQL_PORT=3306
CMD ["node", "--import", "tsx", "scripts/oa-provision-production.ts"]
