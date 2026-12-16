#!/usr/bin/env node
// Prepares the API reference from the OpenAPI documents in apis/:
//
// 1. Zudoku processes each document into a JavaScript module in
//    src/generated/openapi/. The API reference component loads these modules.
// 2. The script writes src/generated/openapi/apis.json with the tags and the
//    operations of each document.
// 3. The script writes the MDX pages into pages/api/: an overview, one page
//    for each tag, and the schemas. It puts those pages into the API tab of
//    docs.jsonc.
//
// Zudoku publishes TypeScript source, so the script loads it through a Vite
// module runner.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runnerImport } from "vite";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, "src", "generated", "openapi");
const pagesDir = path.join(root, "pages", "api");
const zudokuDir = path.dirname(fileURLToPath(import.meta.resolve("zudoku/package.json")));

// The order of this list is the order in the sidebar.
const APIS = [
  {
    id: "platform",
    label: "Platform API",
    icon: "lucide:unplug",
    input: "apis/platform.yaml",
    path: "/api/platform/v1",
    download: "/docs/openapi/platform.yaml",
  },
  ...[
    ["sandbox", "Sandbox plugin API", "lucide:square-terminal"],
    ["novnc", "noVNC plugin API", "lucide:screen-share"],
    ["netshield", "Network shield plugin API", "lucide:shield"],
  ].map(([id, label, icon]) => ({
    id,
    label,
    icon,
    input: `apis/plugins/${id}.yaml`,
    path: `/api/plugins/${id}`,
    download: `/docs/openapi/plugins/${id}.yaml`,
  })),
];

const NAVIGATION_QUERY = `
  query Navigation($input: JSON!) {
    schema(input: $input, type: file) {
      title
      description
      tags {
        slug
        name
        description
        extensions
        operations { slug summary method path }
      }
      components { schemas { name } }
    }
  }
`;

const load = async (file) => (await runnerImport(path.join(zudokuDir, file))).module;

const { slugify } = await load("src/lib/util/slugify.ts");

const processSchemas = async () => {
  const [{ SchemaManager }, { removeInternal }] = await Promise.all([
    load("src/vite/api/SchemaManager.ts"),
    load("src/lib/plugins/openapi/processors/removeInternal.ts"),
  ]);
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  const manager = new SchemaManager({
    storeDir: outDir,
    config: {
      __meta: { rootDir: root },
      basePath: "/docs",
      apis: APIS.map(({ input, path: apiPath }) => ({ type: "file", input, path: apiPath })),
    },
    processors: [removeInternal()],
  });
  await manager.processAllSchemas();
  return APIS.map((api) => {
    const [processed] = manager.getSchemasForPath(api.path);
    return { api, processed };
  });
};

const readNavigation = async (schemas) => {
  const { createGraphQLServer } = await load("src/lib/oas/graphql/index.ts");
  const schemaImports = Object.fromEntries(
    schemas.map(({ processed }) => [processed.importKey, () => import(processed.importKey)]),
  );
  const server = createGraphQLServer({ context: { schemaImports } });
  return Promise.all(
    schemas.map(async ({ processed }) => {
      const response = await server.fetch("http://localhost/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: NAVIGATION_QUERY, variables: { input: processed.importKey } }),
      });
      const { data, errors } = await response.json();
      if (errors?.length) throw new Error(errors.map((error) => error.message).join("\n"));
      return data.schema;
    }),
  );
};

const yamlString = (value) => JSON.stringify(value);

// The first sentence of a tag description gives the page description.
const firstSentence = (text) =>
  (text ?? "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_]/g, "")
    .split(/(?<=\.)\s/)[0]
    .replace(/\s+/g, " ")
    .trim();

// Holocron reads MDX, so the text of a heading must not open a JSX tag or
// an expression.
const mdxText = (text) =>
  text.replace(/[&<>{}]/g, (char) => `&#${char.charCodeAt(0)};`);

const reference = (props) =>
  `<ApiReference ${Object.entries(props)
    .map(([name, value]) => `${name}="${value}"`)
    .join(" ")} />`;

// A full-width block also covers the right column, which the request panels
// of an operation need.
const fullWidth = (block) => ["<FullWidth>", block, "</FullWidth>"].join("\n");

const page = ({ dir, title, sidebarTitle, description, prompt, blocks }) => {
  const importPath = path.relative(dir, path.join(root, "src", "api", "ApiReference.tsx"));
  return [
    "---",
    "# scripts/build_api_reference.mjs writes this page. Do not edit it.",
    "$schema: https://holocron.so/frontmatter.json",
    `title: ${yamlString(title)}`,
    ...(sidebarTitle ? [`sidebarTitle: ${yamlString(sidebarTitle)}`] : []),
    `description: ${yamlString(description)}`,
    "hideTitle: true",
    "prompt: |",
    `  ${prompt}`,
    "---",
    "",
    `import { ApiReference } from "${importPath}";`,
    "",
    ...blocks.flatMap((block) => [block, ""]),
  ].join("\n");
};

// Each operation gets a Holocron heading, so the sidebar and the anchor links
// of the site list it. The heading keeps the Zudoku slug of the operation, so
// links to the old operation anchors still work.
//
// Holocron puts the page actions into a right column that runs down the page
// when no section after the first one has an aside. Holocron then drops each
// full-width block in that range. The empty aside under the first heading
// keeps the page actions in the first section.
const tagBlocks = (api, tag) => [
  reference({ api: api.path, path: `${api.path}/${tag.slug}`, view: "tag", tag: tag.slug }),
  ...tag.operations.flatMap((operation, index) => [
    `<Heading level={2} id="${operation.slug}">${mdxText(operation.summary ?? `${operation.method.toUpperCase()} ${operation.path}`)}</Heading>`,
    ...(index === 0 ? ["<Aside />"] : []),
    fullWidth(
      reference({
        api: api.path,
        path: `${api.path}/${tag.slug}`,
        view: "operation",
        tag: tag.slug,
        operation: operation.slug,
      }),
    ),
  ]),
];

// Each schema gets a Holocron heading with the Zudoku slug, as an operation
// does. A schema fits the normal column, so it needs no full-width block.
const schemaBlocks = (api, schemas) => {
  const path = `${api.path}/~schemas`;
  return [
    reference({ api: api.path, path, view: "schemas" }),
    ...schemas.flatMap(({ name }) => [
      `<Heading level={2} id="${slugify(name)}">${mdxText(name)}</Heading>`,
      reference({ api: api.path, path, view: "schema", schema: name }),
    ]),
  ];
};

const writePages = async (entries) => {
  await rm(pagesDir, { recursive: true, force: true });
  const groups = [];
  for (const { api, processed, navigation } of entries) {
    const dir = path.join(root, "pages", api.path.slice(1));
    await mkdir(dir, { recursive: true });
    const slug = (name) => `${api.path.slice(1)}/${name}`;
    const relative = processed.inputPath.slice(root.length + 1);

    await writeFile(
      path.join(dir, "index.mdx"),
      page({
        dir,
        title: navigation.title,
        sidebarTitle: "Overview",
        description: firstSentence(navigation.description) || `The ${api.label} reference.`,
        prompt: `Render the overview of @/${relative} with the Zudoku API reference component.`,
        blocks: [fullWidth(reference({ api: api.path, path: api.path, view: "info" }))],
      }),
    );
    const pages = [slug("index")];

    for (const tag of navigation.tags) {
      if (!tag.name || tag.operations.length === 0) continue;
      const label = tag.extensions?.["x-displayName"] ?? tag.name;
      await writeFile(
        path.join(dir, `${tag.slug}.mdx`),
        page({
          dir,
          title: `${label} - ${navigation.title}`,
          sidebarTitle: label,
          description: firstSentence(tag.description) || `The ${label} requests of the ${api.label}.`,
          prompt: `Render the ${tag.name} tag of @/${relative} with the Zudoku API reference component.`,
          blocks: tagBlocks(api, tag),
        }),
      );
      pages.push(slug(tag.slug));
    }

    if (navigation.components?.schemas?.length) {
      await writeFile(
        path.join(dir, "~schemas.mdx"),
        page({
          dir,
          title: `Schemas - ${navigation.title}`,
          sidebarTitle: "Schemas",
          description: `The data types that the requests and the responses of the ${api.label} use.`,
          prompt: `Render the schemas of @/${relative} with the Zudoku API reference component.`,
          blocks: schemaBlocks(api, navigation.components.schemas),
        }),
      );
      pages.push(slug("~schemas"));
    }
    groups.push({ group: api.label, icon: api.icon, pages });
  }
  return groups;
};

const writeNavigation = async (groups) => {
  const file = path.join(root, "docs.jsonc");
  const text = await readFile(file, "utf8");
  const start = text.indexOf('"tab": "API"');
  if (start === -1) throw new Error('docs.jsonc has no "API" tab.');
  const open = text.lastIndexOf("{", start);
  let depth = 0;
  let end = open;
  for (; end < text.length; end++) {
    if (text[end] === "{") depth++;
    if (text[end] === "}" && --depth === 0) break;
  }
  const indent = text.slice(text.lastIndexOf("\n", open) + 1, open);
  const tab = JSON.stringify({ tab: "API", icon: "lucide:unplug", groups }, null, 2)
    .split("\n")
    .map((line, index) => (index === 0 ? line : `${indent}${line}`))
    .join("\n");
  await writeFile(file, `${text.slice(0, open)}${tab}${text.slice(end + 1)}`);
};

const schemas = await processSchemas();
const navigation = await readNavigation(schemas);
const entries = schemas.map((entry, index) => ({ ...entry, navigation: navigation[index] }));

await writeFile(
  path.join(outDir, "apis.json"),
  `${JSON.stringify(
    entries.map(({ api, processed, navigation }) => ({
      path: api.path,
      label: api.label,
      title: navigation.title,
      module: path.basename(processed.importKey),
      version: processed.path,
      downloadUrl: api.download,
      tagPages: navigation.tags.flatMap((tag) => tag.slug ?? []),
      hasUntaggedOperations: navigation.tags.some((tag) => !tag.name),
    })),
    null,
    2,
  )}\n`,
);
await writeNavigation(await writePages(entries));
console.log(`Wrote the API reference for ${entries.length} OpenAPI documents.`);
