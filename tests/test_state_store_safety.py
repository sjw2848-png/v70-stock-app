import json

import pytest

from state_store import StateStore, StorageUnavailable


def test_database_read_failure_never_falls_back_to_stale_local_file(tmp_path, monkeypatch):
    path = tmp_path / "portfolio.json"
    original = {"owner": {"rows": [{"query": "LOCAL-ONLY"}]}}
    path.write_text(json.dumps(original), encoding="utf-8")
    store = StateStore(str(tmp_path), "postgresql://unavailable.invalid/stock")

    def fail_read(_key):
        raise RuntimeError("database unavailable")

    monkeypatch.setattr(store, "_db_read", fail_read)

    with pytest.raises(StorageUnavailable):
        store.read("portfolios", str(path))

    # A failed authoritative DB read must not silently return an empty or stale snapshot.
    assert json.loads(path.read_text(encoding="utf-8")) == original


def test_empty_database_imports_legacy_file_once(tmp_path, monkeypatch):
    path = tmp_path / "accounts.json"
    legacy = {"demo": {"password_hash": "hash", "sessions": []}}
    path.write_text(json.dumps(legacy), encoding="utf-8")
    store = StateStore(str(tmp_path), "postgresql://test.invalid/stock")
    writes = []

    monkeypatch.setattr(store, "_db_read", lambda _key: None)
    monkeypatch.setattr(store, "_db_write", lambda key, value: writes.append((key, value)))

    assert store.read("accounts", str(path)) == legacy
    assert writes == [("accounts", legacy)]


def test_database_write_failure_is_not_hidden_by_local_mirror(tmp_path, monkeypatch):
    path = tmp_path / "portfolio.json"
    store = StateStore(str(tmp_path), "postgresql://unavailable.invalid/stock")

    def fail_write(_key, _value):
        raise RuntimeError("database write failed")

    mirrored = []
    monkeypatch.setattr(store, "_db_write", fail_write)
    monkeypatch.setattr(
        store,
        "_file_write_atomic",
        lambda file_path, value, backup_path=None: mirrored.append((file_path, value)),
    )

    with pytest.raises(OSError, match="PostgreSQL 저장 실패"):
        store.write("portfolios", {"owner": {"rows": []}}, str(path))

    # Local mirror may be written for recovery, but it cannot make a failed DB write look successful.
    assert len(mirrored) == 1
