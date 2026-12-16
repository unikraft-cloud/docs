# Unikraft Cloud Documentation

This repository contains the markdown contents of the documentation site at https://unikraft.com/docs.

## Contributing to the docs

Contributions to the documentation are welcome!

### Table of contents

- [Unikraft Cloud Documentation](#unikraft-cloud-documentation)
  - [Contributing to the docs](#contributing-to-the-docs)
    - [Table of contents](#table-of-contents)
    - [Introduction](#introduction)
    - [Local development with Docker](#local-development-with-docker)
    - [Write a page](#write-a-page)
    - [Code contribution guidelines](#code-contribution-guidelines)
    - [Git commit message guidelines](#git-commit-message-guidelines)
    - [Copyright and license](#copyright-and-license)

### Introduction

The [`pages/`](./pages) directory contains all the [markdown](https://www.markdownguide.org/) files for Unikraft Cloud's documentation.
[Holocron](https://holocron.so) builds the site from these files.
The [`docs.jsonc`](./docs.jsonc) file holds the navigation, the theme, and the redirects.

The API reference under `/docs/api/*` is also a set of Holocron pages.
The page content comes from the API reference components of [Zudoku](https://zudoku.dev):

- [`scripts/build_api_reference.mjs`](./scripts/build_api_reference.mjs) reads the OpenAPI documents in `apis/`.
  It writes one page for each tag into `pages/api/`, and puts those pages into the "API" tab of `docs.jsonc`.
  Each operation gets a heading, so the sidebar lists it.
- [`src/api/ApiReference.tsx`](./src/api/ApiReference.tsx) renders the Zudoku components in these pages.
  The Holocron header, tabs and sidebar stay the same on all pages.
- Do not edit the pages in `pages/api/`.
  Git ignores them, and `pnpm run build:api` writes them again.

The other parts of the build:

- [`src/server.tsx`](./src/server.tsx) is the server.
  It sends the OpenAPI documents under `/docs/openapi/`, links them from `llms.txt`, and adds the search modal to each page.
- `pnpm run build` writes the API reference pages, then builds the site.
  Then [`scripts/assemble_dist.mjs`](./scripts/assemble_dist.mjs) copies the OpenAPI documents into `dist/` and builds the [Pagefind](https://pagefind.app) search index.
- [`patches/`](./patches) holds a patch for Holocron.
  The patch colors `ansi` code blocks, and adds the `/docs` base path to `og:url` and to a canonical link.
  It also lets `style.css` set the width of the content column.
  pnpm applies the patch when it installs the dependencies.

To maintain consistency and accuracy across all documentation pages, [vale](https://vale.sh/) lints all written prose.

### Local development with Docker

Run the commands in this section from the root of this `docs/` repository.

The checked-in [docker-compose.yaml](./docker-compose.yaml) builds the production site and does not provide hot reload.
For live editing, first bootstrap the generated CLI, API, and Kraftfile reference content from the existing Docker build:

```bash
docker build --target build -t ukc-docs-bootstrap .

cid=$(docker create ukc-docs-bootstrap)
mkdir -p apis/plugins pages/cli pages/kraftfile
docker cp "$cid":/docs/apis/platform.yaml ./apis/platform.yaml
docker cp "$cid":/docs/apis/plugins/. ./apis/plugins/
docker cp "$cid":/docs/pages/cli/unikraft ./pages/cli/unikraft
docker cp "$cid":/docs/pages/cli/unikraft.mdx ./pages/cli/unikraft.mdx
docker cp "$cid":/docs/pages/kraftfile/v0.7.md ./pages/kraftfile/v0.7.md
docker rm "$cid"
```

That bootstrap image pulls the OpenAPI specifications of the platform and of the official plugins from the [unikraft-cloud/openapi](https://github.com/unikraft-cloud/openapi) repository and materializes the API references that Holocron reads at build time.
If you only need to refresh the API references, you can fetch these files directly without rebuilding the whole bootstrap image:

```bash
mkdir -p apis/plugins
curl -fsSL \
  https://raw.githubusercontent.com/unikraft-cloud/openapi/refs/heads/prod-staging/platform.yaml \
  -o apis/platform.yaml
for plugin in sandbox novnc netshield; do
  curl -fsSL \
    "https://raw.githubusercontent.com/unikraft-cloud/openapi/refs/heads/prod-staging/plugins/$plugin.yaml" \
    -o "apis/plugins/$plugin.yaml"
done
```

Then run the docs site in a bind-mounted Node container:

```bash
docker run --rm -it \
  -p 3131:3131 \
  -e CHOKIDAR_USEPOLLING=true \
  -v "$PWD":/docs \
  -v ukc-docs-node-modules:/docs/node_modules \
  -w /docs \
  node:24-bookworm \
  sh -lc 'apt-get update >/dev/null \
    && apt-get install -y ca-certificates python3-yaml >/dev/null \
    && corepack enable >/dev/null \
    && corepack prepare pnpm@10.33.0 --activate >/dev/null \
    && pnpm install >/dev/null \
    && pnpm dev -- --host 0.0.0.0'
```

Open `http://localhost:3131/docs/introduction` in your browser.
Changes under this directory are bind-mounted into the container, and `CHOKIDAR_USEPOLLING=true` enables hot reload reliably from Docker.

`pnpm dev` writes the API reference pages from the files in `apis/` before it starts.
The search index comes from the last `pnpm run build`.

The bootstrap step is needed because this repository does not check in the generated `/apis/platform.yaml`, `/apis/plugins`, `/cli/unikraft`, and `/kraftfile/v0.7` source files that Holocron reads at build time.
The first run takes longer because Docker builds the bootstrap image, downloads the base Node image, and `pnpm` installs dependencies into the `ukc-docs-node-modules` volume.
To reset that container-only dependency cache, remove the volume:

```bash
docker volume rm ukc-docs-node-modules
```

### Write a page

Each page is an `.mdx` file in `pages/`.
The file path is the URL: `pages/platform/metros.mdx` is `https://unikraft.com/docs/platform/metros`.
A new page shows in the sidebar only after you add its slug, for example `platform/metros`, to `navigation` in `docs.jsonc`.

Start each page with front-matter:

```mdx
---
$schema: https://holocron.so/frontmatter.json
title: "Metros"
description: "One sentence of about 150 characters that says what the page covers."
icon: "lucide:earth"
prompt: |
  Document the metros of the platform from @/apis/platform.yaml.
---
```

Follow these rules:

- Link to another page with a relative path to its file, with the extension: `[metros](../platform/metros.mdx)`.
  The build fails if a link points to a page that does not exist.
- Use the built-in components for notes, tabs and steps: `<Note>`, `<Tip>`, `<Warning>`, `<Danger>`, `<Tabs>`, `<CodeGroup>` and `<Steps>`.
  See the [Holocron components](https://holocron.so/docs/components) for the full list.
- Import a custom component from `src/` with a relative path, for example `import { FlowDiagram } from "../../src/DiagramComponents";`.
- To show where a feature is available, set the `availability` key in the front-matter.
  `make generate` writes the matching availability block into the page.
- If you move or rename a page, add a redirect from the old URL to `redirects` in `docs.jsonc`.
  Holocron sends the destination as written, so start each destination with `/docs`.
- Link to the API reference with its route, for example `[instances](/api/platform/v1/instances)`.
  Zudoku makes these pages from the OpenAPI documents, so no file exists to link to.
- `make generate` adds the footer with "Edit this page" and "Last modified" to the end of each page.
  Do not edit the footer block.
- A sidebar group holds only pages.
  To put a link to another section or site in a group, add a short page with `noindex: true`, and add its route to `SIDEBAR_LINKS` in `src/server.tsx`.

### Code contribution guidelines

To make the contribution process as seamless as possible, please follow these requirements:

- Fork the project and make your changes.
- When you’re ready to create a pull request, be sure to:
  - Run `make lint` to check all documentation.
  - Squash your commits into to logical, [atomic commits](https://en.wikipedia.org/wiki/Atomic_commit) (`git rebase -i`).
    It's okay to force update your pull request with `git push -f`.
  - Follow the **Git Commit Message Guidelines** below.
- All commits must be signed off (`git commit -s`) by all authors in order to certify that the contributions are published under the [Developer Certificate of Origin (DCO)](https://wiki.linuxfoundation.org/dco).
- For consistency, you should follow these soft guidelines for writing docs (besides what `make lint` enforces):
  - All code blocks should have 2 spaces indentation for multi-line code, and the language should be specified for syntax highlighting (for example, `bash` for shell commands).
  - Give a code block that shows terminal output the `ansi` language, and keep the color escape codes of the terminal.
    [`scripts/capture_ansi.sh`](./scripts/capture_ansi.sh) records the output of a command with its colors.
  - Header titles should be concise and descriptive, starting with a capital letter on the first word only.

### Git commit message guidelines

This project follows a modified version of the [AngularJS Commit Guidelines](https://github.com/angular/angular.js/blob/master/CONTRIBUTING.md#-git-commit-guidelines).
A commit message should take the following form:

```
<type>: <subject>
<BLANK LINE>
<body>
<BLANK LINE>
<footer>
```

where `<body>` and `<footer>` containing at least the contributions DCO.
The `<type>` should be one of the following:

- `chore`: Maintenance tasks for the repository itself.
- `ci`: Changes related to GitHub actions or any other CI/CD-related operations.
- `docs`: Documentation only changes (for example, this README, or source comments).
- `feat`: A new feature.
- `fix`: A bug fix.
- `perf`: A code change that improves performance (in this case, please include relevant benchmarks).
- `refactor`: A code change that neither fixes a bug nor adds a feature.
- `style`: Changes that don't affect the meaning of the code (for example, code formatting).
- `test`: Adding new tests, missing tests, or correcting existing tests.

An example would be something like:

```text
feat(guides): Add foobar deployment example

This commit adds a new example deployment to Unikraft Cloud
which demonstrates how to use foobar.

GitHub-Fixes: #30
Signed-off-by: Bobo Monkey <monkey@unikraft.com>
```

### Copyright and license

Copyright Unikraft GmbH © 2025.
All rights reserved.
Unikraft GmbH licenses this documentation under `BSD-3-Clause`, see [`LICENSE.md`](./LICENSE.md) for more details.
