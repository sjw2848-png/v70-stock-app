"""Unauthenticated public fundamentals sources.

US: official SEC EDGAR CompanyFacts (no API key; requires an identifying User-Agent).
KR: KRX valuation ratios through pykrx (no API key); this is NOT a full quarterly
income/balance/cash-flow statement feed. Missing values remain None.
"""
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
import os
import re
import threading
import time

import pandas as pd
import requests

SEC_TICKERS_URL = "https://www.sec.gov/files/company_tickers.json"
SEC_FACTS_URL = "https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json"
SEC_USER_AGENT = os.environ.get(
    "SEC_USER_AGENT", "V70StockResearch/1.0 (public-data research dashboard)"
)
DART_PUBLIC_SEARCH_URL = "https://opendart.fss.or.kr/disclosureinfo/fnltt/singl/main.do"
KRX_PUBLIC_DATA_URL = "https://data.krx.co.kr/contents/MDC/MAIN/main/index.cmd"
_SEC_CACHE = {}
_KRX_CACHE = {}
_CACHE_LOCK = threading.RLock()
_SEC_TTL = 6 * 60 * 60
_TICKER_TTL = 24 * 60 * 60
_KRX_TTL = 30 * 60
_ALLOWED_FORMS = {"10-Q", "10-K", "20-F", "40-F"}


def _cached(cache, key, ttl, loader):
    now = time.time()
    with _CACHE_LOCK:
        hit = cache.get(key)
        if hit and now - hit[0] < ttl:
            return hit[1]
    value = loader()
    with _CACHE_LOCK:
        cache[key] = (now, value)
        if len(cache) > 512:
            for old_key, item in sorted(cache.items(), key=lambda kv: kv[1][0])[:64]:
                cache.pop(old_key, None)
    return value


def _sec_json(url):
    response = requests.get(
        url,
        headers={
            "User-Agent": SEC_USER_AGENT,
            "Accept": "application/json",
            "Accept-Encoding": "gzip, deflate",
        },
        timeout=12,
    )
    response.raise_for_status()
    return response.json()


def _ticker_key(value):
    return re.sub(r"[^A-Z0-9.\-]", "", str(value or "").upper())


def lookup_sec_cik(ticker):
    symbol = _ticker_key(ticker)
    if not symbol:
        return None

    def load():
        return _sec_json(SEC_TICKERS_URL)

    try:
        listing = _cached(_SEC_CACHE, "ticker-list", _TICKER_TTL, load)
        rows = listing.values() if isinstance(listing, dict) else []
        matches = [
            row for row in rows
            if isinstance(row, dict) and _ticker_key(row.get("ticker")) == symbol
        ]
        if not matches:
            return None
        row = matches[0]
        return {
            "cik": str(row.get("cik_str") or "").zfill(10),
            "title": str(row.get("title") or symbol),
            "ticker": symbol,
        }
    except (requests.RequestException, ValueError, TypeError, AttributeError):
        return None


def _duration_record(row):
    try:
        start = pd.Timestamp(row.get("start")).date()
        end = pd.Timestamp(row.get("end")).date()
        filed = pd.Timestamp(row.get("filed")).date()
        days = (end - start).days + 1
        if not (70 <= days <= 110):
            return None
        if row.get("form") not in _ALLOWED_FORMS:
            return None
        if filed > datetime.now(timezone.utc).date():
            return None
        value = float(row.get("val"))
        if not pd.notna(value):
            return None
        return {
            "start": start,
            "end": end,
            "filed": filed,
            "days": days,
            "value": value,
            "form": row.get("form"),
            "fy": row.get("fy"),
            "fp": row.get("fp"),
        }
    except (TypeError, ValueError, OverflowError):
        return None


def _metric_records(companyfacts, tags, preferred_units=None):
    facts = companyfacts.get("facts") or {}
    preferred_units = set(preferred_units or [])
    records = []
    for namespace in ("us-gaap", "ifrs-full"):
        ns_facts = facts.get(namespace) or {}
        for tag in tags:
            item = ns_facts.get(tag) or {}
            units = item.get("units") or {}
            for unit, rows in units.items():
                if preferred_units and unit not in preferred_units:
                    continue
                for row in rows if isinstance(rows, list) else []:
                    parsed = _duration_record(row)
                    if parsed:
                        parsed["unit"] = unit
                        parsed["tag"] = tag
                        records.append(parsed)
            if records:
                break
        if records:
            break
    # A tag can be restated in an amended filing. Keep the latest filed value per period.
    by_period = {}
    for row in records:
        key = (row["start"], row["end"])
        old = by_period.get(key)
        if old is None or row["filed"] > old["filed"]:
            by_period[key] = row
    return sorted(by_period.values(), key=lambda row: (row["end"], row["filed"]))


def _latest(records):
    return records[-1] if records else None


def _yoy(records, current):
    if not current:
        return None
    candidates = [
        row for row in records
        if row["end"] < current["end"]
        and 330 <= (current["end"] - row["end"]).days <= 400
        and abs(row["days"] - current["days"]) <= 15
    ]
    if not candidates:
        return None
    prior = min(
        candidates,
        key=lambda row: (
            abs((current["end"] - row["end"]).days - 365),
            -row["filed"].toordinal(),
        ),
    )
    if prior["value"] == 0:
        return None
    # EPS growth from a negative prior period is not a meaningful percentage.
    if current.get("unit", "").lower().find("shares") >= 0 and prior["value"] <= 0:
        return None
    return current["value"] / prior["value"] - 1.0


def parse_sec_companyfacts(companyfacts, cik=None, ticker=None):
    """Parse SEC CompanyFacts into quarter-only YoY facts; no estimates are inferred."""
    revenue = _metric_records(companyfacts, [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "SalesRevenueNet",
        "Revenues",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        "SalesRevenueGoodsNet",
    ], ["USD"])
    operating = _metric_records(companyfacts, ["OperatingIncomeLoss"], ["USD"])
    net_income = _metric_records(companyfacts, ["NetIncomeLoss", "ProfitLoss"], ["USD"])
    eps = _metric_records(companyfacts, [
        "EarningsPerShareDiluted", "EarningsPerShareBasic",
    ], ["USD/shares", "USD / shares"])

    r, op, ni, ep = map(_latest, (revenue, operating, net_income, eps))
    if not any((r, op, ni, ep)):
        return None

    latest_rows = [x for x in (r, op, ni, ep) if x]
    period_end = max(x["end"] for x in latest_rows)
    published_at = max(x["filed"] for x in latest_rows)
    same_core_period = bool(r and op and ep and r["end"] == op["end"] == ep["end"] == period_end)

    revenue_yoy = _yoy(revenue, r) if r and r["end"] == period_end else None
    operating_yoy = _yoy(operating, op) if op and op["end"] == period_end else None
    eps_yoy = _yoy(eps, ep) if ep and ep["end"] == period_end else None

    eps_periods = sorted({x["end"] for x in eps}, reverse=True)
    previous_eps_yoy = None
    if same_core_period and len(eps_periods) > 1:
        previous = _latest([x for x in eps if x["end"] == eps_periods[1]])
        previous_eps_yoy = _yoy(eps, previous)

    revenue_value = r["value"] if r and r["end"] == period_end else None
    operating_value = op["value"] if op and op["end"] == period_end else None
    net_value = ni["value"] if ni and ni["end"] == period_end else None
    eps_value = ep["value"] if ep and ep["end"] == period_end else None
    operating_margin = (
        operating_value / revenue_value
        if operating_value is not None and revenue_value not in (None, 0)
        else None
    )
    profit_margin = (
        net_value / revenue_value
        if net_value is not None and revenue_value not in (None, 0)
        else None
    )
    complete = bool(
        same_core_period and revenue_yoy is not None and operating_yoy is not None
        and eps_yoy is not None and previous_eps_yoy is not None
    )
    source_url = SEC_FACTS_URL.format(cik=str(cik).zfill(10)) if cik else None
    return {
        "basis": "quarterly_yoy" if complete else "partial_quarterly",
        "verified": True,
        "ticker": ticker,
        "cik": str(cik).zfill(10) if cik else None,
        "period_end": period_end.isoformat(),
        "published_at": published_at.isoformat(),
        "filing_form": max(latest_rows, key=lambda x: x["filed"])["form"],
        "source": "SEC EDGAR CompanyFacts",
        "source_url": source_url,
        "revenue": revenue_value,
        "revenue_yoy": revenue_yoy,
        "operating_income": operating_value,
        "operating_income_yoy": operating_yoy,
        "net_income": net_value,
        "eps_diluted": eps_value,
        "eps_yoy": eps_yoy,
        "previous_eps_yoy": previous_eps_yoy,
        "loss": net_value < 0 if net_value is not None else None,
        "operating_margin": operating_margin,
        "profit_margin": profit_margin,
        "same_quarter_verified": same_core_period,
        "note": "SEC 제출 XBRL 분기 자료. 매출·영업이익·EPS의 기간이 일치하는 경우에만 분기 성장성 판정에 사용합니다.",
    }


def fetch_us_sec_quarterly_fundamentals(ticker):
    """Fetch US GAAP CompanyFacts without an API key; returns None on unavailable data."""
    match = lookup_sec_cik(ticker)
    if not match:
        return None
    cik = match["cik"]
    url = SEC_FACTS_URL.format(cik=cik)

    def load():
        return _sec_json(url)

    try:
        facts = _cached(_SEC_CACHE, "facts:" + cik, _SEC_TTL, load)
        parsed = parse_sec_companyfacts(facts, cik=cik, ticker=match["ticker"])
        if parsed:
            parsed["company_name"] = match["title"]
        return parsed
    except (requests.RequestException, ValueError, TypeError, AttributeError):
        return None


def fetch_krx_valuation(ticker, now=None):
    """Fetch KRX PER/PBR/EPS/BPS/DIV/DPS without a user API key.

    This is a valuation snapshot only; it does not replace a quarterly financial
    statement or an official DART filing review.
    """
    code = str(ticker or "").strip()
    if not re.fullmatch(r"\d{6}", code):
        return None
    now = now or datetime.now(timezone.utc)
    kst = ZoneInfo("Asia/Seoul")
    end = now.astimezone(kst).date()
    start = end - timedelta(days=30)
    cache_key = "krx:" + code

    def load():
        try:
            from pykrx import stock
            frame = stock.get_market_fundamental(
                start.strftime("%Y%m%d"), end.strftime("%Y%m%d"), code
            )
            if frame is None or frame.empty:
                return None
            frame = frame.sort_index()
            row = frame.iloc[-1]
            as_of = pd.Timestamp(frame.index[-1]).date().isoformat()

            def number(key):
                try:
                    value = float(row.get(key))
                    return value if pd.notna(value) and value != 0 else None
                except (TypeError, ValueError):
                    return None

            values = {
                "eps": number("EPS"), "bps": number("BPS"),
                "per": number("PER"), "pbr": number("PBR"),
                "dividend_yield_pct": number("DIV"), "dps": number("DPS"),
            }
            if not any(value is not None for value in values.values()):
                return None
            return {
                **values,
                "as_of": as_of,
                "verified": False,
                "available": True,
                "source_type": "secondary_public_scrape",
                "source": "KRX 공개데이터 스크래핑 (pykrx 경유; 참고용)",
                "source_url": KRX_PUBLIC_DATA_URL,
                "note": "제3자 pykrx가 KRX/Naver 공개자료를 수집한 참고값입니다. 제공처 원자료와 차이가 있을 수 있으며, PER/PBR/EPS/BPS/DIV/DPS만 제공합니다. 분기 손익·현금흐름 전체를 의미하지 않습니다.",
            }
        except Exception:
            return None

    return _cached(_KRX_CACHE, cache_key, _KRX_TTL, load)


def public_dart_search_url():
    """Public DART filing search page; manual search is available without an API key."""
    return DART_PUBLIC_SEARCH_URL
