"""Broad ETF universe discovery and momentum ranking.

Coverage is source-bounded: KRX ETF listing is a listing snapshot; US Yahoo screener
is a capped discovery sample, never represented as a complete US ETF master.
"""
from datetime import datetime, timezone
import threading
import time

import pandas as pd
import yfinance as yf
import FinanceDataReader as fdr
import engine

_LOCK = threading.RLock()
_CACHE = {}
_TTL = 1800


def _number(value):
    try:
        v = float(value)
        return v if pd.notna(v) and abs(v) != float("inf") else None
    except (TypeError, ValueError):
        return None


def _kr_universe():
    frame = fdr.StockListing("ETF/KR")
    if frame is None or frame.empty:
        raise RuntimeError("KRX/FDR ETF listing returned no rows")
    code_col = next((c for c in ("Symbol", "Code", "단축코드", "종목코드") if c in frame.columns), None)
    name_col = next((c for c in ("Name", "한글 종목약명", "종목명", "회사명") if c in frame.columns), None)
    if not code_col or not name_col:
        raise RuntimeError("ETF listing schema did not contain code/name columns")
    rows, seen = [], set()
    for _, row in frame.iterrows():
        code = str(row.get(code_col, "")).strip().zfill(6)
        name = str(row.get(name_col, "")).strip()
        if len(code) != 6 or not code.isdigit() or not name or code in seen:
            continue
        seen.add(code)
        rows.append({"code": code, "name": name, "market": "KR", "currency": "KRW",
                     "exchange": "KRX", "universe_source": "FinanceDataReader ETF/KR listing"})
    return rows


def _us_universe():
    query = yf.EquityQuery("and", [
        yf.EquityQuery("eq", ["region", "us"]),
        yf.EquityQuery("eq", ["quoteType", "ETF"]),
    ])
    out, errors = {}, []
    # Several public screener sorts broaden the capped discovery sample.
    for screen, kwargs in [
        (query, {"size": 250, "sortField": "marketcap", "sortAsc": False}),
        ("most_actives", {"count": 250}),
        ("day_gainers", {"count": 250}),
        ("day_losers", {"count": 250}),
    ]:
        try:
            data = yf.screen(screen, **kwargs)
            quotes = data.get("quotes", []) if isinstance(data, dict) else []
            for x in quotes:
                code = str(x.get("symbol") or "").upper().strip()
                if (not code or x.get("quoteType") != "ETF" or
                    str(x.get("currency") or "").upper() != "USD"):
                    continue
                if code not in out:
                    out[code] = {"code": code,
                        "name": x.get("shortName") or x.get("longName") or code,
                        "market": "US", "currency": "USD",
                        "exchange": x.get("exchange"),
                        "universe_source": "Yahoo Finance ETF screener sample"}
        except Exception as exc:
            errors.append({"source": str(screen)[:40], "error": str(exc)[:160]})
    if not out and errors:
        raise RuntimeError("US ETF screeners unavailable: " + "; ".join(x["error"] for x in errors[:2]))
    return list(out.values()), errors


def _rank_one(item):
    market, code = item["market"], item["code"]
    frame = engine._load_price(code, "ETF" if market == "KR" else "US")
    if frame is None or frame.empty or "Close" not in frame or len(frame) < 60:
        return {**item, "status": "insufficient_history", "score": None,
                "note": "60거래일 미만 또는 가격자료 없음"}
    close = pd.to_numeric(frame["Close"], errors="coerce").dropna()
    if len(close) < 60 or close.iloc[-60] <= 0 or close.iloc[-1] <= 0:
        return {**item, "status": "invalid_history", "score": None,
                "note": "가격 이력 검증 실패"}
    r20 = float(close.iloc[-1] / close.iloc[-21] - 1) * 100 if len(close) >= 21 else None
    r60 = float(close.iloc[-1] / close.iloc[-60] - 1) * 100
    r5 = float(close.iloc[-1] / close.iloc[-6] - 1) * 100 if len(close) >= 6 else None
    ma20 = float(close.tail(20).mean())
    ma60 = float(close.tail(60).mean())
    ma200 = float(close.tail(200).mean()) if len(close) >= 200 else None
    checks = [close.iloc[-1] > ma20, ma20 > ma60]
    if ma200 is not None:
        checks.append(ma60 > ma200)
    # Ranking is a transparent relative momentum score, not a probability.
    score = max(0, min(100, 40 + (r20 or 0) * 1.2 + r60 * .35 + sum(checks) * 8))
    idx = pd.Timestamp(frame.index[-1])
    return {**item, "status": "ranked", "score": round(score, 1),
            "return_5d_pct": None if r5 is None else round(r5, 2),
            "return_20d_pct": None if r20 is None else round(r20, 2),
            "return_60d_pct": round(r60, 2),
            "above_ma20": bool(checks[0]), "ma20_above_ma60": bool(checks[1]),
            "ma200_available": ma200 is not None,
            "price_native": round(float(close.iloc[-1]), 4),
            "price_as_of": idx.isoformat(),
            "history_rows": int(len(close)),
            "score_note": "20일·60일 모멘텀과 이동평균 정렬의 상대점수. 수익확률·매수신호 아님."}


def discover(market="ALL", limit=100, force=False):
    market = str(market or "ALL").upper()
    if market not in {"ALL", "KR", "US"}:
        raise ValueError("market must be ALL, KR or US")
    limit = max(10, min(int(limit), 300))
    key = f"{market}:{limit}"
    with _LOCK:
        cached = _CACHE.get(key)
        if not force and cached and time.time() - cached["at"] < _TTL:
            return {**cached["data"], "cache_hit": True}
    errors, universe = [], []
    counts = {}
    if market in {"ALL", "KR"}:
        try:
            kr = _kr_universe()
            universe.extend(kr)
            counts["KR"] = {"listed": len(kr), "scope": "KRX/FDR ETF/KR listing snapshot"}
        except Exception as exc:
            errors.append({"market": "KR", "error": str(exc)[:200]})
            counts["KR"] = {"listed": 0, "scope": "listing unavailable"}
    if market in {"ALL", "US"}:
        try:
            us, us_errors = _us_universe()
            universe.extend(us)
            errors.extend({"market": "US", **x} for x in us_errors)
            counts["US"] = {"listed": len(us), "scope": "capped multi-screener sample; not all US ETFs"}
        except Exception as exc:
            errors.append({"market": "US", "error": str(exc)[:200]})
            counts["US"] = {"listed": 0, "scope": "screener unavailable"}
    rows = []
    # Keep the complete listing count, but bound expensive price-history analysis.
    # The provider's listing order is retained as the initial discovery priority.
    analysis_universe = universe[:max(100, min(300, limit * 2))]
    # Bound concurrent price history calls to protect provider limits.
    from concurrent.futures import ThreadPoolExecutor, as_completed
    with ThreadPoolExecutor(max_workers=6) as pool:
        futures = [pool.submit(_rank_one, x) for x in analysis_universe]
        for future in as_completed(futures):
            try:
                rows.append(future.result())
            except Exception as exc:
                errors.append({"market": "ETF", "error": str(exc)[:160]})
    rows.sort(key=lambda x: (x.get("score") is not None, x.get("score") or -1), reverse=True)
    data = {"items": rows[:limit], "total_discovered": len(universe), "price_analysis_sample": len(analysis_universe),
            "counts": counts, "errors": errors,
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "scope_note": "국내는 ETF/KR 상장목록 스냅샷, 미국은 복수 Yahoo 스크리너의 제한 표본입니다. 가격 분석은 목록 우선순위 기준 최대 300개이며 전체 미국 ETF 전수목록이 아닙니다. 점수는 모멘텀 상대순위이지 매수확률이 아닙니다.",
            "filters": {"market": market, "limit": limit}}
    with _LOCK:
        _CACHE[key] = {"at": time.time(), "data": data}
    return {**data, "cache_hit": False}
