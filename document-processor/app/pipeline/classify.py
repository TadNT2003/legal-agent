"""pdf_inspector metadata — descriptive only, never a behavior branch (see
the resolved "page routing" fork in the implementation plan: VLM processes
every accepted page unconditionally). Confirmed 100% reliable at flagging
which pages need OCR, but its own markdown/table output is confirmed
unreliable on this corpus — never use r.markdown for anything.

Wrapped so any exception here is logged and ignored, never fatal — this
is observability, not on the critical extraction path.
"""

import logging

logger = logging.getLogger(__name__)

try:
    import pdf_inspector
except ImportError:  # pragma: no cover - optional at runtime, never fatal
    pdf_inspector = None


def classify_metadata(pdf_path: str) -> dict | None:
    if pdf_inspector is None:
        logger.warning(
            "pdf_inspector not installed; skipping classify metadata for %s",
            pdf_path,
        )
        return None
    try:
        result = pdf_inspector.process_pdf(pdf_path)
        return {
            "page_count": result.page_count,
            "pages_needing_ocr": list(result.pages_needing_ocr or []),
            "is_complex_layout": result.is_complex_layout,
        }
    except Exception as exc:  # noqa: BLE001 - never fatal, see module docstring
        logger.warning("pdf_inspector.process_pdf failed for %s: %s", pdf_path, exc)
        return None
