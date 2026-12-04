# One image for the API (which also serves the web app) and, later, the worker (ADR-0009).
# Built in CI only; the dev PC does not need Docker. Node runs the TypeScript sources directly
# (type stripping), so workspace packages stay as source and nothing is bundled.
FROM node:26.13.1-bookworm-slim AS base
# Node 26 ships without corepack; pnpm comes from npm, pinned.
RUN npm install --global pnpm@12.23.0 && npm cache clean --force
WORKDIR /app

# Everything, to build the web app.
FROM base AS build
COPY . .
# Install scripts are off: the only one sets up git hooks, and there is no .git here.
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm build \
  && find apps/web/dist -name '*.map' -delete

# Production dependencies of the API and the workspace packages it uses, nothing else.
FROM base AS deps
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter "@praxis/api..." \
  && rm -rf apps/web e2e docs scripts .github

FROM node:26.13.1-bookworm-slim
# Security updates for the base system. npm and corepack are not needed to run the app, and npm
# brings its own vulnerable packages, so they go.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \n  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \n    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production WEB_DIST=/app/web PORT=3000
WORKDIR /app
COPY --from=deps --chown=node:node /app /app
COPY --from=build --chown=node:node /app/apps/web/dist /app/web
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/api/src/server.ts"]
