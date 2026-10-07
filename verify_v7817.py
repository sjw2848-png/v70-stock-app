from pathlib import Path
import json, re, subprocess, sys

ROOT=Path(__file__).resolve().parent
html=(ROOT/'templates/index.html').read_text(encoding='utf-8')
js=(ROOT/'static/app.js').read_text(encoding='utf-8')
css=(ROOT/'static/app.css').read_text(encoding='utf-8')
manifest=json.loads((ROOT/'static/manifest.json').read_text(encoding='utf-8'))
sw=(ROOT/'static/sw.js').read_text(encoding='utf-8')
app=(ROOT/'app.py').read_text(encoding='utf-8')

required_ids=[
 'buyFocusCardsKR','buyWatchCardsKR','buySurgeCardsKR','buyFocusHeadlineKR','buyMarketSessionKR','buyMarketCountKR',
 'buyFocusCardsUS','buyWatchCardsUS','buySurgeCardsUS','buyFocusHeadlineUS','buyMarketSessionUS','buyMarketCountUS'
]
for x in required_ids:
    assert f'id="{x}"' in html, f'missing HTML id: {x}'
for fn in ['marketFocusData','marketCandidateMini','marketSurgeMini','renderMarketFocusPanel','renderBuyFocus']:
    assert re.search(rf'function\s+{fn}\s*\(',js), f'missing JS function: {fn}'
assert "APP_VERSION = 'V78.17.0'" in app
assert 'V78.17.0' in manifest['name'] and 'V78.17.0' in manifest['short_name']
assert "v78.17.0-shell" in sw
assert '.buy-market-grid' in css and '.buy-market-panel' in css
assert "analyzedKeys.has(k)" in js, 'surge/result duplicate guard missing'
assert "itemMarket(x)!==m" in js, 'market split guard missing'
subprocess.run(['node','--check',str(ROOT/'static/app.js')],check=True)
print('V78.17 static invariants PASS')
