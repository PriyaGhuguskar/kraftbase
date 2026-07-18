# Single image: builds the SPA, then serves it from the API process.
FROM node:22-alpine AS build

WORKDIR /app

# Copy manifests first so the dependency layer caches across source changes.
COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci

COPY server/prisma ./server/prisma
COPY server/prisma.config.js ./server/
RUN npx prisma generate --schema server/prisma/schema.prisma

COPY . .
RUN npm run build -w web


FROM node:22-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY server/package.json ./server/
COPY web/package.json ./web/
RUN npm ci --omit=dev && npm cache clean --force

COPY server/prisma ./server/prisma
COPY server/prisma.config.js ./server/
RUN npx prisma generate --schema server/prisma/schema.prisma

COPY server/src ./server/src
COPY --from=build /app/web/dist ./web/dist

# Don't run as root.
USER node

EXPOSE 4000

# Migrations run at boot so a fresh database is usable without a manual step.
CMD ["sh", "-c", "npx prisma migrate deploy --schema server/prisma/schema.prisma && node server/src/index.js"]
