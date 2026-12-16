# One image for the API (which also serves the web app) and the worker (ADR-0009): the API runs by
# default; the worker is `node apps/worker/src/main.ts` in the same image.
# Built in CI only; the dev PC does not need Docker. Node runs the TypeScript sources directly
# (type stripping), so workspace packages stay as source and nothing is bundled.
# Google's copy of Docker Hub, pinned by digest (the same bytes as Docker Hub's, amd64 and arm64):
# Docker Hub refused GitHub's runners on 17 Dec 2026 and blocked every build (Kishan approved).
FROM mirror.gcr.io/library/node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9 AS base
# Node 26 ships without corepack; pnpm comes from npm, pinned.
RUN npm install --global pnpm@12.23.0 && npm cache clean --force
WORKDIR /app

# Everything, to build the web app.
FROM base AS build
COPY . .
# Install scripts are off: the only one sets up git hooks, and there is no .git here.
RUN pnpm install --frozen-lockfile --ignore-scripts && pnpm build \
  && find apps/web/dist -name '*.map' -delete

# Typst for the worker's PDF journal (ADR-0006), checked against the digest GitHub publishes.
FROM base AS typst
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl xz-utils \
  && rm -rf /var/lib/apt/lists/* \
  && case "$TARGETARCH" in \
    arm64) asset=typst-aarch64-unknown-linux-musl; sum=5aa8d74a3d906e60ea12a66ac2f37f8eef1b14cbad7182a745e393a10c23dcee ;; \
    amd64) asset=typst-x86_64-unknown-linux-musl; sum=a6d077d0a95eed5a2eba715b2dae06be954f624ccbf85758a03f389ded33118c ;; \
    *) echo "No Typst build for $TARGETARCH" && exit 1 ;; \
  esac \
  && curl -fsSL -o /tmp/typst.tar.xz "https://github.com/typst/typst/releases/download/v0.15.1/$asset.tar.xz" \
  && echo "$sum  /tmp/typst.tar.xz" | sha256sum -c - \
  && tar -xf /tmp/typst.tar.xz -C /usr/local/bin --strip-components=1 "$asset/typst" \
  && /usr/local/bin/typst --version

# Production dependencies of the API, the worker and the workspace packages they use, nothing else.
FROM base AS deps
COPY . .
RUN pnpm install --frozen-lockfile --ignore-scripts --prod --filter "@praxis/api..." --filter "@praxis/worker..." \
  && rm -rf apps/web e2e docs scripts .github

FROM mirror.gcr.io/library/node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9
# Security updates for the base system. npm and corepack are not needed to run the app, and npm
# brings its own vulnerable packages, so they go.
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack
ENV NODE_ENV=production WEB_DIST=/app/web PORT=3000
WORKDIR /app
COPY --from=deps --chown=node:node /app /app
COPY --from=build --chown=node:node /app/apps/web/dist /app/web
COPY --from=typst /usr/local/bin/typst /usr/local/bin/typst
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=10s CMD ["node", "-e", "fetch('http://127.0.0.1:3000/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["node", "apps/api/src/server.ts"]
