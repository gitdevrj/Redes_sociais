# Imagem única do monorepo Node, com dois alvos: `web` e `worker`.
#   docker build --target web -t social-hub-web .
#   docker build --target worker -t social-hub-worker .
FROM node:22-slim AS deps
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile

FROM deps AS build
RUN pnpm --filter @hub/web build

FROM node:22-slim AS web
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
WORKDIR /app
RUN useradd --system --uid 1001 hub
COPY --from=build --chown=hub /repo/apps/web/.next/standalone ./
COPY --from=build --chown=hub /repo/apps/web/.next/static ./apps/web/.next/static
USER hub
EXPOSE 3000
CMD ["node", "apps/web/server.js"]

# O worker roda TypeScript direto com tsx (sem etapa de build) e também aplica migrations.
FROM deps AS worker
ENV NODE_ENV=production
RUN useradd --system --uid 1001 hub && chown -R hub /repo/apps/worker
USER hub
WORKDIR /repo/apps/worker
CMD ["node", "--import", "tsx", "src/main.ts"]
