import type { ReactNode } from "react";

/* Vite sets BASE_URL to "/docs/". A root-relative href in a component prop
   does not go through the Holocron link rewrite, so the component must add
   the prefix itself. */
const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

export const isExternal = (href: string) => /^[a-z][a-z\d+.-]*:/i.test(href);

export const withBase = (href: string) =>
  href.startsWith("/") && !href.startsWith("//") && !href.startsWith(`${BASE}/`)
    ? `${BASE}${href}`
    : href;

export const Anchor = ({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) =>
  isExternal(href) ? (
    <a href={href} className={className} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <a href={withBase(href)} className={className}>
      {children}
    </a>
  );
