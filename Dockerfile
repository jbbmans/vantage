# Base pinned by digest. Debian security updates are applied at build time, so builds on different days can differ in
# their OS packages; CI scans the result. The runtime image has no npm: operators run `node scripts/<name>.ts`.

# What Debian has published for this release. A build cache keeps a layer for as long as the lines before it stand, so
# the two layers that bring the OS packages up to date were reused long after fixes came out, and the scan failed on
# every one of them. These three files change when Debian releases a fix; the two layers read them, so they are built
# again then and only then. The files are mounted for those steps and are not in the image. (Needs BuildKit, which
# Docker has built with by default since version 23.)
FROM scratch AS debian-published
ADD https://deb.debian.org/debian/dists/bookworm/InRelease /bookworm
ADD https://deb.debian.org/debian/dists/bookworm-updates/InRelease /bookworm-updates
ADD https://deb.debian.org/debian-security/dists/bookworm-security/InRelease /bookworm-security

FROM node:22-bookworm-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee AS build
WORKDIR /app
RUN --mount=type=bind,from=debian-published,target=/run/debian-published \
  apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
# The public page's canonical address, sitemap and social card name the live site. Render passes a service's
# settings to the build as arguments; without either, the build names https://www.vantageusmc.com.
ARG VANTAGE_SITE_URL
ARG VANTAGE_PUBLIC_URL
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim@sha256:e9f565d32859f0cbfb52125eafe8be39390f24dac302dc3cdf566e8ba3ab21ee
ENV NODE_ENV=production PORT=8787 VANTAGE_DB=/data/vantage.db
WORKDIR /app
RUN --mount=type=bind,from=debian-published,target=/run/debian-published \
  apt-get update && apt-get upgrade -y --no-install-recommends && apt-get install -y --no-install-recommends ca-certificates && rm -rf /var/lib/apt/lists/* \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
  && mkdir -p /data && chown -R node:node /data /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node server ./server
COPY --chown=node:node shared ./shared
COPY --chown=node:node scripts ./scripts
COPY --chown=node:node NOTICE PROVENANCE.json ./
USER node
VOLUME ["/data"]
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/index.ts"]
