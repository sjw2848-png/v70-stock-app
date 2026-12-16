import pandas as pd
import etf_discovery


def test_etf_rank_uses_relative_momentum_and_marks_history_date(monkeypatch):
    idx = pd.bdate_range("2025-01-01", periods=220)
    close = pd.Series(range(100, 320), index=idx, dtype=float)
    frame = pd.DataFrame({"Close": close})
    monkeypatch.setattr(etf_discovery.engine, "_load_price", lambda code, market: frame)
    result = etf_discovery._rank_one({
        "code": "069500", "name": "KODEX 200", "market": "KR",
        "currency": "KRW", "universe_source": "test"
    })
    assert result["status"] == "ranked"
    assert result["score"] is not None
    assert result["return_20d_pct"] > 0
    assert result["price_as_of"] == idx[-1].isoformat()
    assert "수익확률" in result["score_note"]


def test_etf_rank_does_not_invent_score_for_short_history(monkeypatch):
    idx = pd.bdate_range("2025-01-01", periods=30)
    frame = pd.DataFrame({"Close": range(100, 130)}, index=idx)
    monkeypatch.setattr(etf_discovery.engine, "_load_price", lambda code, market: frame)
    result = etf_discovery._rank_one({
        "code": "TEST", "name": "Test ETF", "market": "US", "currency": "USD"
    })
    assert result["status"] == "insufficient_history"
    assert result["score"] is None
