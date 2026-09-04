"""pypdfium2 render + Bifrost VLM call — a near-verbatim port of
run_vlm_scale_test.py's render_page_b64()/call_vlm()/_safe_error_summary(),
confirmed final production configuration (Gateway: Bifrost OpenAI-compatible
/v1/chat/completions, model SDS-AI/softdream, max_tokens=24000,
temperature=0.0, reasoning_effort="none", true per-page requests).
"""

import base64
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


def get_page_count(pdf_path: str) -> int:
    pdf = pdfium.PdfDocument(pdf_path)
    try:
        return len(pdf)
    finally:
        pdf.close()


def render_page_b64(pdf_path: str, page_index: int) -> str:
    """page_index is 0-indexed, matching pypdfium2's own indexing."""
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
    """Renders the page and runs the bounded (3-attempt) inner retry loop
    against the VLM. Synchronous/blocking — callers run this inside a
    thread-pool executor, never directly on the event loop."""
    image_b64 = render_page_b64(pdf_path, page_index)
    return run_with_inner_retries(
        lambda: call_vlm_once(image_b64, settings), on_attempt_failure
    )
