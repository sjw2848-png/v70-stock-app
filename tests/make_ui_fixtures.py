"""Synthetic UI fixtures only. Values do not describe real companies."""
import json
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import app
from test_leader import fixture
from leader_engine import evaluate
out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
rows=[]
for market,code,name in [('KR','005930','삼성전자'),('US','NVDA','NVIDIA')]:
    now,df,e,c=fixture(market);r=evaluate(code,market,df,e,c,now)
    r.update(name=name,exchange='KOSPI' if market=='KR' else 'NMS');rows.append(r)
(out/'fixtures.json').write_text(json.dumps(rows),encoding='utf-8')
with app.app.test_request_context('/'):
    (out/'index.html').write_text(app.home(),encoding='utf-8')
