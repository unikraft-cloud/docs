#!/usr/bin/env node
// Puts the OpenAPI documents into dist/, then builds the Pagefind index. The
// pages exist only as server output, so the script starts the built server
// and reads each page in the sitemap.
import { spawn } from "node:child_process";
import { cp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import path from "node:path";
import { createIndex } from "pagefind";

const root = path.resolve(import.meta.dirname, "..");
const dist = path.join(root, "dist");
const copyOpenApiDocuments = async () => {
  await rm(path.join(dist, "openapi"), { recursive: true, force: true });
  await cp(path.join(root, "apis"), path.join(dist, "openapi"), { recursive: true });
};

const freePort = () =>
  new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const startServer = async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(dist, "rsc", "index.js")], {
    cwd: root,
    env: { ...process.env, PORT: String(port), PUBLIC_ORIGIN: "" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  const origin = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`The server stopped with code ${child.exitCode}.`);
    try {
      const response = await fetch(`${origin}/docs/sitemap.xml`);
      if (response.ok) return { child, origin };
    } catch {
      // The server does not accept connections yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  child.kill();
  throw new Error("The server did not start in 30 seconds.");
};

// Holocron does not mark the page content for Pagefind, so Pagefind would
// also index the navigation. This marks each content section of a page, and
// gives the API reference pages their own section filter.
const markPage = (html, pathname) => {
  const section = pathname.startsWith("/docs/api/") ? "openapi" : "markdown";
  let sections = 0;
  const marked = html.replace(/<div class="slot-main\b/g, (match) => {
    const attributes =
      sections++ === 0
        ? ` data-pagefind-body data-pagefind-filter="section:${section}" data-pagefind-meta="section:${section}"`
        : " data-pagefind-body";
    return match.replace("<div", `<div${attributes}`);
  });
  if (sections === 0) {
    throw new Error(`${pathname} has no slot-main section. Update the selector for the Holocron page markup.`);
  }
  return marked;
};

const buildSearchIndex = async (origin) => {
  const sitemap = await (await fetch(`${origin}/docs/sitemap.xml`)).text();
  const pathnames = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(
    (match) => new URL(match[1]).pathname,
  );

  // Pagefind keeps one index for each page language and searches only the
  // language of the open page. If a page loses its lang attribute, it goes to
  // a separate index, and the search no longer finds it. One forced language
  // keeps all pages in one index.
  const { index, errors } = await createIndex({ forceLanguage: "en" });
  if (!index) throw new Error(`Pagefind did not start: ${errors.join(", ")}`);

  const failures = [];
  const queue = [...pathnames];
  const worker = async () => {
    for (let pathname = queue.shift(); pathname; pathname = queue.shift()) {
      const response = await fetch(`${origin}${pathname}`);
      if (!response.ok) {
        failures.push(`${pathname} (${response.status})`);
        continue;
      }
      const html = await response.text();
      // Pagefind puts the parent of the bundle, /docs/, in front of each
      // stored URL, so the stored URL leaves out that prefix.
      const url = pathname.slice("/docs".length) || "/";
      const result = await index.addHTMLFile({ url, content: markPage(html, pathname) });
      if (result.errors.length > 0) failures.push(`${pathname} (${result.errors.join(", ")})`);
    }
  };
  // Pagefind receives the pages over a pipe to its own process. A small
  // number of workers keeps that pipe from overflow.
  await Promise.all(Array.from({ length: 8 }, worker));
  if (failures.length > 0) {
    throw new Error(`These pages are not in the search index:\n  ${failures.join("\n  ")}`);
  }

  const outputPath = path.join(dist, "pagefind");
  await rm(outputPath, { recursive: true, force: true });
  const written = await index.writeFiles({ outputPath });
  if (written.errors.length > 0) throw new Error(written.errors.join(", "));
  console.log(`Search index: ${pathnames.length} pages in ${path.relative(root, outputPath)}`);
};

await copyOpenApiDocuments();
const { child, origin } = await startServer();
try {
  await buildSearchIndex(origin);
} finally {
  child.kill();
}
