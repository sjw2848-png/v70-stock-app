import pytest
from public_fundamentals import parse_sec_companyfacts


def _row(start, end, filed, value, form="10-Q"):
    return {
        "start": start, "end": end, "filed": filed, "form": form,
        "fy": int(end[:4]), "fp": "Q1", "val": value,
    }


def _fact(unit, rows):
    return {"units": {unit: rows}}


def test_sec_parser_uses_filed_quarter_data_and_yoy_comparisons():
    facts = {
        "facts": {
            "us-gaap": {
                "RevenueFromContractWithCustomerExcludingAssessedTax": _fact("USD", [
                    _row("2024-01-01", "2024-03-31", "2024-05-01", 100),
                    _row("2025-01-01", "2025-03-31", "2025-05-01", 120),
                ]),
                "OperatingIncomeLoss": _fact("USD", [
                    _row("2024-01-01", "2024-03-31", "2024-05-01", 10),
                    _row("2025-01-01", "2025-03-31", "2025-05-01", 15),
                ]),
                "NetIncomeLoss": _fact("USD", [
                    _row("2024-01-01", "2024-03-31", "2024-05-01", 8),
                    _row("2025-01-01", "2025-03-31", "2025-05-01", 10),
                ]),
                "EarningsPerShareDiluted": _fact("USD/shares", [
                    _row("2023-07-01", "2023-09-30", "2023-11-01", 0.80),
                    _row("2024-07-01", "2024-09-30", "2024-11-01", 0.90),
                    _row("2024-01-01", "2024-03-31", "2024-05-01", 1.00),
                    _row("2025-01-01", "2025-03-31", "2025-05-01", 1.20),
                ]),
            }
        }
    }
    result = parse_sec_companyfacts(facts, cik="1234", ticker="TEST")
    assert result is not None
    assert result["verified"] is True
    assert result["basis"] == "quarterly_yoy"
    assert result["same_quarter_verified"] is True
    assert result["source"] == "SEC EDGAR CompanyFacts"
    assert result["revenue_yoy"] == pytest.approx(0.20)
    assert result["operating_income_yoy"] == 0.50
    assert result["eps_yoy"] == pytest.approx(0.20)
    assert result["previous_eps_yoy"] == pytest.approx(0.125)
    assert result["operating_margin"] == 0.125
    assert result["period_end"] == "2025-03-31"
    assert result["published_at"] == "2025-05-01"


def test_sec_parser_returns_none_when_no_quarterly_statement_facts_exist():
    assert parse_sec_companyfacts({"facts": {"us-gaap": {}}}) is None


def test_sec_parser_does_not_calculate_eps_growth_from_negative_prior_eps():
    facts = {
        "facts": {
            "us-gaap": {
                "EarningsPerShareDiluted": _fact("USD/shares", [
                    _row("2024-01-01", "2024-03-31", "2024-05-01", -0.50),
                    _row("2025-01-01", "2025-03-31", "2025-05-01", 0.25),
                ])
            }
        }
    }
    result = parse_sec_companyfacts(facts, cik="1234", ticker="TEST")
    assert result is not None
    assert result["eps_yoy"] is None


def test_krx_valuation_uses_public_fundamental_method_and_is_not_marked_official(monkeypatch):
    import sys
    from types import SimpleNamespace
    import pandas as pd
    from datetime import datetime, timezone
    import public_fundamentals

    fake_stock = SimpleNamespace(
        get_market_fundamental=lambda start, end, ticker: pd.DataFrame(
            [{"BPS": 1000, "PER": 10.0, "PBR": 1.2, "EPS": 100,
              "DIV": 2.5, "DPS": 25}],
            index=[pd.Timestamp("2026-12-15")]
        )
    )
    monkeypatch.setitem(sys.modules, "pykrx", SimpleNamespace(stock=fake_stock))
    public_fundamentals._KRX_CACHE.clear()
    result = public_fundamentals.fetch_krx_valuation(
        "005930", now=datetime(2026, 12, 16, tzinfo=timezone.utc)
    )
    assert result is not None
    assert result["available"] is True
    assert result["verified"] is False
    assert result["per"] == 10.0
    assert result["eps"] == 100


def test_sec_parser_does_not_mix_revenue_and_operating_income_from_different_quarters():
    facts = {
        "facts": {
            "us-gaap": {
                "RevenueFromContractWithCustomerExcludingAssessedTax": _fact("USD", [
                    _row("2024-01-01", "2024-03-31", "2024-05-01", 100),
                    _row("2025-01-01", "2025-03-31", "2025-05-01", 120),
                ]),
                "OperatingIncomeLoss": _fact("USD", [
                    _row("2024-01-01", "2024-03-31", "2024-05-01", 10),
                    _row("2024-10-01", "2024-12-31", "2025-02-01", 15),
                ]),
                "EarningsPerShareDiluted": _fact("USD/shares", [
                    _row("2024-01-01", "2024-03-31", "2024-05-01", 1.0),
                    _row("2025-01-01", "2025-03-31", "2025-05-01", 1.2),
                    _row("2023-07-01", "2023-09-30", "2023-11-01", 0.8),
                    _row("2024-07-01", "2024-09-30", "2024-11-01", 0.9),
                ]),
            }
        }
    }
    result = parse_sec_companyfacts(facts, cik="1234", ticker="TEST")
    assert result is not None
    assert result["basis"] == "partial_quarterly"
    assert result["same_quarter_verified"] is False
    assert result["operating_income"] is None
    assert result["operating_income_yoy"] is None


def test_page_jump_buttons_and_source_grades_are_wired():
    from pathlib import Path
    html = Path("templates/index.html").read_text(encoding="utf-8")
    js = Path("static/app.js").read_text(encoding="utf-8")
    css = Path("static/app.css").read_text(encoding="utf-8")
    assert 'id="pageTopBtn"' in html
    assert 'id="pageBottomBtn"' in html
    assert "window.scrollTo({top:0,behavior:'smooth'})" in js
    assert "window.scrollTo({top:document.documentElement.scrollHeight,behavior:'smooth'})" in js
    assert ".page-jump{position:fixed" in css
    assert "공식 공시자료" in js
    assert "보조/참고자료" in js
    assert "분기 성장 비교 보류" in js
