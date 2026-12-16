from engine import build_sector_analytics


def test_sector_rotation_compares_five_day_with_twenty_day_trend():
    rows = [
        {"ok": True, "sector": "반도체", "momentum": 80, "recent5_pct": 5,
         "recent20_pct": 8, "recent60_pct": 15, "rvol": 2.0, "above_ma20": True},
        {"ok": True, "sector": "반도체", "momentum": 75, "recent5_pct": 4,
         "recent20_pct": 4, "recent60_pct": 10, "rvol": 1.5, "above_ma20": True},
        {"ok": True, "sector": "바이오/제약", "momentum": 40, "recent5_pct": -2,
         "recent20_pct": -10, "recent60_pct": -20, "rvol": 1.0, "above_ma20": False},
    ]
    result = build_sector_analytics(rows)
    by = {x["sector"]: x for x in result["top_sectors"]}
    assert by["반도체"]["avg_20d"] == 6.0
    assert by["반도체"]["avg_60d"] == 12.5
    assert by["반도체"]["rotation"] == "상승 가속"
    assert by["바이오/제약"]["rotation"] == "하락 완화"
    assert "acceleration_5d_vs_20d" in by["반도체"]
