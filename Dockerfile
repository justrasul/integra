# Images are pinned by digest (looked up in the registries on 2026-12-12; see docs/DEPENDENCIES.md).
# No `# syntax=` line: the file needs nothing beyond the built-in frontend, and a frontend image named by
# a floating tag would run unpinned inside every build (security check SC-F02).
#   build:   node:26.15.0-trixie-slim
#   runtime: gcr.io/distroless/nodejs26-debian13:nonroot (no shell, non-root; ADR 0001)
ARG BUILD_IMAGE=node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818
ARG RUNTIME_IMAGE=gcr.io/distroless/nodejs26-debian13:nonroot@sha256:98f3e55809fbef854a14bbcfc7a83e70906ff818643b60ff1c997a1c9ff49ac9

FROM ${BUILD_IMAGE} AS deps
WORKDIR /app
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
# pnpm comes from two tarballs, each checked against a pinned SHA-512 before anything is installed: the
# pnpm package (the lockfile's integrity for pnpm@12.29.0, in hex; the same value as PNPM_SHA512 in
# .github/workflows/ci.yml) and the native binary that actually runs every command, @pnpm/exe.linux-<arch>
# (the lockfile's integrity for it, in hex; security check SC-F01). npm installs exactly these two,
# offline and without lifecycle scripts. pnpm's own install.js, inside the pinned tarball, then puts the
# verified binary in place of the placeholder bin: the placeholder is a shebang-less shell script, which a
# direct exec such as `docker compose exec worker pnpm …` refuses with "exec format error".
ARG TARGETARCH
ARG PNPM_VERSION=12.29.0
ARG PNPM_SHA512=deae9ae2928a517c74b622f46829a861265c024d8a26f0900d551a894f026951b8c3a8bfa09cccda152d354adae29fdea33667f67ad6b19c079450a5239a2871
ARG PNPM_EXE_LINUX_X64_SHA512=983aee2829ac194aa37dd3e7f14b84f1ffc0cb33a73388ce39c57e6e23255304d9d899e6649db3d099f46acccdc5a322051ee7a7ca8abd4abe869fb31d86d341
ARG PNPM_EXE_LINUX_ARM64_SHA512=b5e8e75edc23c064c8fef990539a17e62c642f4116b4b8741dd8b6a3e50b68c371307317e2762657a597388e1bb58c47a42d5bcf7bf1f57855978bab0e0e48de
RUN set -eu \
 && case "${TARGETARCH:-amd64}" in \
      amd64) exe=linux-x64; exe_sha512="${PNPM_EXE_LINUX_X64_SHA512}" ;; \
      arm64) exe=linux-arm64; exe_sha512="${PNPM_EXE_LINUX_ARM64_SHA512}" ;; \
      *) echo "no pinned pnpm binary for ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
 && cd /tmp \
 && npm pack --silent "pnpm@${PNPM_VERSION}" "@pnpm/exe.${exe}@${PNPM_VERSION}" \
 && printf '%s  %s\n' "${PNPM_SHA512}" "pnpm-${PNPM_VERSION}.tgz" "${exe_sha512}" "pnpm-exe.${exe}-${PNPM_VERSION}.tgz" | sha512sum -c - \
 && npm install -g --ignore-scripts --offline "/tmp/pnpm-${PNPM_VERSION}.tgz" "/tmp/pnpm-exe.${exe}-${PNPM_VERSION}.tgz" \
 && (cd "$(npm root -g)/pnpm" && node install.js) \
 && rm "/tmp/pnpm-${PNPM_VERSION}.tgz" "/tmp/pnpm-exe.${exe}-${PNPM_VERSION}.tgz" \
 && pnpm --version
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
