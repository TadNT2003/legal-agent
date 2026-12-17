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
# expected case (a seal stamped over the final signer/certification
# block) — only CONTENT triggers the whole-document reject.
#
# Revision 1 (see docs/monitoring/document-processor-flagged-documents.md
# §1): 14/2017/QH14 page 55's seal overlapped only a two-line signer title
# ("KT. CHỦ NHIỆM VĂN PHÒNG CHỦ TỊCH NƯỚC" / "PHÓ CHỦ NHIỆM THƯỜNG TRỰC")
# plus the signature stroke — confirmed visually and by the model's own
# (correct, complete) transcription of that same text — yet the model
# still self-reported CONTENT, deterministically (reproduced identically
# 3x at temperature=0.0). The original wording's "a bare signature/title"
# phrasing for the SIGNATURE_ONLY case likely read as "a single short
# line only" to the model, so a multi-line title plus surrounding
# certification text (office name, "SAO Y BẢN CHÍNH", date/place line)
# tipped it into CONTENT. Fix: explicitly extended SIGNATURE_ONLY to the
# whole final signer/certification block regardless of line count, and
# narrowed CONTENT to specifically Điều/Khoản/Điểm text or a table cell.
#
# Revision 2 (see docs/monitoring/document-processor-flagged-documents.md
# §2): re-running the corrected prompt against a wider sample surfaced a
# second, mechanistically different false-positive pattern —
# 176/2025/QH15 page 1 and 01/2026/QH16 page 15 both self-reported CONTENT
# for a faint, partial seal impression positioned near a heading
# ("QUYẾT NGHỊ:" / "Chương IV") whose own ink, confirmed by direct visual
# inspection at high zoom, never actually crosses a single letterform —
# there's clear whitespace between the mark and the text the whole time.
# The (correct, complete) transcription confirmed nothing was obscured
# either time. So Revision 1's overlap-based CONTENT/SIGNATURE_ONLY
# distinction wasn't the problem here — the model was triggering on mere
# *proximity* of a seal-shaped mark to text, without checking whether its
# ink actually touches any letter. Fix: added an explicit first decision
# gate on ink-overlap itself (not just which text is overlapped), with a
# tie-break toward NONE on that specific question — proximity/faintness
# without confirmed overlap must not read as CONTENT just because the
# mark happens to sit next to a heading.
SEAL_MARKER_ADDENDUM = (
    "\n\nFinally, after all transcribed content, add exactly one more "
    "line reporting whether an official seal (dấu) stamped on this page "
    "visually overlaps and obscures any text. First check whether any "
    "seal's own ink actually crosses over and obscures a letterform — "
    "a seal (or a faint/partial seal impression) that merely sits near, "
    "next to, or underneath a heading or line of text, with its ink "
    "never actually touching any letter, does NOT count as overlapping "
    "that text, no matter how close it is — proximity is not overlap. "
    "If you cannot point to a specific letter whose shape is genuinely "
    "broken up by a seal's ink, or if you are genuinely unsure whether "
    "it actually touches any letter, output `[[SEAL:NONE]]`.\n"
    "Only once you've confirmed a seal's ink does cross over and "
    "obscure specific letters: output `[[SEAL:SIGNATURE_ONLY]]` if every "
    "letter it touches belongs to the document's final "
    "signer/certification block — the signer's name, their "
    "title/position line(s) (including a multi-line title split across "
    'two or more lines, e.g. "KT. CHỦ NHIỆM ..." / "PHÓ CHỦ NHIỆM ..."), '
    'the signature stroke itself, or certification text in that same '
    'block (e.g. "SAO Y BẢN CHÍNH", the certifying office\'s name, or '
    "the certification date/place line) — this whole block is the "
    "routine, expected case and still counts as SIGNATURE_ONLY even when "
    "the seal crosses several of these lines at once, not only a single "
    "bare name. Output `[[SEAL:CONTENT]]` only if a seal's ink crosses "
    "over and obscures actual normative legal text outside that final "
    "signer/certification block — part of a Điều/Khoản/Điểm's own "
    "numbering or body text, or a table cell — such that a specific "
    "letter, digit, or figure there is genuinely harder to read because "
    "of it. If you are genuinely unsure whether the overlapped text "
    "belongs to the signer/certification block or to substantive legal "
    "content (but you're sure some letter there is touched), output "
    "`[[SEAL:SIGNATURE_ONLY]]`. This must be the very last line of your "
    "output, in exactly this `[[SEAL:...]]` form with one of the three "
    "literal values above, and nothing after it."
)

FULL_PROMPT = PROMPT + SEAL_MARKER_ADDENDUM
