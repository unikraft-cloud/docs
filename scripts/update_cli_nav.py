#!/usr/bin/env python3
"""
Rebuild the `unikraft` CLI pages in docs.jsonc from the MDX files generated
at build time into pages/cli/unikraft/.

The script runs after the CLI docs are copied into the tree (see Dockerfile).
It replaces everything between two sentinel comments in docs.jsonc:

    // AUTO-GENERATED:UNIKRAFT-CLI-START
    ...
    // AUTO-GENERATED:UNIKRAFT-CLI-END

Usage: update_cli_nav.py CLI_DIR DOCS_JSONC
  CLI_DIR     path to pages/cli/unikraft/ (the generated MDX directory)
  DOCS_JSONC  path to docs.jsonc
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path


# Maps a subcommand group name to a Lucide icon in the sidebar.
# Unmapped names use DEFAULT_ICON.
ICON_MAP: dict[str, str] = {
    "api":          "webhook",
    "certificates": "shield-check",
    "config":       "settings",
    "images":       "package",
    "instances":    "rocket",
    "metros":       "earth",
    "profile":      "circle-user",
    "services":     "split",
    "volumes":      "cylinder",
}

DEFAULT_ICON = "terminal"

SENTINEL_PATTERN = re.compile(
    r'([ \t]*)// AUTO-GENERATED:UNIKRAFT-CLI-START\n'
    r'.*?'
    r'([ \t]*)// AUTO-GENERATED:UNIKRAFT-CLI-END',
    re.DOTALL,
)

SLUG_PREFIX = "cli/unikraft"


def render_group(name: str, slug_prefix: str, directory: Path, indent: str, label_prefix: str = "unikraft") -> str:
    """Return a docs.jsonc group object for *directory*."""
    sub_slug = f"{slug_prefix}/{name}"
    label = f"{label_prefix} {name}"
    item_indent = indent + "    "

    lines: list[str] = [f'{item_indent}{json.dumps(sub_slug)},']

    mdx_files = {p.stem: p for p in directory.glob("*.mdx")}
    sub_dirs = {p.name: p for p in directory.iterdir() if p.is_dir()}

    for stem in sorted(set(mdx_files) - set(sub_dirs)):
        lines.append(f'{item_indent}{json.dumps(f"{sub_slug}/{stem}")},')

    for sub_name in sorted(set(mdx_files) & set(sub_dirs)):
        lines.append(render_group(sub_name, sub_slug, sub_dirs[sub_name], item_indent, label_prefix=label))

    inner = "\n".join(lines)
    return (
        f'{indent}{{\n'
        f'{indent}  "group": {json.dumps(label)},\n'
        f'{indent}  "icon": "lucide:{ICON_MAP.get(name, DEFAULT_ICON)}",\n'
        f'{indent}  "expanded": true,\n'
        f'{indent}  "pages": [\n'
        f'{inner}\n'
        f'{indent}  ],\n'
        f'{indent}}},'
    )


def build_block(cli_dir: Path, indent: str) -> str:
    """Generate the full pages block between the sentinels."""
    lines: list[str] = [f'{indent}{json.dumps(SLUG_PREFIX)},']

    mdx_files = {p.stem: p for p in cli_dir.glob("*.mdx")}
    sub_dirs = {p.name: p for p in cli_dir.iterdir() if p.is_dir()}

    # A name with both an MDX file and a subdirectory becomes a group.
    for stem in sorted(set(mdx_files) - set(sub_dirs)):
        lines.append(f'{indent}{json.dumps(f"{SLUG_PREFIX}/{stem}")},')

    for name in sorted(set(mdx_files) & set(sub_dirs)):
        lines.append(render_group(name, SLUG_PREFIX, sub_dirs[name], indent))

    return "\n".join(lines)


def update_config(cli_dir: Path, config_path: Path) -> None:
    content = config_path.read_text(encoding="utf-8")

    match = SENTINEL_PATTERN.search(content)
    if not match:
        print(
            "❌  Could not locate AUTO-GENERATED:UNIKRAFT-CLI-START/END sentinels "
            f"in {config_path}",
            file=sys.stderr,
        )
        sys.exit(1)

    indent = match.group(1)
    new_block = build_block(cli_dir, indent)

    new_content = (
        content[: match.start()]
        + f'{indent}// AUTO-GENERATED:UNIKRAFT-CLI-START\n'
        + new_block + "\n"
        + f'{indent}// AUTO-GENERATED:UNIKRAFT-CLI-END'
        + content[match.end():]
    )

    config_path.write_text(new_content, encoding="utf-8")

    n_entries = new_block.count(f'"{SLUG_PREFIX}')
    print(f"  ✅ Updated unikraft CLI pages in {config_path.name} ({n_entries} entries)")


def main() -> None:
    if len(sys.argv) != 3:
        print(f"Usage: {sys.argv[0]} CLI_DIR DOCS_JSONC", file=sys.stderr)
        sys.exit(1)

    cli_dir = Path(sys.argv[1])
    config_path = Path(sys.argv[2])

    if not cli_dir.is_dir():
        print(f"❌  CLI directory not found: {cli_dir}", file=sys.stderr)
        sys.exit(1)

    if not config_path.is_file():
        print(f"❌  Config file not found: {config_path}", file=sys.stderr)
        sys.exit(1)

    update_config(cli_dir, config_path)


if __name__ == "__main__":
    main()
