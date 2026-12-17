import fakeredis
import pytest

from app.jobs.store import JobStore


@pytest.fixture
async def store():
    redis_client = fakeredis.aioredis.FakeRedis(decode_responses=True)
    job_store = JobStore(redis_client, ttl_seconds=3600)
    yield job_store
    await redis_client.aclose()


async def test_create_and_get_job(store):
    await store.create_job("job1", "hash1", "12/2024/QH15", "Luật Test", "https://x", ["a.pdf"])
    job = await store.get_job("job1")
    assert job["status"] == "pending"
    assert job["content_hash"] == "hash1"
    assert job["citation"] == "12/2024/QH15"
    assert job["filenames"] == ["a.pdf"]


async def test_get_missing_job_returns_none(store):
    assert await store.get_job("does-not-exist") is None


async def test_page_checkpoint_lifecycle(store):
    await store.init_pages_if_missing("hash1", 3)
    page = await store.get_page("hash1", 1)
    assert page["status"] == "pending"

    await store.set_page("hash1", 1, status="done", text="Điều 1...", method="vlm", seal="NONE")
    page = await store.get_page("hash1", 1)
    assert page["status"] == "done"
    assert page["text"] == "Điều 1..."
    assert page["seal"] == "NONE"

    all_pages = await store.get_all_pages("hash1", 3)
    assert set(all_pages.keys()) == {1, 2, 3}
    assert all_pages[1]["status"] == "done"
    assert all_pages[2]["status"] == "pending"


async def test_init_pages_is_idempotent_and_never_overwrites_done(store):
    await store.init_pages_if_missing("hash2", 2)
    await store.set_page("hash2", 1, status="done", text="already done")
    # A resubmission of the same bytes re-runs init_pages_if_missing —
    # this must not clobber the already-completed page.
    await store.init_pages_if_missing("hash2", 2)
    page = await store.get_page("hash2", 1)
    assert page["status"] == "done"
    assert page["text"] == "already done"


async def test_finalize_stores_full_text_and_refreshes_ttl(store):
    await store.create_job("job2", "hash2", "c", "t", "u", ["a.pdf"])
    await store.update_job("job2", status="ok", full_text="toàn văn bản", extraction_method="vlm")
    job = await store.get_job("job2")
    assert job["status"] == "ok"
    assert job["full_text"] == "toàn văn bản"
    assert job["extraction_method"] == "vlm"
    ttl = await store.redis.ttl("docproc:job:job2")
    assert ttl > 0


async def test_rejected_job_has_no_content_hash(store):
    await store.create_job(
        "job3", "", "c", "t", "u", ["a.docx"], status="rejected", reason="DOCX không được hỗ trợ"
    )
    job = await store.get_job("job3")
    assert job["status"] == "rejected"
    assert job["content_hash"] is None
    assert job["reason"] == "DOCX không được hỗ trợ"


async def test_find_resumable_jobs_only_returns_non_terminal(store):
    await store.create_job("pending-job", "h1", "c", "t", "u", [])
    await store.create_job("done-job", "h2", "c", "t", "u", [])
    await store.update_job("done-job", status="ok")
    resumable = await store.find_resumable_jobs()
    assert "pending-job" in resumable
    assert "done-job" not in resumable


async def test_sweep_stalled_pages_unconditional_reset(store):
    await store.init_pages_if_missing("hash3", 2)
    await store.set_page("hash3", 1, status="processing")
    count = await store.sweep_stalled_pages(threshold_seconds=None)
    assert count == 1
    page = await store.get_page("hash3", 1)
    assert page["status"] == "pending"


async def test_sweep_stalled_pages_respects_threshold(store):
    await store.init_pages_if_missing("hash4", 1)
    await store.set_page("hash4", 1, status="processing")
    # Freshly set — well under any real threshold — must not be reset.
    count = await store.sweep_stalled_pages(threshold_seconds=9999)
    assert count == 0
    page = await store.get_page("hash4", 1)
    assert page["status"] == "processing"


async def test_key_prefix_isolated_from_bullmq(store):
    await store.create_job("job4", "hash5", "c", "t", "u", [])
    keys = [k async for k in store.redis.scan_iter(match="*")]
    assert all(not k.startswith("bull:") for k in keys)
    assert any(k.startswith("docproc:job:") for k in keys)
