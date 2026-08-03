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

# At boot: apply migrations, seed the demo account (idempotent — safe on every
# restart), then start. Seeding is best-effort so a hiccup can't crash-loop the
# service. Render injects DATABASE_URL and the JWT secrets as real env vars, so
# no .env file is needed here.
CMD ["sh", "-c", "npx prisma migrate deploy --schema server/prisma/schema.prisma && (node server/prisma/seed.js || echo 'seed skipped') && node server/src/index.js"]
