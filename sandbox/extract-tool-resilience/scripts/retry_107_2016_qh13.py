"""
One-off retry of 107-2016-QH13 (Luật Thuế xuất khẩu, thuế nhập khẩu) with the
line-wrap-rejoin instruction added to PROMPT (see run_vlm_scale_test.py) —
verifying the fix for the "Điều 6 của Luật này." false-positive heading match
documented in docs/monitoring/document-node-parser-edge-cases.md #13.

Writes to a separate outputs/VLM_retry/ directory so the original
outputs/VLM/107-2016-QH13_....txt (and the scale-test checkpoint) are left
untouched for before/after comparison.
"""

import time
from pathlib import Path

import pypdfium2 as pdfium

from run_vlm_scale_test import SAMPLES, SANDBOX, call_vlm, render_page_b64

FILENAME = "107-2016-QH13_luat-thue-xuat-khau-thue-nhap-khau.pdf"
OUT_DIR = SANDBOX / "outputs" / "VLM_retry"
OUT_DIR.mkdir(parents=True, exist_ok=True)
out_path = OUT_DIR / (Path(FILENAME).stem + ".txt")

src = SAMPLES / FILENAME
pdf = pdfium.PdfDocument(str(src))
num_pages = len(pdf)
print(f"{FILENAME}: {num_pages} pages", flush=True)

page_texts = []
t0 = time.perf_counter()
for i in range(num_pages):
    p0 = time.perf_counter()
    img = render_page_b64(pdf, i)
    text = call_vlm([img])
    page_texts.append(text)
    print(f"  page {i+1}/{num_pages} done in {time.perf_counter()-p0:.1f}s ({len(text)} chars)", flush=True)
    # Checkpoint after every page so a crash doesn't lose earlier pages.
    out_path.write_text("\n\n".join(page_texts), encoding="utf-8")

elapsed = time.perf_counter() - t0
full_text = "\n\n".join(page_texts)
out_path.write_text(full_text, encoding="utf-8")
print(f"\nDone: {len(full_text)} chars, {elapsed:.1f}s total -> {out_path}", flush=True)
