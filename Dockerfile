# GeoSiaga — image produksi
# Node 22 dibutuhkan oleh Vite 8 / rolldown / @vercel/og (>=20.19)
FROM node:22-bookworm-slim

ENV NODE_ENV=production
WORKDIR /app

# 1) Dependensi (layer cache)
COPY package.json package-lock.json ./
RUN npm ci --include=dev --no-audit --no-fund

# 2) Sumber + build frontend
COPY . .
RUN npm run build

# 3) Buang devDependencies setelah build
RUN npm prune --omit=dev

# 4) Direktori data (subscription push) — bisa dipasangi volume
RUN mkdir -p /app/data

ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.mjs"]
