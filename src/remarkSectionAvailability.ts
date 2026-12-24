import path from "node:path";
import type { Nodes, Root } from "mdast";

const HOSTING = ["cloud", "dedicated", "byoc", "on-prem"];
const PLANS = ["all", "enterprise"];
const STATUSES = ["ga", "preview", "coming-soon"];

type JsxAttribute = { type: string; name?: string; value?: unknown };
type JsxElement = { type: "mdxJsxFlowElement"; name: string | null; attributes: JsxAttribute[] };
type Where = (node: Nodes) => string;

const textOf = (node: Nodes): string =>
  "value" in node && typeof node.value === "string"
    ? node.value
    : "children" in node
      ? (node.children as Nodes[]).map(textOf).join("")
      : "";

const isSectionAvailability = (node: Nodes) =>
  (node.type as string) === "mdxJsxFlowElement" && (node as unknown as JsxElement).name === "SectionAvailability";

const requireHeadingBefore = (node: Nodes, parent: Nodes | undefined, index: number, where: Where) => {
  const siblings = parent?.type === "root" ? parent.children : [];
  const previousBlock = siblings
    .slice(0, index)
    .reverse()
    .find((sibling) => (sibling.type as string) !== "mdxFlowExpression");
  if (previousBlock?.type !== "heading") {
    throw new Error(
      `${where(node)}: put <SectionAvailability> directly under the heading of its section, before any text or command.`,
    );
  }
};

const requireKnownValues = (node: Nodes, where: Where) => {
  const attributes = Object.fromEntries(
    (node as unknown as JsxElement).attributes
      .filter((attribute) => attribute.type === "mdxJsxAttribute")
      .map((attribute) => [attribute.name, attribute.value]),
  );
  const unknownHosting = `${attributes.hosting ?? ""} ${attributes.soon ?? ""}`
    .split(/\s+/)
    .filter((key) => key && !HOSTING.includes(key));
  if (unknownHosting.length > 0) {
    throw new Error(`${where(node)}: unknown hosting option "${unknownHosting.join(" ")}". Use ${HOSTING.join(", ")}.`);
  }
  if (attributes.plan !== undefined && !PLANS.includes(String(attributes.plan))) {
    throw new Error(`${where(node)}: unknown plan "${attributes.plan}". Use ${PLANS.join(", ")}.`);
  }
  if (attributes.status !== undefined && !STATUSES.includes(String(attributes.status))) {
    throw new Error(`${where(node)}: unknown status "${attributes.status}". Use ${STATUSES.join(", ")}.`);
  }
};

const requireScopeSentence = (node: Nodes, where: Where) => {
  if (textOf(node).trim() === "") {
    throw new Error(
      `${where(node)}: write a sentence inside <SectionAvailability> that tells the reader what to do where the feature is missing. The Markdown export shows no check marks.`,
    );
  }
};

const forbidLimitedAccessBox = (node: Nodes, where: Where) => {
  const label =
    (node.type as string) === "containerDirective" && "children" in node
      ? (node.children as Nodes[]).find((child) => (child.data as { directiveLabel?: boolean })?.directiveLabel)
      : undefined;
  if (label && textOf(label).trim() === "Limited Access") {
    throw new Error(
      `${where(node)}: replace the "Limited Access" box with <SectionAvailability> directly under the heading. The box does not say where the feature runs.`,
    );
  }
};

export const remarkSectionAvailability = () => (tree: Root, file: { path?: string }) => {
  const where: Where = (node) =>
    `${file.path ? path.relative(process.cwd(), file.path) : "<unknown>"}:${node.position?.start.line ?? "?"}`;

  const visit = (node: Nodes, parent: Nodes | undefined, index: number) => {
    if (isSectionAvailability(node)) {
      requireHeadingBefore(node, parent, index, where);
      requireKnownValues(node, where);
      requireScopeSentence(node, where);
    }
    forbidLimitedAccessBox(node, where);
    if ("children" in node) {
      (node.children as Nodes[]).forEach((child, childIndex) => visit(child, node, childIndex));
    }
  };

  visit(tree, undefined, 0);
};
