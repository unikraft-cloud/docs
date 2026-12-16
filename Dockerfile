# syntax=docker/dockerfile:1.7

################################################################################
# Build unikraft docs
################################################################################
FROM golang:1.27 AS build-cli-docs

ARG CHANNEL=staging

WORKDIR /cli
ADD https://github.com/unikraft-cloud/cli.git#prod-${CHANNEL} /cli

RUN make docs

################################################################################
# Dependencies + build
################################################################################
FROM node:24-alpine AS build
WORKDIR /docs

ENV CI=true
ENV PNPM_HOME="/pnpm"

RUN set -xe; \
    apk --no-cache add \
        ca-certificates \
        git \
        make \
        py3-yaml \
        python3 \
        wget \
    ;

RUN set -xe; \
    corepack enable; \
    corepack prepare pnpm@10.33.0 --activate

# pnpm applies the files in patches/ during the install.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY patches ./patches

RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

COPY . .

# Grab the latest OpenAPI spec based on the desired channel.
ARG CHANNEL=staging
ADD https://raw.githubusercontent.com/unikraft-cloud/openapi/refs/heads/prod-${CHANNEL}/platform.yaml apis/platform.yaml
ADD https://raw.githubusercontent.com/unikraft-cloud/openapi/refs/heads/prod-${CHANNEL}/plugins/sandbox.yaml apis/plugins/sandbox.yaml
ADD https://raw.githubusercontent.com/unikraft-cloud/openapi/refs/heads/prod-${CHANNEL}/plugins/novnc.yaml apis/plugins/novnc.yaml
ADD https://raw.githubusercontent.com/unikraft-cloud/openapi/refs/heads/prod-${CHANNEL}/plugins/netshield.yaml apis/plugins/netshield.yaml

# Kraftfile v0.7 schema docs (from unikraft-cloud/x)
ADD https://raw.githubusercontent.com/unikraft-cloud/x/refs/heads/prod-${CHANNEL}/kraftfile/schema.md pages/kraftfile/v0.7.md

# Unikraft (new CLI) docs -> /cli/unikraft/
COPY --from=build-cli-docs /cli/dist/docs/mdx/unikraft/ /docs/pages/cli/unikraft/
COPY --from=build-cli-docs /cli/dist/docs/mdx/unikraft.mdx /docs/pages/cli/unikraft.mdx

RUN python3 scripts/update_cli_nav.py pages/cli/unikraft docs.jsonc

RUN pnpm run build

################################################################################
# Production filesystem
################################################################################
FROM node:24-alpine AS prod

# The build bundles every runtime dependency into dist/, so the image needs
# no node_modules.
COPY --from=build /docs/dist /docs/dist

ENV NODE_ENV=production
ENV PORT=2015
EXPOSE 2015

CMD ["node", "/docs/dist/rsc/index.js"]
