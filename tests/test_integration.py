import json
from pathlib import Path
from datetime import timedelta
import pytest
import app as server
import engine
import leader_service as ls
import market_discovery as md
from test_leader import fixture
from leader_engine import evaluate

@pytest.fixture
def client(monkeypatch):
    monkeypatch.setattr(server,'APP_PIN','')
    server._LEADER_CACHE.clear();server._surge_cache.clear();server._last_leader.clear()
    return server.app.test_client()

@pytest.mark.parametrize('route,body',[('/api/leader-scan',{'market':'JP'}),('/api/leader-scan',{'limit':100}),('/api/leader-item',{'market':'US','code':'../../bad'}),('/api/leader-validate',{'market':'KR','code':''})])
def test_invalid_input(client,route,body):assert client.post(route,json=body).status_code==400

@pytest.mark.parametrize('route',['/api/leader-scan','/api/leader-item','/api/leader-validate','/api/leader-replay'])
def test_pin_guard(client,monkeypatch,route):
    monkeypatch.setattr(server,'APP_PIN','1234');assert client.post(route,json={}).status_code==401

def test_discovery_independent_partial_failure(client,monkeypatch):
    def kr(s,n):raise RuntimeError('KR source down')
    monkeypatch.setattr(md,'kr_risers',kr)
    monkeypatch.setattr(md,'us_risers',lambda n:[{'code':'NVDA','name':'Nvidia','market':'US','price':100,'volume':2e6,'turnover_native':2e8,'change_pct':8}])
    d=client.get('/api/surge-stocks').get_json()
    assert d['ok'] and len(d['items'])==1 and d['items'][0]['market']=='US'
    assert len(d['errors'])==2

def test_no_qualifying_discovery_is_reference(monkeypatch):
    monkeypatch.setattr(md,'kr_risers',lambda s,n:[])
    monkeypatch.setattr(md,'us_risers',lambda n:[{'code':'NVDA','name':'Nvidia','market':'US','price':100,'volume':2e6,'turnover_native':2e8,'change_pct':2}])
    d=md.discover();assert not d['items'] and d['near_items'][0]['reference_only']

def test_naver_later_columns_not_turnover(monkeypatch):
    class Resp:
        encoding='euc-kr'
        text='<table class="type_2"><tr><td>1</td><td><a href="/item/main.naver?code=005930">삼성전자</a></td><td>70,000</td><td>2000</td><td>+7.00%</td><td>2,000,000</td><td>69000</td><td>72000</td><td>68000</td></tr></table>'
        def raise_for_status(self):pass
        def json(self):raise ValueError('no mobile')
    monkeypatch.setattr(md.requests,'get',lambda *a,**k:Resp())
    r=md.kr_risers(0,20)[0];assert r['turnover_native']==70000*2e6
    assert r['quote_time'] is None

def test_us_equity_region_currency_exchange_filtered(monkeypatch):
    base={'symbol':'NVDA','exchange':'NMS','quoteType':'EQUITY','currency':'USD','regularMarketPrice':100,'regularMarketChangePercent':8,'regularMarketVolume':2e6,'regularMarketTime':1790594400}
    monkeypatch.setattr(md.yf,'screen',lambda *a,**k:{'quotes':[base,{**base,'symbol':'SPY','quoteType':'ETF'},{**base,'exchange':'PNK'},{**base,'currency':'CAD'}]})
    rows=md.us_risers(20);assert len(rows)==1 and rows[0]['code']=='NVDA'
    assert rows[0]['quote_time']

def test_scan_endpoint_and_replay(client,monkeypatch):
    now,df,e,c=fixture();r=evaluate('005930','KR',df,e,c,now)
    monkeypatch.setattr(ls,'scan',lambda seeds,limit:{'items':[r],'errors':[],'scope':'bounded_seed_scan'})
    d=client.post('/api/leader-scan',json={'market':'KR'}).get_json();assert d['ok']
    check=client.post('/api/leader-replay',json={'market':'KR','code':'005930'}).get_json()
    assert check['matched'] and check['input_sha256']==r['input_sha256']

def test_evidence_cannot_be_injected_via_browser(client,monkeypatch):
    seen=[]
    def scan(seeds,limit):seen.extend(seeds);return {'items':[],'errors':[]}
    monkeypatch.setattr(ls,'scan',scan)
    client.post('/api/leader-scan',json={'candidates':[{'code':'FAKE','risk':{'verified':True}}],'limit':12})
    assert seen and not any(s['code']=='FAKE' for s in seen)

def test_shell_revalidates_api_nostore(client):
    assert 'no-cache' in client.get('/static/market_leader.js').headers['Cache-Control']
    assert 'no-cache' in client.get('/static/trade_decision.js').headers['Cache-Control']
    assert client.get('/health').status_code==200
    assert client.post('/api/leader-replay',json={}).headers['Cache-Control']=='no-store'

def test_html_ids_and_js_references(client):
    import re
    h=client.get('/').get_data(as_text=True);ids=re.findall(r'\bid="([^"]+)"',h)
    assert len(ids)==len(set(ids))
    code=''.join((Path(__file__).parents[1]/'static'/p).read_text() for p in ['app.js','trade_decision.js','market_leader.js'])
    refs=set(re.findall(r"\$\('([A-Za-z][A-Za-z0-9]*)'\)",code))
    assert not (refs-set(ids)), refs-set(ids)

def test_state_store_reload_backup(tmp_path):
    from state_store import StateStore
    s=StateStore(str(tmp_path));p=str(tmp_path/'state.json');b=str(tmp_path/'backup.json')
    s.write('test',{'rows':[{'code':'NVDA'}]},p,b)
    s.write('test',{'rows':[{'code':'005930'}]},p,b)
    assert StateStore(str(tmp_path)).read('test',p,b)['rows'][0]['code']=='005930'
    Path(p).write_text('broken')
    assert StateStore(str(tmp_path)).read('test',p,b)['rows'][0]['code']=='NVDA'

def test_adjustment_whole_ohlc(monkeypatch):
    _,df,_,_=fixture('US');df['Adj Close']=df.Close*.5
    monkeypatch.setattr(engine,'_load_price',lambda *a:df)
    out,verified=ls.native_bars('NVDA','US')
    assert verified and out.High.iloc[-1]==df.High.iloc[-1]*.5
    assert out.Low.iloc[-1]<=out.Close.iloc[-1]<=out.High.iloc[-1]

def test_current_bar_date_when_preopen():
    from datetime import datetime,timezone
    assert ls.expected_session('US',datetime(2026,9,28,12,tzinfo=timezone.utc))=='2026-09-25'

def test_unverified_adjustment_backtest(client,monkeypatch):
    _,df,_,_=fixture();monkeypatch.setattr(ls,'native_bars',lambda *a:(df,False))
    d=client.post('/api/leader-validate',json={'market':'KR','code':'005930'}).get_json()
    assert d['data']['status']=='unverified_adjustment'

@pytest.mark.parametrize('headline,positive', [('공급 계약 해지 발표',False),('contract terminated',False),('적자 축소 발표',True),('orderly market',None),('ABC 순위 유지',None)])
def test_news_negation_and_word_boundary(headline,positive):
    score,_,_=engine.classify_news_quality(headline)
    assert (score<=0 if positive is False else score>0 if positive is True else score==0)

def test_us_screener_failure_uses_prior_daily_reference_only(client,monkeypatch):
    monkeypatch.setattr(md,'us_risers',lambda n:(_ for _ in ()).throw(RuntimeError('HTTP429')))
    import time
    with server._cache_lock:
        server._cache['test']={'ts':time.time(),'data':{'results':[{'ok':True,'category':'US','code':'NVDA','name':'Nvidia','price_native':100,'volume':1e6,'current_day_pct':8,'price_as_of':'2026-09-25'}]}}
    try:
        d=client.get('/api/surge-stocks?market=US').get_json()
        assert not d['items'] and d['near_items'][0]['reference_only']
        assert d['near_items'][0]['quote_time'] is None and d['errors']
    finally:server._cache.pop('test',None)
