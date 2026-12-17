from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def read(path):
    return (ROOT / path).read_text(encoding="utf-8")


def test_ui_version_and_pwa_cache_are_bumped():
    assert "APP_VERSION = 'V80.7.0'" in read("app.py")
    assert "V80.7.0" in read("templates/index.html")
    assert "V80.7.0" in read("static/manifest.json")
    assert "v80.7.0-shell" in read("static/sw.js")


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

def test_navigation_script_syntax_when_node_is_available():
    import shutil
    import subprocess

    node = shutil.which("node")
    if node:
        subprocess.run([node, "--check", str(ROOT / "static/navigation.js")], check=True)
