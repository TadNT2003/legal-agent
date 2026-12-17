"""Format gate — magic-byte sniffing, never the filename extension or the
(absent) multipart Content-Type (document-download.service.ts builds the
Blob from a raw buffer with no MIME type). The filename is only used to
make the reject *reason* message specific.

Scoped to PDF-only this phase (see implementation plan): DOCX/DOC/RTF are
all rejected exactly the same way. Any one non-PDF file in a multi-file
submission rejects the whole job — same all-or-nothing reasoning as the
seal gate.
"""

from dataclasses import dataclass

PDF_MAGIC = b"%PDF-"
DOCX_MAGIC = b"PK\x03\x04"  # DOCX is a ZIP/OOXML container
DOC_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"  # legacy OLE2 binary


@dataclass
class FormatCheckResult:
    ok: bool
    reason: str | None = None


def _extension(filename: str) -> str:
    if "." not in filename:
        return ""
    return filename.rsplit(".", 1)[-1].lower()


def _sniff_kind(filename: str, content: bytes) -> str:
    """Returns 'PDF', 'DOCX', 'DOC', 'RTF', or 'unknown'."""
    if content.startswith(PDF_MAGIC):
        return "PDF"
    if content.startswith(DOCX_MAGIC):
        return "DOCX"
    if content.startswith(DOC_MAGIC):
        return "DOC"
    if content.lstrip()[:5] == b"{\\rtf":
        return "RTF"
    # Magic bytes inconclusive (e.g. a truncated/empty upload) — fall back
    # to the extension only for building a specific reject reason, never
    # to decide acceptance.
    ext_label = {"docx": "DOCX", "doc": "DOC", "rtf": "RTF"}.get(
        _extension(filename)
    )
    return ext_label or "unknown"


def check_file(filename: str, content: bytes) -> FormatCheckResult:
    kind = _sniff_kind(filename, content)
    if kind == "PDF":
        return FormatCheckResult(ok=True)
    if kind in ("DOCX", "DOC", "RTF"):
        reason = f'"{filename}": {kind} không được hỗ trợ ở giai đoạn hiện tại'
    else:
        reason = f'"{filename}": không phải PDF hợp lệ'
    return FormatCheckResult(ok=False, reason=reason)


def check_files(files: list[tuple[str, bytes]]) -> FormatCheckResult:
    for filename, content in files:
        result = check_file(filename, content)
        if not result.ok:
            return result
    return FormatCheckResult(ok=True)
