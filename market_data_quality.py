"""Exchange-aware daily-bar validation for V79.5.
A successful HTTP response is not proof of fresh market data. This module checks
daily bars against the exchange calendar and keeps daily-bar validity separate
from intraday quote verification. It does not claim an official live feed.
"""
from datetime import datetime, timedelta, timezone
import math
import pandas as pd
import market_calendar

_REQUIRED = ("Open", "High", "Low", "Close", "Volume")
_KNOWN_PROVIDERS = {"Yahoo Finance", "FinanceDataReader"}

def _market_timezone(market):
    return market_calendar.ET if str(market).upper() == "US" else market_calendar.KST

def _is_session_day(market, day):
    return day.weekday() < 5 and not market_calendar.is_holiday(market, day.isoformat())

def expected_last_completed_session(market, now=None):
    market = "US" if str(market).upper() == "US" else "KR"
    tz = _market_timezone(market)
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        raise ValueError("timezone-aware now required")
    local = now.astimezone(tz)
    session = market_calendar.market_session(market, now)
    day = local.date()
    if session.get("state") in {"pre_wait", "preopen", "premarket", "regular"}:
        day -= timedelta(days=1)
    while not _is_session_day(market, day):
        day -= timedelta(days=1)
    return day.isoformat()

def _bar_date(value, tz):
    ts = pd.Timestamp(value)
    if pd.isna(ts):
        raise ValueError("bar timestamp is NaT")
    if ts.tzinfo is not None:
        ts = ts.tz_convert(tz)
    return ts.date()

def prepare_daily_frame(frame, market, now=None):
    market = "US" if str(market).upper() == "US" else "KR"
    tz = _market_timezone(market)
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        raise ValueError("timezone-aware now required")
    local = now.astimezone(tz)
    session = market_calendar.market_session(market, now)
    expected = expected_last_completed_session(market, now)
    attrs = dict(getattr(frame, "attrs", {}) or {}) if frame is not None else {}
    provider = str(attrs.get("provider") or "")
    symbol = str(attrs.get("symbol") or "")
    fetched_at = attrs.get("fetched_at")
    result = frame.copy() if frame is not None else pd.DataFrame()
    result.attrs.update(attrs)
    partial_dropped = False

    if result.empty:
        return result, {
            "structurally_valid": False, "daily_fresh": False, "status": "missing",
            "status_label": "일봉 자료 없음", "reason": "가격 공급자가 일봉 자료를 반환하지 않았습니다.",
            "expected_bar_date": expected, "last_bar_date": None, "stale_sessions": None,
            "provider": provider or "미확인", "symbol": symbol or None, "fetched_at": fetched_at,
            "source_identified": provider in _KNOWN_PROVIDERS, "adjustment_verified": False,
            "adjustment_status": "unavailable", "partial_bar_dropped": False,
            "calendar_covered": bool(session.get("calendar_covered")),
            "live_quote_verified": False, "quote_status": "별도 실시간 시세 검증 전",
        }

    try:
        idx = pd.DatetimeIndex(pd.to_datetime(result.index, errors="raise"))
        if idx.hasnans or idx.has_duplicates or not idx.is_monotonic_increasing:
            raise ValueError("날짜 인덱스 중복·누락·역순")
        result.index = idx
        last_date = _bar_date(result.index[-1], tz)
        expected_date = pd.Timestamp(expected).date()
        if session.get("open") and last_date == local.date() and last_date > expected_date:
            result = result.iloc[:-1].copy()
            result.attrs.update(attrs)
            partial_dropped = True
            if result.empty:
                raise ValueError("현재 미완성 일봉만 수신됨")
            last_date = _bar_date(result.index[-1], tz)
    except Exception as exc:
        return result, {
            "structurally_valid": False, "daily_fresh": False, "status": "invalid_index",
            "status_label": "일봉 날짜 검증 실패", "reason": str(exc)[:180],
            "expected_bar_date": expected, "last_bar_date": None, "stale_sessions": None,
            "provider": provider or "미확인", "symbol": symbol or None, "fetched_at": fetched_at,
            "source_identified": provider in _KNOWN_PROVIDERS, "adjustment_verified": False,
            "adjustment_status": "unavailable", "partial_bar_dropped": partial_dropped,
            "calendar_covered": bool(session.get("calendar_covered")),
            "live_quote_verified": False, "quote_status": "별도 실시간 시세 검증 전",
        }

    missing = [col for col in _REQUIRED if col not in result.columns]
    structural_reason = ""
    structurally_valid = not missing
    if missing:
        structural_reason = "OHLCV 누락: " + ", ".join(missing)
    else:
        tail = result.tail(min(60, len(result))).copy()
        for col in _REQUIRED:
            tail[col] = pd.to_numeric(tail[col], errors="coerce")
        numeric = tail[list(_REQUIRED)].to_numpy(dtype="float64")
        if not all(math.isfinite(float(v)) for row in numeric for v in row):
            structurally_valid = False
            structural_reason = "최근 60거래일 OHLCV에 비정상 숫자 또는 결측치 존재"
        elif (tail[["Open", "High", "Low", "Close"]] <= 0).any().any() or (tail["Volume"] < 0).any():
            structurally_valid = False
            structural_reason = "가격 0 이하 또는 거래량 음수"
        else:
            bad = (tail["High"] < tail[["Open", "Close", "Low"]].max(axis=1)) | (tail["Low"] > tail[["Open", "Close", "High"]].min(axis=1))
            if bool(bad.any()):
                structurally_valid = False
                structural_reason = f"OHLC 고가·저가 관계 오류 {int(bad.sum())}건"

    adjustment_verified = False
    adjustment_status = "not_provided"
    if structurally_valid and "Adj Close" in result.columns:
        close = pd.to_numeric(result["Close"], errors="coerce")
        adj = pd.to_numeric(result["Adj Close"], errors="coerce")
        ratio = adj / close
        valid_ratio = ratio.replace([float("inf"), -float("inf")], float("nan")).dropna()
        if len(valid_ratio) == len(result) and (valid_ratio > 0).all():
            latest_ratio = float(valid_ratio.iloc[-1])
            factor = ratio / latest_ratio
            for col in ("Open", "High", "Low", "Close"):
                result[col] = pd.to_numeric(result[col], errors="coerce") * factor
            adjustment_verified = True
            adjustment_status = "adjusted_to_latest_close"
            result.attrs.update(attrs)
            result.attrs["adjustment_status"] = adjustment_status
        else:
            adjustment_status = "invalid_adjustment_series"
    elif structurally_valid:
        adjustment_status = "provider_did_not_supply_adj_close"

    calendar_covered = bool(session.get("calendar_covered"))
    stale_sessions = None
    if structurally_valid:
        if last_date == expected_date:
            status = "fresh_daily" if calendar_covered else "calendar_uncovered"
        elif last_date < expected_date:
            status = "stale_daily"
            cursor = expected_date
            stale_sessions = 0
            while cursor > last_date and stale_sessions < 40:
                if _is_session_day(market, cursor):
                    stale_sessions += 1
                cursor -= timedelta(days=1)
        else:
            status = "future_or_unexpected_bar"
    else:
        status = "invalid_ohlcv"

    daily_fresh = status == "fresh_daily"
    labels = {
        "fresh_daily": "최신 완료 일봉 확인",
        "calendar_uncovered": "거래일 달력 미지원 연도",
        "stale_daily": "일봉 갱신 지연",
        "future_or_unexpected_bar": "예상 외 미래 일봉",
        "invalid_ohlcv": "OHLCV 무결성 실패",
    }
    if status == "fresh_daily":
        reason = "거래소 기준 최신 완료 일봉 날짜와 일치합니다."
    elif status == "stale_daily":
        reason = f"기대 일봉 {expected} / 수신 일봉 {last_date.isoformat()} · 약 {stale_sessions}거래일 지연"
    elif status == "calendar_uncovered":
        reason = "현재 연도의 거래소 휴장일 달력이 코드에 포함되지 않아 최신성 확정을 보류합니다."
    elif status == "future_or_unexpected_bar":
        reason = f"기대 일봉 {expected}보다 뒤 날짜 {last_date.isoformat()}가 수신됐습니다."
    else:
        reason = structural_reason or "OHLCV 구조 검증에 실패했습니다."

    return result, {
        "structurally_valid": bool(structurally_valid), "daily_fresh": bool(daily_fresh),
        "status": status, "status_label": labels.get(status, status), "reason": reason,
        "expected_bar_date": expected, "last_bar_date": last_date.isoformat(),
        "stale_sessions": stale_sessions, "provider": provider or "미확인",
        "symbol": symbol or None, "fetched_at": fetched_at,
        "source_identified": provider in _KNOWN_PROVIDERS,
        "adjustment_verified": bool(adjustment_verified), "adjustment_status": adjustment_status,
        "partial_bar_dropped": bool(partial_dropped), "calendar_covered": calendar_covered,
        "session_state": session.get("state"), "session_label": session.get("label"),
        "live_quote_verified": False,
        "quote_status": "일봉 분석 경로에는 실시간 체결시각·호가 검증이 연결되지 않음",
    }
