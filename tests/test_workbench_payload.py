import app as server


def test_workbench_client_payload_omits_only_large_audit_bars():
    source = {
        "leaders": {
            "items": [{
                "market": "KR",
                "code": "005930",
                "score": 88,
                "audit_input": {
                    "bars": [["2026-12-16", 1, 2, 1, 2, 100]],
                    "evidence": {"earnings_at": "2026-12-20T00:00:00Z"},
                    "context": {"rs_scope": "sample"},
                },
            }]
        },
        "other": {"bars": [1, 2, 3]},
    }

    client_payload = server._workbench_client_payload(source)
    audit = client_payload["leaders"]["items"][0]["audit_input"]

    assert "bars" not in audit
    assert audit["evidence"] == source["leaders"]["items"][0]["audit_input"]["evidence"]
    assert audit["context"] == {"rs_scope": "sample"}
    assert client_payload["leaders"]["items"][0]["score"] == 88
    assert client_payload["other"]["bars"] == [1, 2, 3]
    # The server-side audit remains intact for replay and on-demand export.
    assert source["leaders"]["items"][0]["audit_input"]["bars"]


def test_leader_audit_endpoint_returns_full_server_side_bars(monkeypatch):
    monkeypatch.setattr(server, "APP_PIN", "")
    row = {
        "audit_input": {
            "code": "005930",
            "market": "KR",
            "bars": [["2026-12-16", 1, 2, 1, 2, 100]],
        },
        "input_sha256": "audit-hash",
    }
    monkeypatch.setitem(server._last_leader, "KR:005930", row)

    response = server.app.test_client().get("/api/leader-audit/KR/005930")

    assert response.status_code == 200
    payload = response.get_json()
    assert payload["ok"] is True
    assert payload["audit_input"]["bars"] == row["audit_input"]["bars"]
    assert payload["input_sha256"] == "audit-hash"
