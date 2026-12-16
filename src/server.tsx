import { createReadStream, statSync } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { constants as zlib, createGzip } from "node:zlib";
import { app as holocronApp } from "@holocron.so/vite/app";
import { distDir, Spiceflow } from "spiceflow";
// Holocron also imports style.css, but with a custom entry the production
// build drops that import, and the site fonts and colors do not load.
import "../style.css";

const BASE = "/docs";

// In `vite dev`, distDir is the project root, and the search index comes from
// the last `pnpm build`.
const searchDir = resolve(distDir, import.meta.hot ? "dist/pagefind" : "pagefind");

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".yaml": "application/yaml; charset=utf-8",
};

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

// Returns undefined for a path that leaves the root, such as /docs/../etc.
const fileIn = (root: string, relativePath: string) => {
  const path = normalize(join(root, relativePath));
  return path.startsWith(root) ? path : undefined;
};

const sendFile = (path: string, request: Request) => {
  const headers = new Headers({
    "content-type": MIME_TYPES[extname(path)] ?? "application/octet-stream",
    "content-length": String(statSync(path).size),
    "cache-control": "public, max-age=0, must-revalidate",
  });
  if (request.method === "HEAD") return new Response(null, { headers });
  const body = Readable.toWeb(createReadStream(path)) as ReadableStream;
  return new Response(body, { headers });
};

// The Holocron client loads a page that it links to as an RSC payload. A
// response that is not a payload makes the client load the page in full.
const isRscRequest = (url: URL) =>
  url.searchParams.has("__rsc") || url.pathname.endsWith(".rsc");

const loadInFull = () =>
  new Response("Load this page in full.", {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });

// A Holocron sidebar group holds only pages, so a sidebar entry for content
// in another section or on another site is a stub page. A Holocron redirect
// with the same path never runs, because the page route wins, so this server
// sends the redirect before Holocron sees the request.
const SIDEBAR_LINKS: Record<string, string> = {
  [`${BASE}/plugins/sdk`]: `${BASE}/sdks/plugin`,
  [`${BASE}/integrations/docker`]: `${BASE}/tutorials/docker-to-ukc`,
  [`${BASE}/kraftfile/v0.6`]: "https://unikraft.org/docs/cli/reference/kraftfile/v0.6",
  [`${BASE}/kraftfile/v0.5`]: "https://unikraft.org/docs/cli/reference/kraftfile/v0.5",
};

const serveFrom = (root: string, request: Request, url: URL, prefix: string) => {
  const path = fileIn(root, decodeURIComponent(url.pathname).slice(prefix.length));
  if (!path || !isFile(path)) return undefined;
  return sendFile(path, request);
};

// Holocron lists the API reference pages in llms.txt. This addition links the
// OpenAPI documents that the pages come from.
const OPENAPI_DOCUMENTS = [
  ["Platform API", "platform.yaml"],
  ["Sandbox plugin API", "plugins/sandbox.yaml"],
  ["noVNC plugin API", "plugins/novnc.yaml"],
  ["Network shield plugin API", "plugins/netshield.yaml"],
];

const addOpenApiDocuments = async (origin: string, response: Response) => {
  const body = [
    (await response.text()).trimEnd(),
    "",
    "## OpenAPI documents",
    "",
    ...OPENAPI_DOCUMENTS.map(
      ([label, file]) => `- [${label}](${origin}${BASE}/openapi/${file})`,
    ),
    "",
  ].join("\n");
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  headers.delete("content-encoding");
  return new Response(body, { status: response.status, headers });
};

// Holocron has a title filter in the sidebar, but no full-text search. These
// tags load the Pagefind modal on each page.
const SEARCH_TAGS = new TextEncoder().encode(
  [
    `<link rel="stylesheet" href="${BASE}/pagefind/pagefind-component-ui.css">`,
    `<script type="module" src="${BASE}/pagefind/pagefind-component-ui.js"></script>`,
    `<script type="module" src="${BASE}/site-search.js"></script>`,
  ].join(""),
);
const HEAD_END = new TextEncoder().encode("</head>");

const indexOfBytes = (haystack: Uint8Array, needle: Uint8Array) => {
  outer: for (let i = 0; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
};

// The search for </head> runs on bytes, because a chunk boundary can split a
// multibyte character, and a text decoder would then change the bytes.
const addSearchTags = (response: Response) => {
  if (!response.body) return response;
  let pending = new Uint8Array(0);
  let added = false;
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        if (added) {
          controller.enqueue(chunk);
          return;
        }
        const joined = new Uint8Array(pending.length + chunk.length);
        joined.set(pending);
        joined.set(chunk, pending.length);
        const index = indexOfBytes(joined, HEAD_END);
        if (index === -1) {
          pending = joined;
          return;
        }
        controller.enqueue(joined.subarray(0, index));
        controller.enqueue(SEARCH_TAGS);
        controller.enqueue(joined.subarray(index));
        pending = new Uint8Array(0);
        added = true;
      },
      flush(controller) {
        if (pending.length > 0) controller.enqueue(pending);
      },
    }),
  );
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
};

export const app = new Spiceflow()
  .use(async ({ request }, next) => {
    const url = new URL(request.url);
    const { pathname } = url;

    const sidebarLink = SIDEBAR_LINKS[pathname.replace(/\/+$/, "")];
    if (sidebarLink) {
      // The client then loads the stub URL in full and gets the redirect.
      if (isRscRequest(url)) return loadInFull();
      return Response.redirect(new URL(sidebarLink, url), 302);
    }
    if (pathname.startsWith(`${BASE}/pagefind/`)) {
      return (
        serveFrom(searchDir, request, url, `${BASE}/pagefind/`) ??
        new Response("Not Found", { status: 404 })
      );
    }
    if (pathname.startsWith(`${BASE}/openapi/`)) {
      return (
        serveFrom(resolve(distDir, import.meta.hot ? "apis" : "openapi"), request, url, `${BASE}/openapi/`) ??
        new Response("Not Found", { status: 404 })
      );
    }
    const response = await next();
    if (response?.ok && pathname === `${BASE}/llms.txt`) {
      return addOpenApiDocuments(url.origin, response);
    }
    if (response?.headers.get("content-type")?.startsWith("text/html")) {
      return addSearchTags(response);
    }
    return response;
  })
  .use(holocronApp);

// Node builds the request URL from the Host header and always uses http.
// Behind the TLS proxy that gives Holocron the wrong origin for the sitemap,
// llms.txt, and og:url. PUBLIC_ORIGIN, or the X-Forwarded headers of the
// proxy, give the origin that readers see.
const requestOrigin = (req: IncomingMessage) => {
  if (process.env.PUBLIC_ORIGIN) return process.env.PUBLIC_ORIGIN;
  const header = (name: string) =>
    [req.headers[name]].flat()[0]?.split(",")[0]?.trim();
  const proto = header("x-forwarded-proto") ?? "http";
  const host = header("x-forwarded-host") ?? header("host") ?? "localhost";
  return `${proto}://${host}`;
};

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|yaml|x-component))|\+xml/;

const handleNode = async (req: IncomingMessage, res: ServerResponse) => {
  if (req.url === "/" || req.url === "") {
    res.writeHead(302, { location: BASE, server: "UnikraftCloud" }).end();
    return;
  }

  const abort = new AbortController();
  res.once("close", () => {
    if (!res.writableFinished) abort.abort();
  });
  const headers = new Headers();
  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i]!;
    if (!name.startsWith(":")) headers.append(name, req.rawHeaders[i + 1]!);
  }
  const hasBody = req.method !== "GET" && req.method !== "HEAD";
  const request = new Request(new URL(req.url ?? "/", requestOrigin(req)), {
    method: req.method,
    headers,
    body: hasBody ? (Readable.toWeb(req) as ReadableStream) : null,
    signal: abort.signal,
    // @ts-expect-error Node needs duplex for a streamed request body.
    duplex: hasBody ? "half" : undefined,
  });

  const response = await app.handle(request);

  res.statusCode = response.status;
  response.headers.forEach((value, name) => {
    if (name !== "set-cookie") res.setHeader(name, value);
  });
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) res.setHeader("set-cookie", cookies);
  res.setHeader("server", "UnikraftCloud");

  if (!response.body || req.method === "HEAD") {
    res.end();
    return;
  }
  const body = Readable.fromWeb(response.body as import("node:stream/web").ReadableStream);
  const gzip =
    /\bgzip\b/.test(req.headers["accept-encoding"] ?? "") &&
    !response.headers.has("content-encoding") &&
    COMPRESSIBLE.test(response.headers.get("content-type") ?? "");
  if (!gzip) {
    await pipeline(body, res);
    return;
  }
  res.removeHeader("content-length");
  res.setHeader("content-encoding", "gzip");
  res.setHeader("vary", "accept-encoding");
  // A sync flush sends each streamed chunk at once, so the page still renders
  // while the server streams it.
  await pipeline(body, createGzip({ flush: zlib.Z_SYNC_FLUSH }), res);
};

// Vite serves the app in dev, and the prerender step of the build imports
// this module without a server.
const prerender = Reflect.get(globalThis, "__SPICEFLOW_PRERENDER");
if (!import.meta.hot && !prerender) {
  const port = Number(process.env.PORT || 3000);
  createServer((req, res) => {
    handleNode(req, res).catch((error: unknown) => {
      if (abortLike(error)) return;
      console.error("Error handling request:", error);
      if (res.headersSent) res.destroy();
      else res.writeHead(500).end();
    });
  }).listen(port, "0.0.0.0", () => {
    console.log(`Listening on http://localhost:${port}${BASE}`);
  });
}

function abortLike(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === "AbortError" ||
      ("code" in error && error.code === "ERR_STREAM_PREMATURE_CLOSE"))
  );
}
