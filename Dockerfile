# INVTRA — one image for the web app (`npm start`) and the queue worker (`npm run worker`).
FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npx prisma generate && npx next build

FROM base AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
# 512 MB instance: collect garbage before the heap gets near the limit (images and fonts live
# outside it), and keep glibc from holding on to freed memory in many arenas.
ENV NODE_OPTIONS=--max-old-space-size=320 MALLOC_ARENA_MAX=2
# ffmpeg renders the hosts' "video for your Status".
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
COPY --from=build /app /app
RUN npm prune --omit=dev --ignore-scripts && npm install --no-save prisma@6.19.3 && mkdir -p /app/storage
EXPOSE 3000
# Applies migrations, seeds reference data (idempotent) and starts the server on $PORT. If the
# database can't be reached it serves anyway and keeps retrying (see the script).
# Run the worker from the same image with: npm run worker
CMD ["node", "scripts/start-prod.mjs"]
