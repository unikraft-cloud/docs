"use client";

import { MDXProvider } from "@mdx-js/react";
import { createHead, UnheadProvider } from "@unhead/react/server";
import {
  type PropsWithChildren,
  type ReactNode,
  useEffect,
  useState,
} from "react";
import { router as siteRouter } from "spiceflow/react";
import { openApiPlugin } from "zudoku/plugins/openapi";
import {
  QueryClient,
  QueryClientProvider,
  useSuspenseQuery,
} from "zudoku/react-query";
import { createMemoryRouter, Outlet, RouterProvider } from "zudoku/router";
import { TooltipProvider } from "zudoku/ui/Tooltip.js";
import { useApiIdentities } from "zudoku-lib/components/context/ZudokuContext.ts";
import { SlotProvider } from "zudoku-lib/components/context/SlotProvider.tsx";
import { ViewportAnchorProvider } from "zudoku-lib/components/context/ViewportAnchorContext.tsx";
import { ZudokuProvider } from "zudoku-lib/components/context/ZudokuProvider.tsx";
import { Markdown } from "zudoku-lib/components/Markdown.tsx";
import { ZudokuContext } from "zudoku-lib/core/ZudokuContext.ts";
import { ApiHeader } from "zudoku-lib/plugins/openapi/ApiHeader.tsx";
import { GraphQLClient } from "zudoku-lib/plugins/openapi/client/GraphQLClient.tsx";
import { useCreateQuery } from "zudoku-lib/plugins/openapi/client/useCreateQuery.ts";
import { useOasConfig } from "zudoku-lib/plugins/openapi/context.tsx";
import { Endpoint } from "zudoku-lib/plugins/openapi/Endpoint.tsx";
import {
  GetSchemasDocument,
  OperationsForTagDocument,
} from "zudoku-lib/plugins/openapi/graphql/graphql.ts";
import { OasProvider } from "zudoku-lib/plugins/openapi/OasProvider.tsx";
import { OperationListItem } from "zudoku-lib/plugins/openapi/OperationListItem.tsx";
import { SchemaInfo } from "zudoku-lib/plugins/openapi/SchemaInfo.tsx";
import { SchemaView } from "zudoku-lib/plugins/openapi/schema/SchemaView.tsx";
import { useSelectedServer } from "zudoku-lib/plugins/openapi/state.ts";
import { highlighterPromise } from "zudoku-lib/shiki.ts";
import { MdxComponents } from "zudoku-lib/util/MdxComponents.tsx";
import apis from "../generated/openapi/apis.json";
import { ThemeProvider } from "./next-themes.tsx";

const BASE = "/docs";

const schemaModules = import.meta.glob<{ schema: unknown }>(
  "../generated/openapi/*.js",
);
const schemaImports = Object.fromEntries(
  Object.entries(schemaModules).map(([file, load]) => [
    file.slice(file.lastIndexOf("/") + 1),
    load,
  ]),
);

type OasConfig = Parameters<typeof openApiPlugin>[0];

// These options repeat the defaults that the Zudoku build gives an API that
// comes from a file. The Zudoku build also replaces each input with the key
// of its processed module in schemaImports. The plugin type describes the
// input before that step, so the config goes through unknown.
const configs = new Map(
  apis.map((api) => [
    api.path,
    {
      type: "file",
      input: [
        {
          path: api.version,
          label: api.version,
          input: api.module,
          downloadUrl: api.downloadUrl,
          hasUntaggedOperations: api.hasUntaggedOperations,
          tagPages: api.tagPages,
        },
      ],
      path: api.path,
      tagPages: api.tagPages,
      options: {
        disableSecurity: true,
        showVersionSelect: "if-available",
        expandAllTags: true,
      },
      schemaImports,
    } as unknown as OasConfig,
  ]),
);
const clients = new Map(
  [...configs].map(([path, config]) => [path, new GraphQLClient(config)]),
);

let shikiReady: ReturnType<typeof loadShiki> | undefined;
const loadShiki = () =>
  highlighterPromise.then(async (highlighter) => {
    await Promise.all([
      highlighter.loadTheme(
        import("@shikijs/themes/github-light"),
        import("@shikijs/themes/github-dark-high-contrast"),
      ),
      highlighter.loadLanguage(
        import("@shikijs/langs/c"),
        import("@shikijs/langs/diff"),
        import("@shikijs/langs/go"),
        import("@shikijs/langs/html"),
        import("@shikijs/langs/javascript"),
        import("@shikijs/langs/json"),
        import("@shikijs/langs/python"),
        import("@shikijs/langs/rust"),
        import("@shikijs/langs/shellscript"),
        import("@shikijs/langs/typescript"),
        import("@shikijs/langs/yaml"),
      ),
    ]);
    return highlighter;
  });

// The OpenAPI documents are the same for every reader, so one cache serves
// all requests on the server and all pages in the browser.
const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
});

const zudoku = new ZudokuContext(
  {
    basePath: BASE,
    plugins: [...configs.values()].map((config) => openApiPlugin(config)),
    site: { showPoweredBy: false },
    syntaxHighlighting: {
      get highlighterPromise() {
        shikiReady ??= loadShiki();
        return shikiReady;
      },
      themes: { light: "github-light", dark: "github-dark-high-contrast" },
    },
  },
  queryClient,
  {},
);

// Holocron owns the document head. The Zudoku views set the title and the
// meta tags, so they get a head that the page never renders.
const head = createHead();

const Providers = ({ children }: PropsWithChildren) => (
  <ZudokuProvider context={zudoku}>
    <SlotProvider slots={{}}>
      <MDXProvider components={MdxComponents}>
        <ThemeProvider>
          <ViewportAnchorProvider>
            <TooltipProvider>{children}</TooltipProvider>
          </ViewportAnchorProvider>
        </ThemeProvider>
      </MDXProvider>
    </SlotProvider>
  </ZudokuProvider>
);

const useTag = (tag: string) => {
  const { input, type } = useOasConfig();
  const query = useCreateQuery(OperationsForTagDocument, { input, type, tag });
  return useSuspenseQuery(query).data.schema;
};

// The top of a Zudoku tag page: the API title, the tag name, the server
// selector, and the tag description.
const TagHeader = ({ tag }: { tag: string }) => {
  const schema = useTag(tag);
  if (!schema.tag) return null;
  return (
    <>
      <ApiHeader
        title={schema.title}
        heading={schema.tag.extensions?.["x-displayName"] ?? schema.tag.name}
        tag={tag}
      >
        <Endpoint />
      </ApiHeader>
      {schema.tag.description && (
        <Markdown
          className="my-4 max-w-full prose-img:max-w-prose"
          content={schema.tag.description}
        />
      )}
    </>
  );
};

// One operation of a Zudoku tag page. The page puts a Holocron heading above
// it, so the sidebar lists the operation.
const Operation = ({ tag, operation }: { tag: string; operation: string }) => {
  const schema = useTag(tag);
  const { resolvedServer } = useSelectedServer(schema.servers);
  // Zudoku loads the identities of the request playground with the page, so
  // the playground opens without a wait.
  useApiIdentities();
  const fragment = schema.tag?.operations.find((op) => op.slug === operation);
  if (!fragment) return null;
  return (
    <OperationListItem
      operationFragment={fragment}
      globalSelectedServer={resolvedServer}
    />
  );
};

const useSchemas = () => {
  const { input, type } = useOasConfig();
  const query = useCreateQuery(GetSchemasDocument, { input, type });
  return useSuspenseQuery(query).data.schema;
};

const SchemasHeader = () => <ApiHeader title={useSchemas().title} heading="Schemas" />;

// One schema of the Zudoku schema list. The page puts a Holocron heading
// above it, as for an operation.
const Schema = ({ name }: { name: string }) => {
  const schema = useSchemas().components?.schemas.find(
    (entry) => entry.name === name,
  );
  if (!schema) return null;
  return <SchemaView schema={schema.schema} hideRootRef />;
};

type View =
  | { view: "info" }
  | { view: "schemas" }
  | { view: "schema"; schema: string }
  | { view: "tag"; tag: string }
  | { view: "operation"; tag: string; operation: string };

const renderView = (props: View, firstTag: string): ReactNode => {
  switch (props.view) {
    case "info":
      return <SchemaInfo redirectTo={firstTag} />;
    case "schemas":
      return <SchemasHeader />;
    case "schema":
      return <Schema name={props.schema} />;
    case "tag":
      return <TagHeader tag={props.tag} />;
    case "operation":
      return <Operation tag={props.tag} operation={props.operation} />;
  }
};

const createRouter = (api: string, path: string, view: View) => {
  const config = configs.get(api);
  const client = clients.get(api);
  const firstTag = apis.find((entry) => entry.path === api)?.tagPages[0];
  if (!config || !client || !firstTag) {
    throw new Error(`No OpenAPI document has the path ${api}.`);
  }
  const element = renderView(view, `${api}/${firstTag}`);
  return createMemoryRouter(
    [
      {
        element: (
          <Providers>
            <Outlet />
          </Providers>
        ),
        children: [
          {
            path: api,
            element: (
              <OasProvider basePath={api} config={config} client={client} />
            ),
            children: [
              { index: true, element },
              { path: "*", element },
            ],
          },
          { path: "*", element: null },
        ],
      },
    ],
    { basename: BASE, initialEntries: [`${BASE}${path}`] },
  );
};

type ApiReferenceProps = { api: string; path: string } & View;

const ApiRouter = ({ api, path, ...view }: ApiReferenceProps) => {
  const [router] = useState(() => createRouter(api, path, view as View));
  const href = `${BASE}${path}`;

  // The site router owns the address bar. A Zudoku link moves the memory
  // router, and this hands the new location to the site router.
  useEffect(
    () =>
      router.subscribe(({ location }) => {
        if (location.pathname === href) return;
        siteRouter.push(`${location.pathname}${location.search}${location.hash}`);
      }),
    [router, href],
  );

  return <RouterProvider router={router} />;
};

export const ApiReference = (props: ApiReferenceProps) => (
  <div className="api-reference" data-api-view={props.view}>
    <QueryClientProvider client={queryClient}>
      <UnheadProvider value={head}>
        {/* The memory router reads the props only once, so new props need a
            new router. */}
        <ApiRouter key={Object.values(props).join(":")} {...props} />
      </UnheadProvider>
    </QueryClientProvider>
  </div>
);
