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
SEC_USER_AGENT_CONFIGURED = bool(os.environ.get("SEC_USER_AGENT", "").strip())
SEC_USER_AGENT = os.environ.get(
    "SEC_USER_AGENT", "V70StockResearch/1.0 (https://github.com/sjw2848-png/v70-stock-app)"
)
DART_PUBLIC_SEARCH_URL = "https://opendart.fss.or.kr/disclosureinfo/fnltt/singl/main.do"
KRX_PUBLIC_DATA_URL = "https://data.krx.co.kr/contents/MDC/MAIN/main/index.cmd"
KRX_INDICATOR_GUIDE_URL = "https://kind.krx.co.kr/external/dst/guidebook/Investment_Indicators_KOR.pdf"
_SEC_CACHE = {}
_KRX_CACHE = {}
_CACHE_LOCK = threading.RLock()
_SEC_TTL = 6 * 60 * 60
_TICKER_TTL = 24 * 60 * 60
_KRX_TTL = 30 * 60
_ALLOWED_FORMS = {"10-Q", "10-Q/A", "10-K", "10-K/A", "20-F", "20-F/A", "40-F", "40-F/A", "6-K", "6-K/A", "8-K", "8-K/A"}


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
        form = str(row.get("form") or "").upper()
        if not (70 <= days <= 110):
            return None
        if form not in _ALLOWED_FORMS:
            return None
        if filed > datetime.now(timezone.utc).date():
            return None
        value = float(row.get("val"))
        if not pd.notna(value):
            return None
        return {
            "start": start, "end": end, "filed": filed, "days": days,
            "value": value, "form": form, "fy": row.get("fy"),
            "fp": row.get("fp"), "accn": row.get("accn"),
            "frame": row.get("frame"),
        }
    except (TypeError, ValueError, OverflowError):
        return None


def _normalise_unit(unit):
    return re.sub(r"\s+", "", str(unit or "")).lower().replace("-per-", "/")


def _unit_currency(unit):
    normal = _normalise_unit(unit)
    return normal.split("/", 1)[0] if normal else None


def _metric_records(companyfacts, tags, preferred_units=None):
    """Choose one consistent unit/tag series with the best quarterly coverage."""
    facts = companyfacts.get("facts") or {}
    preferred = {_normalise_unit(x) for x in (preferred_units or [])}
    candidates = []
    for namespace_index, namespace in enumerate(("us-gaap", "ifrs-full")):
        ns_facts = facts.get(namespace) or {}
        for tag_index, tag in enumerate(tags):
            item = ns_facts.get(tag) or {}
            units = item.get("units") or {}
            for unit, rows in units.items():
                normal_unit = _normalise_unit(unit)
                if preferred and normal_unit not in preferred:
                    continue
                by_period = {}
                for row in rows if isinstance(rows, list) else []:
                    parsed = _duration_record(row)
                    if not parsed:
                        continue
                    parsed["unit"] = unit
                    parsed["tag"] = tag
                    key = (parsed["start"], parsed["end"])
                    old = by_period.get(key)
                    if old is None or parsed["filed"] > old["filed"]:
                        by_period[key] = parsed
                if not by_period:
                    continue
                series = sorted(by_period.values(), key=lambda row: (row["end"], row["filed"]))
                latest = series[-1]
                has_yoy = any(
                    row["end"] < latest["end"]
                    and 330 <= (latest["end"] - row["end"]).days <= 400
                    and abs(row["days"] - latest["days"]) <= 15
                    and row["value"] != 0
                    for row in series
                )
                usd_preference = int(normal_unit == "usd" or normal_unit.startswith("usd/"))
                candidates.append((
                    int(has_yoy), latest["end"].toordinal(), len(series),
                    usd_preference, -namespace_index, -tag_index, series,
                ))
    if not candidates:
        return []
    return max(candidates, key=lambda candidate: candidate[:-1])[-1]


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
    if current.get("unit", "").lower().find("shares") >= 0:
        # EPS growth is not meaningful when either comparison period is zero or negative.
        if prior["value"] <= 0 or current["value"] <= 0:
            return None
    return current["value"] / prior["value"] - 1.0


def parse_sec_companyfacts(companyfacts, cik=None, ticker=None):
    """Parse aligned SEC quarterly facts; never mix currencies or fiscal periods."""
    revenue = _metric_records(companyfacts, [
        "RevenueFromContractWithCustomerExcludingAssessedTax",
        "SalesRevenueNet", "Revenues",
        "RevenueFromContractWithCustomerIncludingAssessedTax",
        "SalesRevenueGoodsNet", "Revenue",
        "RevenueFromContractsWithCustomers",
    ])
    r = _latest(revenue)
    base_currency = _unit_currency(r["unit"]) if r else None

    operating_tags = ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"]
    operating = _metric_records(
        companyfacts, operating_tags, [base_currency] if base_currency else None
    )
    op = _latest(operating)
    if base_currency is None and op:
        base_currency = _unit_currency(op["unit"])

    net_income = _metric_records(
        companyfacts, ["NetIncomeLoss", "ProfitLoss"],
        [base_currency] if base_currency else None,
    )
    ni = _latest(net_income)

    eps_units = (
        [f"{base_currency}/shares", f"{base_currency}/share"]
        if base_currency else None
    )
    eps = _metric_records(companyfacts, [
        "EarningsPerShareDiluted", "EarningsPerShareBasic",
        "DilutedEarningsLossPerShare", "BasicEarningsLossPerShare",
    ], eps_units)
    ep = _latest(eps)

    latest_rows = [x for x in (r, op, ni, ep) if x]
    if not latest_rows:
        return None

    period_end = r["end"] if r else max(x["end"] for x in latest_rows)
    same_core_period = bool(
        r and op and ep
        and r["start"] == op["start"] == ep["start"]
        and r["end"] == op["end"] == ep["end"] == period_end
    )

    revenue_current = bool(r and r["end"] == period_end)
    operating_current = bool(
        op and r and op["start"] == r["start"] and op["end"] == r["end"]
    )
    net_income_current = bool(
        ni and r and ni["start"] == r["start"] and ni["end"] == r["end"]
    )
    eps_current = bool(
        ep and r and ep["start"] == r["start"] and ep["end"] == r["end"]
    )

    revenue_yoy = _yoy(revenue, r) if revenue_current else None
    operating_yoy = _yoy(operating, op) if operating_current else None
    eps_yoy = _yoy(eps, ep) if eps_current else None

    previous_eps_yoy = None
    if same_core_period:
        previous_quarters = [
            x for x in eps
            if x["end"] < ep["end"]
            and 60 <= (ep["end"] - x["end"]).days <= 140
        ]
        if previous_quarters:
            previous_end = max(x["end"] for x in previous_quarters)
            previous = _latest([x for x in eps if x["end"] == previous_end])
            previous_eps_yoy = _yoy(eps, previous)

    revenue_value = r["value"] if revenue_current else None
    operating_value = op["value"] if operating_current else None
    net_value = ni["value"] if net_income_current else None
    eps_value = ep["value"] if eps_current else None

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
    selected_rows = [
        x for x in (r, op, ni, ep)
        if x and x["end"] == period_end
        and (not r or x["start"] == r["start"])
    ]
    published_at = max((x["filed"] for x in selected_rows), default=None)
    latest_filing = max(selected_rows, key=lambda x: x["filed"]) if selected_rows else None
    eps_tag = ep.get("tag", "") if ep else ""
    eps_type = "diluted" if "diluted" in eps_tag.lower() else ("basic" if ep else None)
    source_url = SEC_FACTS_URL.format(cik=str(cik).zfill(10)) if cik else None

    return {
        "basis": "quarterly_yoy" if complete else "partial_quarterly",
        "verified": True,
        "ticker": ticker,
        "cik": str(cik).zfill(10) if cik else None,
        "period_end": period_end.isoformat(),
        "published_at": published_at.isoformat() if published_at else None,
        "filing_form": latest_filing["form"] if latest_filing else None,
        "source": "SEC EDGAR CompanyFacts",
        "source_url": source_url,
        "currency": base_currency,
        "revenue": revenue_value,
        "revenue_yoy": revenue_yoy,
        "operating_income": operating_value,
        "operating_income_yoy": operating_yoy,
        "net_income": net_value,
        "eps_value": eps_value,
        "eps_type": eps_type,
        "eps_yoy": eps_yoy,
        "previous_eps_yoy": previous_eps_yoy,
        "loss": net_value < 0 if net_value is not None else None,
        "operating_margin": operating_margin,
        "profit_margin": profit_margin,
        "same_quarter_verified": same_core_period,
        "note": "SEC XBRL 분기 공시. 미국 GAAP/IFRS 태그와 통화를 구분하고, 매출·영업이익·EPS의 시작일과 종료일이 일치할 때만 분기 성장성 판정에 사용합니다.",
    }



def fetch_us_sec_quarterly_fundamentals(ticker):
    """Fetch US GAAP/IFRS CompanyFacts without an API key."""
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
            parsed["user_agent_configured"] = SEC_USER_AGENT_CONFIGURED
            if not SEC_USER_AGENT_CONFIGURED:
                parsed["note"] += " SEC_USER_AGENT 환경변수에 운영자 연락처를 포함하는 설정을 권장합니다."
        return parsed
    except (requests.RequestException, ValueError, TypeError, AttributeError):
        return None


def fetch_krx_valuation(ticker, now=None):
    """Fetch a dated KRX valuation snapshot through pykrx; reference data only."""
    code = str(ticker or "").strip()
    if not re.fullmatch(r"\d{6}", code):
        return None
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        now = now.replace(tzinfo=timezone.utc)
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
            as_of = pd.Timestamp(frame.index[-1]).date()
            age_days = (end - as_of).days

            def number(key):
                try:
                    value = float(row.get(key))
                    if not pd.notna(value):
                        return None
                    # KRX treats negative/zero multiples as not calculable.
                    if key in ("PER", "PBR") and value <= 0:
                        return None
                    # Zero EPS/BPS/DPS/DIV is meaningful and must not be erased.
                    if key in ("DIV", "DPS") and value < 0:
                        return None
                    return value
                except (TypeError, ValueError):
                    return None

            values = {
                "eps": number("EPS"), "bps": number("BPS"),
                "per": number("PER"), "pbr": number("PBR"),
                "dividend_yield_pct": number("DIV"), "dps": number("DPS"),
            }
            if not any(value is not None for value in values.values()):
                return None
            fresh = 0 <= age_days <= 7
            return {
                **values,
                "as_of": as_of.isoformat(),
                "age_days": age_days,
                "fresh": fresh,
                "verified": False,
                "available": True,
                "source_type": "secondary_public_scrape",
                "source": "FnGuide 투자지표 (KRX 공개데이터; pykrx 경유, 참고용)",
                "source_url": KRX_PUBLIC_DATA_URL,
                "guide_url": KRX_INDICATOR_GUIDE_URL,
                "indicator_update_note": (
                    "PER/PBR/EPS/BPS는 최근 분기 재무제표 반영(통상 연 4회), "
                    "배당수익률은 최근 사업연도 배당자료 반영(통상 연 1회). "
                    "DPS는 최근 배당공시 기준이며, 수집일과 지표별 실적 반영일은 다를 수 있습니다."
                ),
                "note": (
                    "KRX 안내문상 투자지표 제공처는 FnGuide입니다. pykrx는 제3자 수집 라이브러리이므로 공식 원문 공시와 대조해야 하며, "
                    "분기 손익계산서·현금흐름표 전체를 의미하지 않습니다."
                ),
            }
        except Exception:
            return None

    return _cached(_KRX_CACHE, cache_key, _KRX_TTL, load)


def public_dart_search_url():
    """Public DART filing search page; manual search is available without an API key."""
    return DART_PUBLIC_SEARCH_URL
