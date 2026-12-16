import path from "node:path";
import { fileURLToPath } from "node:url";
import { holocron } from "@holocron.so/vite";
import { defineConfig, type Plugin } from "vite";

const zudokuDir = path.dirname(
  fileURLToPath(import.meta.resolve("zudoku/package.json")),
);
const zudokuLib = path.join(zudokuDir, "src", "lib");

// The API reference pages render the page components of Zudoku. Those
// components share React contexts with their dependencies, so src/api must
// load the same module instances as Zudoku. pnpm gives the site no direct
// access to these packages, thus this plugin resolves each one as if Zudoku
// imported it. The zudoku-lib/ prefix reaches the modules that the package
// exports do not list.
const ZUDOKU_DEPENDENCIES =
  /^(@mdx-js\/react|@shikijs\/langs|@shikijs\/themes|@unhead\/react)(\/|$)/;

const themeShim = fileURLToPath(
  new URL("./src/api/next-themes.tsx", import.meta.url),
);

const zudokuModules = (): Plugin => ({
  name: "unikraft:zudoku-modules",
  enforce: "pre",
  async resolveId(source, importer, options) {
    // In `vite dev`, Vite adds a version query to some files that a relative
    // import inside node_modules reaches. The same import from src/api must
    // get the same URL, or the browser loads a second copy of the file, with
    // a second store and a second React context. So the zudoku-lib/ prefix
    // resolves as a relative import from inside the package.
    if (source.startsWith("zudoku-lib/")) {
      return this.resolve(
        `./src/lib/${source.slice("zudoku-lib/".length)}`,
        path.join(zudokuDir, "package.json"),
        { ...options, skipSelf: true },
      );
    }
    if (source === "next-themes" && importer?.startsWith(zudokuDir)) {
      return themeShim;
    }
    if (!importer || !ZUDOKU_DEPENDENCIES.test(source)) return;
    return this.resolve(source, path.join(zudokuDir, "package.json"), {
      ...options,
      skipSelf: true,
    });
  },
});

export default defineConfig({
  // The site is served under unikraft.com/docs, so every route and asset
  // needs this prefix.
  base: "/docs/",
  clearScreen: false,
  plugins: [
    zudokuModules(),
    holocron({
      pagesDir: "./pages",
      entry: "./src/server.tsx",
      // Holocron scans only pagesDir for Tailwind classes. The MDX components
      // in src/ and the Zudoku page components use utility classes that are
      // not in any page.
      tailwindSources: ["./src", zudokuLib],
    }),
  ],
  environments: {
    client: {
      // In `vite dev`, the browser loads the Zudoku source file by file. Vite
      // finds the dependencies of files in node_modules only in this scan,
      // and a dependency that it misses reaches the browser as CommonJS. The
      // scan stops at the first import that it cannot resolve, so it skips
      // the files that import optional packages.
      optimizeDeps: {
        entries: [
          "./src/server.tsx",
          "./src/api/*.tsx",
          `${zudokuLib}/{components,core,hooks,oas,plugins/openapi,ui,util}/**/*.{ts,tsx}`,
          `!${zudokuLib}/**/*.test.*`,
          `!${zudokuLib}/components/Mermaid.tsx`,
        ],
        exclude: ["zudoku"],
      },
    },
  },
  ssr: {
    // Zudoku publishes TypeScript source, which Node cannot load. Node also
    // cannot find the Zudoku dependencies from src/api, so Vite bundles them.
    noExternal: ["zudoku", ZUDOKU_DEPENDENCIES],
  },
});
