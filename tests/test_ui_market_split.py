from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def test_ui_version_and_pwa_cache_are_bumped():
    assert "APP_VERSION = 'V82.0.0'" in read("app.py")
    assert "V82.0.0" in read("templates/index.html")
    assert "V82.0.0" in read("static/manifest.json")
    assert "v82.0.0-shell" in read("static/sw.js")



def test_trade_decision_center_is_actionable_but_manual():
    html = read("templates/index.html")
    js = read("static/trade_decision.js")
    nav = read("static/navigation.js")
    assert 'id="tradeDecisionSection"' in html
    assert 'id="tradeBuyListKR"' in html and 'id="tradeBuyListUS"' in html
    assert 'id="tradeSellList"' in html
    assert '/static/trade_decision.js' in html
    assert "tradeBuyReady" in js and "requiredBuyGates" in js
    assert "holdingReview(row)" in js
    assert "navigator.clipboard" in js
    assert "trade:['tradeDecisionSection']" in nav


def test_next_session_watchlist_uses_confirmed_close_and_revalidates():
    html = read("templates/index.html")
    js = read("static/trade_decision.js")
    app = read("static/app.js")
    assert 'aria-label="실제 사용 순서"' in html
    assert all(f'id="{name}"' in html for name in (
        "tradeModePill", "tradeSessionGuide", "tradeNextWatchSection",
        "tradeNextWatchListKR", "tradeNextWatchListUS",
    ))
    assert "session_progress_pct" in js and "price_as_of" in js and "last_completed_or_current_daily_bar" in js
    assert "tradeLatestCloseDate" in js and "tradeNextTradingDate" in js
    assert "v82_next_session_watch_v1" in js
    assert "당일 실시간 검증 통과" in js
    assert "다음 거래일" in app and "정규장 외 시간" in app
    assert "실시간 호가가 아니며" in html


def test_recommendations_are_separated_by_market():
    html = read("templates/index.html")
    js = read("static/app.js")
    nav = read("static/navigation.js")
    assert 'data-budget-market="KR"' in html
    assert 'data-budget-market="US"' in html
    assert 'id="budgetTopKRTable"' in html
    assert 'id="budgetTopUSTable"' in html
    assert "function renderMarket(market)" in js
    assert "market-result-group" in js
    assert "results:['buyFocusSection','budgetTopSection','resultsSection','status','cards']" in nav
    assert "leaders:['leaderSection','scalpFocusSection']" in nav


def test_light_panels_and_overflow_regressions_are_fixed():
    css = read("static/app.css")
    js = read("static/app.js")
    assert ".leader-item{background:#0b1728!important" in css
    assert ".leader-gates{background:#0d1a2c!important" in css
    assert ".price-chart-panel" in css
    assert ".market-result-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))" in css
    assert "background:#f1f5f9" not in js
    assert 'class="price-chart-panel"' in js

def test_javascript_syntax_when_node_is_available():
    import shutil
    import subprocess

    node = shutil.which("node")
    if node:
        for path in ("static/app.js", "static/trade_decision.js", "static/navigation.js"):
            subprocess.run([node, "--check", str(ROOT / path)], check=True)
