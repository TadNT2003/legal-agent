"""Integration test against real sample PDFs already in the repo (no new
fixtures) — see the implementation plan's Verification section. Marked
`integration` and excluded by default (pytest.ini): this hits the real VLM
gateway, costs real inference, and can take many minutes for the
multi-page regression baseline. Run explicitly with:

    pytest tests/integration -m integration -v

Requires: real VLM_BASE_URL/VLM_API_KEY/VLM_MODEL (document-processor/.env), a Redis
reachable at REDIS_URL (defaults to redis://localhost:6379/1 — `docker
compose up -d redis` from the repo root), and Node (for the parser
harness, which also runs `npm run build` in server/ once per session).
"""

import json
import os
import subprocess
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings

REPO_ROOT = Path(__file__).resolve().parents[3]
SANDBOX = REPO_ROOT / "sandbox" / "extract-tool-resilience"
ONE_PAGE_SAMPLE = (
    SANDBOX
    / "samples"
    / "pdf-inspector"
    / "22-2012-QH13_ve-viec-bai-nhiem-dai-bieu-quoc-hoi-dang-thi-hoang-yen-dai-bieu-quoc-hoi-khoa-xi.pdf"
)
REGRESSION_SAMPLE = (
    SANDBOX
    / "samples"
    / "docling"
    / "107-2016-QH13_luat-thue-xuat-khau-thue-nhap-khau.pdf"
)

# document-node-parser-edge-cases.md #13 — a completely ordinary sentence
# whose printed line-wrap used to get misread as a duplicate "Điều 6"
# heading. Must survive as one unbroken line in document-processor's output.
KNOWN_CROSS_REFERENCE_SENTENCE = "khoản 1 Điều 5 và khoản 1 Điều 6 của Luật này"


@pytest.fixture(scope="session")
def document_processor_env(tmp_path_factory):
    scratch = tmp_path_factory.mktemp("document-processor-integration")
    overrides = {
        "DOCUMENT_PROCESSOR_STORAGE_DIR": str(scratch / "uploads"),
        "DOCUMENT_PROCESSOR_LOG_DIR": str(scratch / "log"),
        "REDIS_URL": os.environ.get("DOCUMENT_PROCESSOR_TEST_REDIS_URL", "redis://localhost:6379/1"),
    }
    previous = {k: os.environ.get(k) for k in overrides}
    os.environ.update(overrides)
    get_settings.cache_clear()
    try:
        yield scratch
    finally:
        for k, v in previous.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        get_settings.cache_clear()


@pytest.fixture(scope="session")
def client(document_processor_env):
    from app.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture(scope="session")
def built_parser():
    server_dir = REPO_ROOT / "server"
    subprocess.run(["npm", "run", "build"], cwd=server_dir, check=True, shell=True)
    parser_path = server_dir / "dist" / "src" / "crawl" / "document-node.parser.js"
    assert parser_path.exists(), f"expected compiled parser at {parser_path}"
    return parser_path


def _submit_and_poll(client: TestClient, pdf_path: Path, timeout_seconds: int) -> dict:
    with open(pdf_path, "rb") as f:
        response = client.post(
            "/extract",
            data={
                "citation": "STAGE-B-INTEGRATION-TEST",
                "title": pdf_path.stem,
                "sourceUrl": f"https://example.test/{pdf_path.name}",
            },
            files=[("files", (pdf_path.name, f, None))],
        )
    assert response.status_code == 200, response.text
    job_id = response.json()["jobId"]

    deadline = time.time() + timeout_seconds
    while time.time() < deadline:
        status_response = client.get(f"/extract/{job_id}")
        assert status_response.status_code == 200
        body = status_response.json()
        if body["status"] in ("ok", "rejected", "error"):
            return body
        time.sleep(5)
    raise TimeoutError(f"job {job_id} did not reach a terminal status within {timeout_seconds}s")


def _run_node_parser(node_script: Path, full_text_file: Path) -> dict:
    result = subprocess.run(
        ["node", str(node_script), str(full_text_file)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(result.stdout.strip().splitlines()[-1])


@pytest.mark.integration
def test_one_page_scanned_document_extracts_ok(client):
    assert ONE_PAGE_SAMPLE.exists(), f"missing sample: {ONE_PAGE_SAMPLE}"
    result = _submit_and_poll(client, ONE_PAGE_SAMPLE, timeout_seconds=300)
    assert result["status"] == "ok", result
    assert result["fullText"]
    assert result["extractionMethod"] == "vlm"
    assert len(result["pageProvenance"]) == 1


@pytest.mark.integration
def test_regression_baseline_107_2016_qh13_recovers_structure(client, built_parser, tmp_path):
    assert REGRESSION_SAMPLE.exists(), f"missing sample: {REGRESSION_SAMPLE}"
    result = _submit_and_poll(client, REGRESSION_SAMPLE, timeout_seconds=1800)
    assert result["status"] == "ok", result
    full_text = result["fullText"]
    assert full_text

    assert KNOWN_CROSS_REFERENCE_SENTENCE in full_text, (
        "known cross-reference sentence was split across a line boundary — "
        "see docs/monitoring/document-node-parser-edge-cases.md #13"
    )

    full_text_file = tmp_path / "full_text.txt"
    full_text_file.write_text(full_text, encoding="utf-8")
    stats = _run_node_parser(Path(__file__).parent / "run_parser.js", full_text_file)

    assert stats["dieuCount"] == 22, stats
    assert stats["chuongCount"] == 5, stats
