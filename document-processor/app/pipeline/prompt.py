"""The validated per-page transcription prompt, ported verbatim from
sandbox/extract-tool-resilience/scripts/run_vlm_scale_test.py (see that
file's own comment for why this is per-page rather than multi-page/chunked),
plus one new addendum: the seal-marker self-report (genuinely new this
phase, not validated anywhere prior — see the implementation plan's
"Genuinely new" section).
"""

PROMPT = (
    "Transcribe this scanned Vietnamese legal document page as plain "
    "text, exactly as if you selected all the text on the page and copied "
    "it. Preserve all Vietnamese diacritics exactly.\n\n"
    "Each distinct logical unit on the page — the issuing body, the "
    "citation number, each Điều/Khoản/Điểm, each ordinary paragraph — "
    "should be its own line in your output. But within one of those units, "
    "join every line back into a single continuous line of text: the "
    "source is printed prose that wraps at the page's right margin, and "
    "that printed line-wrap is a layout artifact, not a real line break. "
    "Do not reproduce it. A sentence that wraps across 2+ printed lines "
    "(including one that happens to start a new printed line with an "
    'inline cross-reference like "Điều 6 của Luật này" or "khoản 2 '
    'Điều 5") must come out as one unbroken output line — only insert a '
    "line break where the source itself starts a new Điều/Khoản/Điểm or a "
    "new paragraph, never where it merely wraps.\n\n"
    "Two specific things to get right, since this page may have either:\n"
    '1. A letterhead with two columns side by side (e.g. "QUỐC HỘI" / '
    'issuing body on the left, "CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM" / '
    "national motto on the right, with the citation number and date-place "
    "line below each). Transcribe each column as its own separate line — "
    "read down the left column first, then down the right column — never "
    "merge text from the left and right columns onto the same output line.\n"
    "2. A printed page number (a bare digit) near the top or bottom "
    "margin. This is a page-layout artifact, not part of the document's "
    "actual text — omit it entirely from your output. Do not let it get "
    "fused onto the start or end of an adjacent line of real content. If "
    "the page's first or last line is a sentence, Khoản, or Điều that's "
    "visibly cut off (continuing from the previous page or onto the next "
    "one), transcribe exactly what's on this page and stop there — don't "
    "try to complete or guess the missing part, and don't insert anything "
    "in its place.\n\n"
    "Do not use any Markdown syntax (no #, no **bold**, no *italic*, no - "
    "or 1. list markers beyond what's already numbered in the source) and "
    "no HTML tags anywhere in the text. Do not apply bold, italic, or "
    "underline formatting even if the source shows it that way.\n\n"
    "The one exception is tables: represent a table with no merged cells "
    "as a plain <table>/<tr>/<td> HTML table, and use colspan/rowspan "
    "attributes for any cell that visually spans multiple rows or "
    "columns. Preserve every row label and cell value exactly. Never use "
    "LaTeX or Markdown table syntax.\n\n"
    "Output only the transcribed content. Do not wrap the output in a "
    "code fence. Do not add any commentary before or after it, and do not "
    "mention the page or page number in your output."
)

# Genuinely new this phase (see implementation plan): a single self-report
# signal for seal-over-content, extending the validated prompt above with
# one final, strict marker line. SIGNATURE_ONLY covers the routine,
# expected case (a seal stamped over the final signer's name/title) —
# only CONTENT triggers the whole-document reject.
SEAL_MARKER_ADDENDUM = (
    "\n\nFinally, after all transcribed content, add exactly one more "
    "line reporting whether an official seal (dấu) stamped on this page "
    "visually overlaps and obscures any text: output `[[SEAL:NONE]]` if no "
    "seal overlaps any text, `[[SEAL:SIGNATURE_ONLY]]` if a seal overlaps "
    "only a signature / signer's name / signer's title (the routine, "
    "expected case in a document's final signer block), or "
    "`[[SEAL:CONTENT]]` if a seal visually overlaps and obscures any of "
    "the document's substantive content — a Điều/Khoản/Điểm, a table "
    "cell, or any text beyond a bare signature/title. This must be the "
    "very last line of your output, in exactly this `[[SEAL:...]]` form "
    "with one of the three literal values above, and nothing after it."
)

FULL_PROMPT = PROMPT + SEAL_MARKER_ADDENDUM
