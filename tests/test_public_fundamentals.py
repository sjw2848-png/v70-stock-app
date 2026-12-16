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
