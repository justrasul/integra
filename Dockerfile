# syntax=docker/dockerfile:1
# Images are pinned by digest (looked up in the registries on 2026-12-12; see docs/DEPENDENCIES.md).
#   build:   node:26.15.0-trixie-slim
#   runtime: gcr.io/distroless/nodejs26-debian13:nonroot (no shell, non-root; ADR 0001)
ARG BUILD_IMAGE=node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9

FROM ${BUILD_IMAGE} AS deps
WORKDIR /app
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
# pnpm is checked against a pinned SHA-512 (the lockfile's integrity for pnpm@12.29.0, in hex; the same
# value as PNPM_SHA512 in .github/workflows/ci.yml) before it is installed.
ARG PNPM_VERSION=12.29.0
ARG PNPM_SHA512=deae9ae2928a517c74b622f46829a861265c024d8a26f0900d551a894f026951b8c3a8bfa09cccda152d354adae29fdea33667f67ad6b19c079450a5239a2871
RUN cd /tmp \
 && npm pack --silent "pnpm@${PNPM_VERSION}" \
 && echo "${PNPM_SHA512}  pnpm-${PNPM_VERSION}.tgz" | sha512sum -c - \
 && npm install -g --ignore-scripts "/tmp/pnpm-${PNPM_VERSION}.tgz" \
 && rm "/tmp/pnpm-${PNPM_VERSION}.tgz"
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
RUN pnpm build

# Migrations, seed, audit verifier and the background worker. Has a shell and the full dependency
# tree; used for one-off jobs and the worker. Never exposed to the network.
FROM deps AS tools
COPY . .
# The witness directory belongs to the unprivileged user: a fresh named volume mounted here copies
# this ownership, so the worker (USER node) can write checkpoint files.
RUN mkdir -p /witness && chown node:node /witness
USER node
CMD ["pnpm", "worker"]

# The web application: standalone Next.js output only.
FROM ${RUNTIME_IMAGE} AS app
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=nonroot:nonroot /app/.next/standalone ./
COPY --from=build --chown=nonroot:nonroot /app/.next/static ./.next/static
COPY --from=build --chown=nonroot:nonroot /app/public ./public
EXPOSE 3000
CMD ["server.js"]
