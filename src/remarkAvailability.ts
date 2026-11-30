import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Root, RootContent } from "mdast";
import { parse } from "yaml";

const RELEASES_DIR = path.resolve("pages/releases");

/* A page names a release by its number, so `since: 15` finds the page
   `r15-isonoe.mdx`. The build fails on a number with no release page, which
   keeps the card from linking to a page that does not exist. */
export const resolveRelease = (number: number) => {
  const file = readdirSync(RELEASES_DIR).find((name) =>
    new RegExp(`^r${number}-[a-z]+\\.mdx?$`).test(name),
  );
  if (!file) throw new Error(`availability: no release page for since: ${number}`);
  const slug = file.replace(/\.mdx?$/, "");
  const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(
    readFileSync(path.join(RELEASES_DIR, file), "utf8"),
  );
  const date = frontmatter ? parse(frontmatter[1]!)?.date : undefined;
  const name = slug.replace(/^r\d+-/, "");
  return {
    number,
    name: name.charAt(0).toUpperCase() + name.slice(1),
    date: date ? String(date) : undefined,
    href: `/releases/${slug}`,
  };
};

/* Zudoku's `content-before` slot renders above the page title, so a slot
   cannot put the block under the H1. This plugin reads `availability` from
   the frontmatter and inserts the component as the first body node instead.
   Zudoku runs it after `remark-frontmatter`, so the YAML node is already in
   the tree. */
export const remarkAvailability = () => (tree: Root) => {
  const yamlNode = tree.children.find((node) => node.type === "yaml");
  if (!yamlNode || yamlNode.type !== "yaml") return;

  const data = parse(yamlNode.value) ?? {};
  if (!data.availability) return;

  const { since } = data.availability;
  const spec =
    since === undefined ? data.availability : { ...data.availability, since: resolveRelease(since) };

  const element = {
    type: "mdxJsxFlowElement",
    name: "Availability",
    attributes: [
      {
        type: "mdxJsxAttribute",
        name: "spec",
        value: JSON.stringify(spec),
      },
    ],
    children: [],
  } as unknown as RootContent;

  /* Import and export statements must stay in front of the element, so the
     element goes after the last YAML or ESM node at the top of the tree. */
  let index = 0;
  while (
    index < tree.children.length &&
    ["yaml", "mdxjsEsm"].includes(tree.children[index]!.type)
  ) {
    index++;
  }
  tree.children.splice(index, 0, element);
};
