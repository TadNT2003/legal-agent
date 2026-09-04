from app.pipeline import normalize


def test_seal_marker_none():
    text = "Điều 1. Nội dung văn bản.\n[[SEAL:NONE]]"
    stripped, seal, valid = normalize.extract_seal_marker(text)
    assert seal == "NONE"
    assert valid is True
    assert "[[SEAL" not in stripped


def test_seal_marker_signature_only():
    text = "Điều 1. Nội dung.\n[[SEAL:SIGNATURE_ONLY]]"
    stripped, seal, valid = normalize.extract_seal_marker(text)
    assert seal == "SIGNATURE_ONLY"
    assert valid is True
    assert "[[SEAL" not in stripped


def test_seal_marker_content():
    text = "Điều 1. Nội dung.\n[[SEAL:CONTENT]]"
    _, seal, valid = normalize.extract_seal_marker(text)
    assert seal == "CONTENT"
    assert valid is True


def test_seal_marker_missing_defaults_to_none_and_flags_invalid():
    text = "Điều 1. Nội dung không có marker nào cả."
    stripped, seal, valid = normalize.extract_seal_marker(text)
    assert seal == "NONE"
    assert valid is False
    assert stripped == text


def test_seal_marker_malformed_defaults_to_none_and_flags_invalid():
    text = "Điều 1. Nội dung.\n[[SEAL:MAYBE]]"
    stripped, seal, valid = normalize.extract_seal_marker(text)
    assert seal == "NONE"
    assert valid is False
    # a malformed marker is never silently swallowed/stripped
    assert "[[SEAL:MAYBE]]" in stripped


def test_code_fence_stripped():
    text = "```\nĐiều 1. Nội dung\n```"
    assert normalize.strip_code_fence(text) == "Điều 1. Nội dung"


def test_code_fence_with_language_tag_stripped():
    text = "```text\nĐiều 1. Nội dung\n```"
    assert normalize.strip_code_fence(text) == "Điều 1. Nội dung"


def test_no_code_fence_passthrough():
    text = "Điều 1. Nội dung không có code fence."
    assert normalize.strip_code_fence(text) == text


def test_table_open_tag_forced_onto_own_line():
    text = "Xem bảng sau <table><tr><td>a</td></tr></table> hết."
    fixed = normalize.line_anchor_table_tags(text)
    lines = fixed.split("\n")
    table_line = next(l for l in lines if l.strip().lower().startswith("<table"))
    assert table_line.strip().lower().startswith("<table")


def test_table_close_tag_forced_onto_own_line():
    text = "Xem bảng sau <table><tr><td>a</td></tr></table> hết."
    fixed = normalize.line_anchor_table_tags(text)
    lines = fixed.split("\n")
    close_line = next(l for l in lines if "</table>" in l.lower())
    assert close_line.strip().lower() == "</table>"


def test_already_line_anchored_table_untouched():
    text = "Điều 1.\n<table>\n<tr><td>a</td></tr>\n</table>\nHết."
    fixed = normalize.line_anchor_table_tags(text)
    assert fixed == text


def test_normalize_page_text_full_pipeline():
    raw = (
        "```\nĐiều 1. Xem bảng <table><tr><td>a</td></tr></table> dưới đây.\n"
        "[[SEAL:SIGNATURE_ONLY]]\n```"
    )
    result = normalize.normalize_page_text(raw)
    assert result.seal == "SIGNATURE_ONLY"
    assert result.seal_marker_valid is True
    assert "```" not in result.text
    assert "[[SEAL" not in result.text
    assert "<table" in result.text.lower()


def test_join_pages():
    assert normalize.join_pages(["trang một", "trang hai"]) == "trang một\n\ntrang hai"
