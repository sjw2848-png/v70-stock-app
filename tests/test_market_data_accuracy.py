from datetime import datetime
import numpy as np
import pandas as pd
import market_data_quality as mdq


def bars(end, n=30, provider="Yahoo Finance", adj=True):
    ix = pd.bdate_range(end=end, periods=n)
    c = np.linspace(80, 110, n)
    d = pd.DataFrame({"Open": c*.995, "High": c*1.01, "Low": c*.99,
                      "Close": c, "Volume": np.full(n, 100000.0)}, index=ix)
    if adj:
        d["Adj Close"] = c * np.linspace(.95, 1.0, n)
    d.attrs.update(provider=provider, symbol="TEST", fetched_at="2026-12-16T00:00:00+00:00")
    return d


def test_kr_preopen_expects_previous_completed_session():
    now = datetime.fromisoformat("2026-12-16T08:53:00+09:00")
    assert mdq.expected_last_completed_session("KR", now) == "2026-12-15"
    _, q = mdq.prepare_daily_frame(bars("2026-12-15"), "KR", now)
    assert q["daily_fresh"] is True
    assert q["last_bar_date"] == "2026-12-15"
    assert q["adjustment_verified"] is True


def test_stale_kr_daily_bar_is_not_fresh():
    now = datetime.fromisoformat("2026-12-16T08:53:00+09:00")
    _, q = mdq.prepare_daily_frame(bars("2026-12-14"), "KR", now)
    assert q["status"] == "stale_daily"
    assert q["daily_fresh"] is False
    assert q["stale_sessions"] == 1


def test_current_intraday_daily_bar_is_dropped_before_indicator_calculation():
    now = datetime.fromisoformat("2026-12-16T10:05:00+09:00")
    frame = bars("2026-12-16")
    out, q = mdq.prepare_daily_frame(frame, "KR", now)
    assert q["partial_bar_dropped"] is True
    assert q["daily_fresh"] is True
    assert q["last_bar_date"] == "2026-12-15"
    assert str(out.index[-1].date()) == "2026-12-15"


def test_us_afterhours_expects_today_completed_daily_bar():
    now = datetime.fromisoformat("2026-12-15T18:53:00-05:00")
    assert mdq.expected_last_completed_session("US", now) == "2026-12-15"
    _, q = mdq.prepare_daily_frame(bars("2026-12-15"), "US", now)
    assert q["daily_fresh"] is True


def test_us_premarket_expects_previous_session():
    now = datetime.fromisoformat("2026-12-16T08:00:00-05:00")
    assert mdq.expected_last_completed_session("US", now) == "2026-12-15"


def test_holiday_rolls_back_to_previous_exchange_session():
    now = datetime.fromisoformat("2026-12-25T10:00:00+09:00")
    assert mdq.expected_last_completed_session("KR", now) == "2026-12-24"


def test_invalid_ohlc_is_rejected():
    now = datetime.fromisoformat("2026-12-16T08:53:00+09:00")
    frame = bars("2026-12-15")
    frame.iloc[-1, frame.columns.get_loc("High")] = 1
    _, q = mdq.prepare_daily_frame(frame, "KR", now)
    assert q["structurally_valid"] is False
    assert q["status"] == "invalid_ohlcv"


def test_missing_adjusted_close_is_not_marked_verified():
    now = datetime.fromisoformat("2026-12-16T08:53:00+09:00")
    _, q = mdq.prepare_daily_frame(bars("2026-12-15", adj=False), "KR", now)
    assert q["daily_fresh"] is True
    assert q["adjustment_verified"] is False


def test_unknown_provider_is_not_source_identified():
    now = datetime.fromisoformat("2026-12-16T08:53:00+09:00")
    _, q = mdq.prepare_daily_frame(bars("2026-12-15", provider=""), "KR", now)
    assert q["source_identified"] is False


def test_live_quote_is_never_inferred_from_daily_bars():
    now = datetime.fromisoformat("2026-12-16T08:53:00+09:00")
    _, q = mdq.prepare_daily_frame(bars("2026-12-15"), "KR", now)
    assert q["live_quote_verified"] is False
    assert "실시간" in q["quote_status"]
