"""
Color the CLI output in fenced blocks of an examples README.

The examples repository writes CLI output as plain text in fences marked
title="unikraft". The docs render ```ansi fences with terminal colors, so this
module adds the escape sequences that `unikraft` prints: bold keys and table
headers, italic nested keys, and a color for each instance state. It then
drops the title="unikraft" marker.
"""
from __future__ import annotations

import re

ANSI_RESET = '\x1b[0m'
ANSI_BOLD = '\x1b[1m'
ANSI_BOLD_OFF = '\x1b[22m'
ANSI_ITALIC = '\x1b[3m'
ANSI_ITALIC_OFF = '\x1b[23m'
ANSI_GREEN = '\x1b[92m'
ANSI_LIGHT_BLUE = '\x1b[94m'
ANSI_UNIKRAFT_RUNNING = '\x1b[38;2;0;188;125m'
ANSI_UNIKRAFT_STANDBY = '\x1b[38;2;43;127;255m'
ANSI_UNIKRAFT_STOPPED = '\x1b[38;2;236;0;63m'
ANSI_UNIKRAFT_STARTING = '\x1b[38;2;144;161;185m'

STATE_COLORS_DEFAULT: dict[str, str] = {
    "running": ANSI_GREEN,
    "standby": ANSI_LIGHT_BLUE,
    "stopped": '\x1b[91m',
    "starting": ANSI_GREEN,
    "template": ANSI_LIGHT_BLUE,
}

STATE_COLORS_BY_SOURCE: dict[str, dict[str, str]] = {
    "unikraft": {
        "running": ANSI_UNIKRAFT_RUNNING,
        "standby": ANSI_UNIKRAFT_STANDBY,
        "stopped": ANSI_UNIKRAFT_STOPPED,
        "starting": ANSI_UNIKRAFT_STARTING,
        "template": ANSI_UNIKRAFT_STANDBY,
    },
}

FENCE_PATTERN = re.compile(r"(^```([^\n]*)\n)(.*?)(\n```)$", flags=re.M | re.S)
TITLE_VALUE_PATTERN = re.compile(r'title\s*=\s*"([^"]*)"', flags=re.I)


def has_fence_title(fence_info: str) -> bool:
    m = TITLE_VALUE_PATTERN.search(fence_info or "")
    return bool(m and m.group(1).strip())


def detect_cli_source(fence_info: str) -> str:
    """Infer CLI source from fence metadata, defaulting to generic colors."""
    info = (fence_info or "").lower()
    if 'title="unikraft"' in info:
        return "unikraft"
    return "default"


def get_state_color_map(fence_info: str) -> dict[str, str]:
    """Get per-source state colors from the block metadata."""
    source = detect_cli_source(fence_info)
    return STATE_COLORS_BY_SOURCE.get(source, STATE_COLORS_DEFAULT)


def find_state_column_index(header_line: str) -> int | None:
    """Find the index of the STATE column in a table header."""
    header_tokens = re.split(r"\s{2,}", header_line.strip())
    for i, token in enumerate(header_tokens):
        if token.strip().upper() == "STATE":
            return i
    return None


def is_volume_listing_header(header_line: str) -> bool:
    cols = [c.strip().upper() for c in re.split(r'\s{2,}', header_line.strip()) if c.strip()]
    if "STATE" not in cols or "SIZE" not in cols or "NAME" not in cols:
        return False
    return any(c == "CREATED" or c == "CREATED AT" for c in cols)


def looks_like_listing_header(line: str) -> bool:
    """Detect uppercase table headers like NAME/FQDN/SERVICES/CREATED AT."""
    if '\x1b[' in line:
        return False

    cols = [c.strip() for c in re.split(r'\s{2,}', line.strip()) if c.strip()]
    if len(cols) < 2:
        return False

    upper_like = 0
    for col in cols:
        if re.fullmatch(r'[A-Z0-9][A-Z0-9\- ]*', col):
            upper_like += 1

    return upper_like >= 2


def find_listing_header_index(lines: list[str]) -> int | None:
    for idx, line in enumerate(lines):
        if looks_like_listing_header(line):
            return idx
    return None


def format_header_token(token: str, source: str) -> str:
    """Apply source-specific header styling."""
    if source == "unikraft":
        return f"{ANSI_BOLD}{token}{ANSI_BOLD_OFF}"
    return f"{ANSI_BOLD}{token}{ANSI_RESET}"


def bold_table_header(header_line: str, source: str) -> str:
    """Make each token in the table header bold."""
    if '\x1b[' in header_line:
        return header_line

    pieces = re.split(r'(\s{2,})', header_line)
    cols = pieces[0::2]
    seps = pieces[1::2]

    for i, col in enumerate(cols):
        token = col.strip()
        if token and ANSI_BOLD not in token:
            cols[i] = col.replace(token, format_header_token(token, source), 1)

    result = ""
    for i, col in enumerate(cols):
        result += col
        if i < len(seps):
            result += seps[i]
    return result


def is_unikraft_run_output(body: str) -> bool:
    """Detect `unikraft run`-style YAML-ish output blocks."""
    return bool(
        re.search(r'^(?:\x1b\[[0-9;]*m)*metro(?:\x1b\[[0-9;]*m)*:\s+\S', body, flags=re.M)
        and re.search(r'^(?:\x1b\[[0-9;]*m)*resources(?:\x1b\[[0-9;]*m)*:\s*$', body, flags=re.M)
    )


def is_unikraft_structured_output(body: str) -> bool:
    """Detect YAML-like unikraft key/value output blocks beyond `run` output."""
    lines = [line for line in body.splitlines() if line.strip()]
    if not lines:
        return False

    kv_count = 0
    for line in lines:
        plain = re.sub(r'\x1b\[[0-9;]*m', '', line)
        if re.match(r'^\s*-?\s*[a-z][a-z0-9-]*\s*:\s*.*$', plain):
            kv_count += 1

    return kv_count >= 3


def style_unikraft_run_fields(body: str) -> str:
    """Style unikraft run keys: top-level bold, nested keys italic."""
    lines = body.splitlines()
    out: list[str] = []

    for line in lines:
        top = re.match(r'^([a-z][a-z0-9-]*)(:)(\s*.*)$', line)
        if top:
            key, colon, rest = top.groups()
            if line.startswith(ANSI_BOLD):
                out.append(line)
                continue
            out.append(f"{ANSI_BOLD}{key}{ANSI_BOLD_OFF}{colon}{rest}")
            continue

        list_key = re.match(r'^(-\s*[a-z][a-z0-9-]*)(:)(\s*.*)$', line)
        if list_key:
            key, colon, rest = list_key.groups()
            if line.startswith(ANSI_ITALIC):
                out.append(line)
                continue
            out.append(f"{ANSI_ITALIC}{key}{ANSI_ITALIC_OFF}{colon}{rest}")
            continue

        nested = re.match(r'^(\s+)(-?\s*[a-z][a-z0-9-]*)(:)(\s*.*)$', line)
        if nested:
            indent, key, colon, rest = nested.groups()
            if line.startswith(ANSI_ITALIC):
                out.append(line)
                continue
            out.append(f"{ANSI_ITALIC}{indent}{key}{ANSI_ITALIC_OFF}{colon}{rest}")
            continue

        out.append(line)

    return "\n".join(out)


def color_state_value_in_row(
    line: str,
    state_col: int,
    state_colors: dict[str, str],
    source: str,
    volume_listing: bool,
    force_non_error_color: str | None = None,
) -> str:
    """Color the state value in a table row."""
    pieces = re.split(r'(\s{2,})', line)
    cols = pieces[0::2]
    seps = pieces[1::2]

    for i, col in enumerate(cols):
        # Keep listing values plain; only header should remain bold.
        col = re.sub(r'\x1b\[1m([^\x1b]+?)\x1b\[22m', r'\1', col)
        cols[i] = col

    if len(cols) > state_col:
        raw_val = cols[state_col]
        val = raw_val.strip()
        if val and ANSI_RESET not in val:
            clean_val = re.sub(r'\x1b\[[0-9;]*m', '', val).lower()
            if volume_listing and source != "unikraft":
                color = None
            elif force_non_error_color is not None:
                error_words = {"error", "failed", "faulted", "corrupted", "unavailable"}
                if clean_val == "template":
                    color = state_colors.get("template", ANSI_LIGHT_BLUE)
                elif clean_val in error_words:
                    color = state_colors.get("stopped", '\x1b[91m')
                else:
                    color = force_non_error_color
            else:
                color = state_colors.get(clean_val, ANSI_GREEN)
            if color is not None:
                colored = f"{color}{val}{ANSI_RESET}"
                cols[state_col] = raw_val.replace(val, colored, 1)

    # Reconstruct using original separators to preserve spacing
    result = ""
    for i, col in enumerate(cols):
        result += col
        if i < len(seps):
            result += seps[i]
    return result


def clean_listing_row_emphasis(line: str) -> str:
    pieces = re.split(r'(\s{2,})', line)
    cols = pieces[0::2]
    seps = pieces[1::2]

    for i, col in enumerate(cols):
        col = re.sub(r'\x1b\[1m([^\x1b]+?)\x1b\[22m', r'\1', col)
        cols[i] = col

    out = ""
    for i, col in enumerate(cols):
        out += col
        if i < len(seps):
            out += seps[i]
    return out


def color_standalone_template_token(text: str, color: str | None) -> str:
    if not color:
        return text
    return re.sub(r'(?<![A-Za-z])template(?![A-Za-z])', lambda m: f"{color}{m.group(0)}{ANSI_RESET}", text, flags=re.I)


def color_state_in_table_blocks(text: str) -> str:
    """Color state values in table-style fenced blocks (STATE column) based on STATE_COLORS."""
    def repl(m):
        lang = (m.group(2) or "").strip()
        if not has_fence_title(lang):
            return m.group(0)
        source = detect_cli_source(lang)
        state_colors = get_state_color_map(lang)
        fence_start = m.group(1)
        body = m.group(3)
        fence_end = m.group(4)

        if source == "unikraft" and (is_unikraft_run_output(body) or is_unikraft_structured_output(body)):
            body = style_unikraft_run_fields(body)

        lines = body.splitlines()

        # Find listing-like header line.
        header_idx = find_listing_header_index(lines)

        if header_idx is None:
            if body != m.group(3):
                return fence_start + body + fence_end
            return m.group(0)

        # Always bold listing header, even if there is no STATE column.
        new_lines = lines[:header_idx]
        new_lines.append(bold_table_header(lines[header_idx], source).rstrip('\n'))

        # Find the STATE column index
        state_col = find_state_column_index(lines[header_idx])
        volume_listing = is_volume_listing_header(lines[header_idx])
        if state_col is None:
            for row in lines[header_idx + 1:]:
                if row.strip() == "":
                    new_lines.append(row)
                else:
                    new_lines.append(clean_listing_row_emphasis(row))
            return fence_start + "\n".join(new_lines) + fence_end

        # Process data rows
        j = header_idx + 1
        force_non_error_color = state_colors.get("running", ANSI_GREEN) if volume_listing else None
        while j < len(lines) and lines[j].strip() != "":
            row = color_state_value_in_row(
                lines[j],
                state_col,
                state_colors,
                source,
                volume_listing,
                force_non_error_color=force_non_error_color,
            ).rstrip('\n')
            new_lines.append(row)
            j += 1

        # Append any remaining lines
        new_lines.extend(lines[j:])
        new_body = "\n".join(new_lines)
        return fence_start + new_body + fence_end

    return FENCE_PATTERN.sub(repl, text)


def color_yaml_deploy_block(text: str) -> str:
    """Color state values in YAML-style unikraft deploy output blocks."""
    def repl(m):
        lang = (m.group(2) or "").strip()
        if not has_fence_title(lang):
            return m.group(0)
        state_colors = get_state_color_map(lang)
        body = m.group(3)

        # Only target blocks that look like unikraft YAML deploy output:
        # must have 'state:' and 'name:'.
        if not re.search(r'^state:\s+\S', body, re.M):
            return m.group(0)
        if not re.search(r'^name:\s+\S', body, re.M):
            return m.group(0)
        # Skip if already colorized
        if ANSI_RESET in body and re.search(r'\x1b\[[0-9;]*m(starting|running|standby|stopped|template)', body, re.I):
            return m.group(0)

        lines = body.split('\n')
        colored_lines = []
        for line in lines:
            state_m = re.match(r'^(state:)(\s+)(\S+)(.*)$', line, re.I)
            if state_m:
                key = state_m.group(1)
                spaces = state_m.group(2)
                val = state_m.group(3)
                rest = state_m.group(4)
                color = state_colors.get(val.lower(), ANSI_GREEN)
                colored_lines.append(f'{key}{spaces}{color}{val}{ANSI_RESET}{rest}')
            else:
                colored_lines.append(line)
        new_body = '\n'.join(colored_lines)
        return m.group(1) + new_body + m.group(4)

    return FENCE_PATTERN.sub(repl, text)


def strip_cli_titles(text: str) -> str:
    """Drop the title="unikraft" marker that the color steps use to pick the CLI colors."""
    return re.sub(r'(?m)^(\s*```[^\n]*?)\s+title="unikraft"', r'\1', text)


def color_cli_output(text: str) -> str:
    text = color_yaml_deploy_block(text)
    text = color_state_in_table_blocks(text)
    return strip_cli_titles(text)
