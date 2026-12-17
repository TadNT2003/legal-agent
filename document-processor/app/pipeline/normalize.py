"""Per-page post-processing applied before the final page-ordered join:
strip the `[[SEAL:...]]` marker, defensively strip a leading/trailing
Markdown code fence (the validated prompt already asks the model not to
add one, but this derisks against the model doing it anyway), and force
any `<table>`/`</table>` tag onto its own line.

The line-anchoring step exists specifically because
server/src/crawl/document-node.parser.ts's HTML_TABLE_OPEN/HTML_TABLE_CLOSE
regexes are anchored to the start of a line (`^<table\\b`, `^<\\/table\\s*>`)
— only those two tags need to be alone on their line; everything nested
inside a table block (<tr>/<td>/...) is appended verbatim regardless of
how the model formatted it, since the parser treats the whole block as an
opaque, line-by-line-appended blob once `<table` opens it.
"""

import re
from dataclasses import dataclass

SEAL_MARKER_RE = re.compile(r"\[\[SEAL:(NONE|SIGNATURE_ONLY|CONTENT)\]\]\s*\Z")
CODE_FENCE_OPEN_RE = re.compile(r"^```[a-zA-Z]*\n?")
CODE_FENCE_CLOSE_RE = re.compile(r"\n?```\s*$")
TABLE_OPEN_TAG_RE = re.compile(r"<table\b[^>]*>", re.IGNORECASE)
TABLE_CLOSE_TAG_RE = re.compile(r"</table\s*>", re.IGNORECASE)


@dataclass
class NormalizedPage:
    text: str
    seal: str
    seal_marker_valid: bool


def extract_seal_marker(raw_text: str) -> tuple[str, str, bool]:
    """Returns (text_with_marker_stripped, seal_value, was_valid).

    A missing/malformed marker defaults to NONE but reports was_valid=False
    so the caller can log a loud warning — never silently swallowed, never
    treated as a positive on ambiguous signal (see implementation plan).
    """
    match = SEAL_MARKER_RE.search(raw_text)
    if not match:
        return raw_text, "NONE", False
    return raw_text[: match.start()].rstrip(), match.group(1), True


def strip_code_fence(text: str) -> str:
    stripped = text.strip()
    if not stripped.startswith("```"):
        return stripped
    stripped = CODE_FENCE_OPEN_RE.sub("", stripped, count=1)
    stripped = CODE_FENCE_CLOSE_RE.sub("", stripped, count=1)
    return stripped.strip()


def line_anchor_table_tags(text: str) -> str:
    out_lines: list[str] = []
    for line in text.split("\n"):
        if not TABLE_OPEN_TAG_RE.search(line) and not TABLE_CLOSE_TAG_RE.search(
            line
        ):
            out_lines.append(line)
            continue
        remaining = line
        while remaining:
            open_m = TABLE_OPEN_TAG_RE.search(remaining)
            close_m = TABLE_CLOSE_TAG_RE.search(remaining)
            candidates = [m for m in (open_m, close_m) if m]
            if not candidates:
                out_lines.append(remaining)
                break
            m = min(candidates, key=lambda match: match.start())
            before, tag, after = (
                remaining[: m.start()],
                remaining[m.start() : m.end()],
                remaining[m.end() :],
            )
            if before.strip():
                out_lines.append(before)
            out_lines.append(tag)
            remaining = after
    return "\n".join(out_lines)


def normalize_page_text(raw_text: str) -> NormalizedPage:
    # Fence-strip first: if the model wrapped its whole response (content
    # + trailing seal marker) in a code fence despite being told not to,
    # the marker must still end up at the true end of the string for the
    # anchored regex in extract_seal_marker() to find it.
    no_fence = strip_code_fence(raw_text)
    stripped, seal, valid = extract_seal_marker(no_fence)
    anchored = line_anchor_table_tags(stripped)
    return NormalizedPage(
        text=anchored.strip("\n"), seal=seal, seal_marker_valid=valid
    )


def join_pages(pages: list[str]) -> str:
    return "\n\n".join(pages)
