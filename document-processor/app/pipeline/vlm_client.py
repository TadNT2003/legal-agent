"""pypdfium2 render + Bifrost VLM call — a near-verbatim port of
run_vlm_scale_test.py's render_page_b64()/call_vlm()/_safe_error_summary(),
confirmed final production configuration (Gateway: Bifrost OpenAI-compatible
/v1/chat/completions, model SDS-AI/softdream, max_tokens=24000,
temperature=0.0, reasoning_effort="none", true per-page requests).
"""

import base64
import threading
from io import BytesIO

import pypdfium2 as pdfium
import requests

from .prompt import FULL_PROMPT
from .retry import AttemptResult, run_with_inner_retries

# The gateway enforces its own hard 300s timeout regardless of client
# settings (see implementation plan); the client-side timeout is kept at
# the harness's own validated value (600s) so a slow-but-legitimate
# response is never cut off client-side before the gateway's own ceiling
# would have fired first.
REQUEST_TIMEOUT_SECONDS = 600
RENDER_SCALE = 2.0

# PDFium's own global library state is not safe for unsynchronized
# concurrent access from multiple threads — confirmed live: two threads
# each opening their own independent pdfium.PdfDocument() (even against
# the same already-known-valid file, proven to open and render cleanly
# 100% of the time when done sequentially) intermittently corrupt each
# other, raising PdfiumError ("Failed to load document" / "Failed to load
# page") on a file that isn't actually broken. This is a real limitation
# of the underlying library, not a bug in any specific PDF — every pdfium
# call in this process (get_page_count, render_page_b64) must go through
# this one lock. The VLM HTTP call is deliberately outside it: rendering
# is the fast part (sub-second), the network call is the slow part
# (30-50s), so serializing only the render step costs little of the
# concurrency STAGE_B_MAX_CONCURRENT_VLM is meant to provide.
_PDFIUM_LOCK = threading.Lock()


def get_page_count(pdf_path: str) -> int:
    with _PDFIUM_LOCK:
        pdf = pdfium.PdfDocument(pdf_path)
        try:
            return len(pdf)
        finally:
            pdf.close()


def render_page_b64(pdf_path: str, page_index: int) -> str:
    """page_index is 0-indexed, matching pypdfium2's own indexing."""
    with _PDFIUM_LOCK:
        pdf = pdfium.PdfDocument(pdf_path)
        try:
            page = pdf[page_index]
            bitmap = page.render(scale=RENDER_SCALE)
            pil_image = bitmap.to_pil().convert("RGB")
            buf = BytesIO()
            pil_image.save(buf, format="PNG")
            page.close()
            return base64.b64encode(buf.getvalue()).decode("utf-8")
        finally:
            pdf.close()


def _safe_error_summary_body(body: dict, limit: int = 300) -> str:
    err = body.get("error")
    if isinstance(err, dict):
        summary = f"{err.get('type', '?')}: {err.get('message', '?')}"
    else:
        summary = (
            f"{type(err).__name__ if err is not None else 'unknown'} "
            f"(keys: {list(body.keys())})"
        )
    return summary[:limit]


def call_vlm_once(image_b64: str, settings) -> str:
    payload = {
        "model": settings.vlm_model,
        "max_tokens": 24000,
        "temperature": 0.0,
        "reasoning_effort": "none",
        "messages": [
            {
                "role": "user",
                "content": [
                    {
                        "type": "image_url",
                        "image_url": {"url": f"data:image/png;base64,{image_b64}"},
                    },
                    {"type": "text", "text": FULL_PROMPT},
                ],
            }
        ],
    }
    response = requests.post(
        f"{settings.vlm_base_url}/chat/completions",
        headers={
            "Authorization": f"Bearer {settings.vlm_api_key}",
            "Content-Type": "application/json",
        },
        json=payload,
        timeout=REQUEST_TIMEOUT_SECONDS,
    )
    body = response.json()
    if "choices" not in body:
        raise RuntimeError(_safe_error_summary_body(body))
    return body["choices"][0]["message"].get("content") or ""


def extract_page_text(
    pdf_path: str,
    page_index: int,
    settings,
    on_attempt_failure=None,
) -> AttemptResult:
    """Runs the bounded (3-attempt) inner retry loop against render+VLM as
    one unit — a render failure gets exactly the same 5s/10s-backoff retry
    treatment as a VLM failure, not a separate code path. This also means a
    transient render error can no longer escape retry.py's try/except and
    crash the whole job (see _PDFIUM_LOCK's comment): it's just another
    attempt failure, handled as one, retried like the round-based retry
    ladder already handles any other page failure. Synchronous/blocking —
    callers run this inside a thread-pool executor, never directly on the
    event loop."""

    def attempt() -> str:
        image_b64 = render_page_b64(pdf_path, page_index)
        return call_vlm_once(image_b64, settings)

    return run_with_inner_retries(attempt, on_attempt_failure)
