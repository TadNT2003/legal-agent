from app.pipeline import format_check


def test_valid_pdf_passes():
    result = format_check.check_files([("doc.pdf", b"%PDF-1.4\n%\xe2\xe3\xcf\xd3")])
    assert result.ok
    assert result.reason is None


def test_docx_rejected_by_magic_bytes_even_with_pdf_extension():
    # magic-byte sniff wins over the filename extension, per the format gate contract.
    content = b"PK\x03\x04" + b"\x00" * 20
    result = format_check.check_files([("looks-like.pdf", content)])
    assert not result.ok
    assert "DOCX" in result.reason


def test_docx_rejected_with_specific_reason():
    result = format_check.check_files([("doc.docx", b"PK\x03\x04" + b"\x00" * 20)])
    assert not result.ok
    assert "DOCX" in result.reason
    assert "không được hỗ trợ" in result.reason


def test_doc_rejected_with_specific_reason():
    content = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\x00" * 20
    result = format_check.check_files([("doc.doc", content)])
    assert not result.ok
    assert "DOC" in result.reason


def test_rtf_rejected_same_as_docx():
    result = format_check.check_files([("doc.rtf", b"{\\rtf1\\ansi\\deff0")])
    assert not result.ok
    assert "RTF" in result.reason


def test_unknown_format_gets_generic_reason():
    result = format_check.check_files([("doc.xyz", b"garbage-bytes-here")])
    assert not result.ok
    assert "PDF" in result.reason
    assert "DOCX" not in result.reason


def test_all_or_nothing_multi_file_rejects_whole_job():
    files = [
        ("a.pdf", b"%PDF-1.4"),
        ("b.docx", b"PK\x03\x04" + b"\x00" * 10),
    ]
    result = format_check.check_files(files)
    assert not result.ok
    assert "b.docx" in result.reason


def test_all_pdf_multi_file_passes():
    files = [("a.pdf", b"%PDF-1.7"), ("b.pdf", b"%PDF-1.4")]
    result = format_check.check_files(files)
    assert result.ok
