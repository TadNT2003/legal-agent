from app.pipeline import retry


def test_success_on_first_attempt():
    result = retry.run_with_inner_retries(lambda: "ok text")
    assert result.success
    assert result.text == "ok text"


def test_success_after_retries(monkeypatch):
    monkeypatch.setattr(retry.time, "sleep", lambda s: None)
    calls = {"n": 0}

    def flaky():
        calls["n"] += 1
        if calls["n"] < 3:
            raise RuntimeError("transient boom")
        return "recovered"

    result = retry.run_with_inner_retries(flaky)
    assert result.success
    assert result.text == "recovered"
    assert calls["n"] == 3


def test_all_attempts_fail_returns_bounded_summary(monkeypatch):
    monkeypatch.setattr(retry.time, "sleep", lambda s: None)
    attempts = []

    def always_fail():
        raise RuntimeError("boom" * 200)

    result = retry.run_with_inner_retries(
        always_fail, on_attempt_failure=lambda attempt, summary: attempts.append(attempt)
    )
    assert not result.success
    assert attempts == [1, 2, 3]
    assert len(result.error_summary) <= retry.ERROR_SUMMARY_LIMIT + 20


def test_backoff_sleeps_between_attempts_only(monkeypatch):
    sleeps = []
    monkeypatch.setattr(retry.time, "sleep", lambda s: sleeps.append(s))

    def always_fail():
        raise RuntimeError("boom")

    retry.run_with_inner_retries(always_fail)
    assert sleeps == [5, 10]


def test_error_summary_bounded_even_for_huge_exception():
    err = RuntimeError("x" * 100_000)
    summary = retry.safe_error_summary(err)
    assert len(summary) <= retry.ERROR_SUMMARY_LIMIT + 20


def test_round_delay_seconds():
    class FakeSettings:
        round2_delay_seconds = 300
        round3_delay_seconds = 1200

    settings = FakeSettings()
    assert retry.round_delay_seconds(1, settings) == 0
    assert retry.round_delay_seconds(2, settings) == 300
    assert retry.round_delay_seconds(3, settings) == 1200
