import { SquarePenIcon } from "lucide-react";
import pageMeta from "./generated/page-meta.json";

type PageMeta = { edit: string; modified?: string };

const pages: Record<string, PageMeta> = pageMeta;

const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });

// scripts/sync_page_footer.py adds this to the end of each page and writes
// the edit link and the last commit date of each page file.
export const PageFooter = ({ file }: { file: string }) => {
  const page = pages[file];
  if (!page) return null;

  return (
    <div
      className="not-prose mt-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border pt-4 text-sm text-muted-foreground"
      data-pagefind-ignore
    >
      <a
        href={page.edit}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground"
      >
        <SquarePenIcon size={14} aria-hidden="true" />
        Edit this page
      </a>
      {page.modified && (
        <span>
          Last modified on <time dateTime={page.modified}>{formatDate(page.modified)}</time>
        </span>
      )}
    </div>
  );
};
