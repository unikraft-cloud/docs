#!/usr/bin/env python3
"""
Write the availability block into each page from its `availability`
frontmatter.

Holocron has no remark plugin hook, so the block lives in the page source
between two sentinel comments:

    {/* AUTO-GENERATED:AVAILABILITY-START */}
    ...
    {/* AUTO-GENERATED:AVAILABILITY-END */}

The block holds two copies of the same facts. People see the `Availability`
card. Agents read the `.md` route, `llms-full.txt` and `docs.zip`, where
Holocron keeps only the `Visibility for="agents"` text.

Edit the frontmatter, not the block. `make generate` runs this script before
each dev and build run.

Usage: sync_availability.py PAGES_DIR [--check]
  --check  change no file, and exit 1 if a block is missing or stale
"""
from __future__ import annotations

import json
import os
import re
import sys
from pathlib import Path

import yaml

SITE_URL = "https://unikraft.com/docs"
HOSTING_URL = f"{SITE_URL}/platform/hosting-options"
START = "{/* AUTO-GENERATED:AVAILABILITY-START */}"
END = "{/* AUTO-GENERATED:AVAILABILITY-END */}"
BLOCK_RE = re.compile(re.escape(START) + r".*?" + re.escape(END) + r"\n*", re.S)
IMPORT_RE = re.compile(r'^import \{ Availability \} from "[^"]+";\n', re.M)
FRONTMATTER_RE = re.compile(r"^---\n(.*?)\n---\n", re.S)

HOSTING = {"cloud": "Unikraft Cloud", "dedicated": "dedicated hosts", "byoc": "BYOC", "on-prem": "on-prem"}
INTERFACES = {"api": "the API", "cli": "the CLI", "sdk": "the SDKs"}
TARGETS = {**HOSTING, "dedicated": "Dedicated", "on-prem": "On-prem", "api": "API", "cli": "CLI", "sdk": "SDKs"}
STATUS = {"preview": "Preview", "coming-soon": "Coming soon"}


def resolve_release(pages_dir: Path, number: int) -> dict:
    """Fail on a release number with no page, so the card never links to a
    page that does not exist."""
    pattern = re.compile(rf"^r{number}-[a-z]+\.mdx?$")
    matches = [p for p in (pages_dir / "releases").iterdir() if pattern.match(p.name)]
    if not matches:
        raise SystemExit(f"availability: no release page for since: {number}")
    slug = matches[0].stem
    name = slug.split("-", 1)[1]
    return {"number": number, "name": name.capitalize(), "href": f"/releases/{slug}"}


def join_names(names: list[str]) -> str:
    if len(names) <= 1:
        return "".join(names)
    return f"{', '.join(names[:-1])} and {names[-1]}"


def absolute_url(link: str, page_url: str) -> str:
    if link.startswith("#"):
        return page_url + link
    if link.startswith("/"):
        return SITE_URL + link
    return link


def describe_marks(marks: dict, labels: dict, on, soon, off, decorate=lambda key, label, mark: label) -> str:
    groups: dict[str, list[str]] = {"on": [], "soon": [], "off": []}
    for key, label in labels.items():
        mark = marks.get(key, True)
        if mark == "soon":
            groups["soon"].append(label)
        elif mark is False:
            groups["off"].append(label)
        else:
            groups["on"].append(decorate(key, label, mark))
    parts = []
    if groups["on"]:
        parts.append(on(join_names(groups["on"])))
    if groups["soon"]:
        parts.append(soon(join_names(groups["soon"])))
    if groups["off"]:
        parts.append(off(join_names(groups["off"])))
    return " ".join(parts)


def describe(spec: dict, page_url: str) -> str:
    paragraphs = []

    if "hosting" in spec:
        def decorate(key, label, mark):
            name = label
            if key == "cloud" and spec.get("plan") == "enterprise":
                name += " (enterprise plan)"
            if mark == "differs":
                name += " (with differences, see the notes)"
            return name

        hosting = describe_marks(
            spec["hosting"], HOSTING,
            on=lambda n: f"Available on {n}.",
            soon=lambda n: f"Coming soon on {n}.",
            off=lambda n: f"Not available on {n}.",
            decorate=decorate,
        )
        status = STATUS.get(spec.get("status"))
        paragraphs.append(f"{hosting} Status: {status}." if status else hosting)

    if "interfaces" in spec:
        paragraphs.append(describe_marks(
            spec["interfaces"], INTERFACES,
            on=lambda n: f"Exposed by {n}.",
            soon=lambda n: f"Coming soon in {n}.",
            off=lambda n: f"Not exposed by {n} yet.",
        ))

    since = spec.get("since")
    if since:
        label = f"Release {since['number']}: {since['name']}"
        paragraphs.append(f"Introduced in [{label}]({SITE_URL}{since['href']}).")

    notes = []
    for note in spec.get("notes") or []:
        target = f"{TARGETS.get(note['target'], note['target'])}: " if note.get("target") else ""
        link = f" [{note.get('linkText', 'Learn more')}]({absolute_url(note['link'], page_url)})" if note.get("link") else ""
        notes.append(f"- {target}{note['text']}{link}")
    if notes:
        paragraphs.append("\n".join(notes))

    paragraphs.append(f"See [Hosting options]({HOSTING_URL}).")

    lines = ["**Availability**", ""] + "\n\n".join(paragraphs).split("\n")
    return "\n".join(f"> {line}" if line else ">" for line in lines)


def render_block(spec: dict, page_url: str) -> str:
    return "\n".join([
        START,
        '<Visibility for="humans">',
        f"<Availability spec={{{json.dumps(spec, ensure_ascii=False)}}} />",
        "</Visibility>",
        "",
        '<Visibility for="agents">',
        "",
        describe(spec, page_url),
        "",
        "</Visibility>",
        END,
        "",
        "",
    ])


def sync(path: Path, pages_dir: Path, src_dir: Path) -> str:
    text = path.read_text(encoding="utf-8")
    match = FRONTMATTER_RE.match(text)
    if not match:
        return text
    frontmatter = yaml.safe_load(match.group(1)) or {}
    head, body = text[: match.end()], text[match.end():]
    body = IMPORT_RE.sub("", BLOCK_RE.sub("", body)).lstrip("\n")

    spec = frontmatter.get("availability")
    if not spec:
        return head + "\n" + body

    if "since" in spec:
        spec = {**spec, "since": resolve_release(pages_dir, spec["since"])}
    route = path.relative_to(pages_dir).with_suffix("").as_posix()
    block = render_block(spec, f"{SITE_URL}/{route}")
    module = os.path.relpath(src_dir / "Availability", path.parent)
    import_line = f'import {{ Availability }} from "{module}";\n'

    # Imports must stay in front of the block, so it goes after the last
    # import line at the top of the body.
    lines = body.split("\n")
    index = 0
    while index < len(lines) and (lines[index].startswith("import ") or lines[index] == ""):
        index += 1
    imports = [line for line in lines[:index] if line]
    rest = "\n".join(lines[index:])
    return head + "\n" + "\n".join([import_line.rstrip("\n"), *imports]) + "\n\n" + block + rest


def main() -> int:
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    check = "--check" in sys.argv[1:]
    if len(args) != 1:
        print(f"Usage: {sys.argv[0]} PAGES_DIR [--check]", file=sys.stderr)
        return 1
    pages_dir = Path(args[0]).resolve()
    src_dir = pages_dir.parent / "src"

    stale = []
    for path in sorted(pages_dir.rglob("*.mdx")):
        old = path.read_text(encoding="utf-8")
        if "availability:" not in old and START not in old:
            continue
        new = sync(path, pages_dir, src_dir)
        if new != old:
            stale.append(path.relative_to(pages_dir).as_posix())
            if not check:
                path.write_text(new, encoding="utf-8")

    if check and stale:
        print("availability: stale blocks, run `make generate`:", *stale, sep="\n  ", file=sys.stderr)
        return 1
    print(f"  ✅ Availability blocks in sync ({len(stale)} updated)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
