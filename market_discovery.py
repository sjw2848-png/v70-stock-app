"""Two independent discovery markets. Discovery is never an execution signal."""
import concurrent.futures
from datetime import datetime, timezone
import re

import requests
from lxml import html
import yfinance as yf
from leader_engine import finite


def normal_equity(name,market,code=''):
    name=str(name or '')
    if market=='KR':
        return not (re.search(r'(스팩|SPAC|ETN|ETF|리츠|우B?$|우선주)',name,re.I) or
                    re.match(r'^(KODEX|TIGER|KOSEF|ACE|RISE|SOL|HANARO|PLUS|TIMEFOLIO|1Q|KIWOOM)\b',name,re.I))
    return bool(re.fullmatch(r'[A-Z][A-Z0-9.-]{0,12}',str(code))) and not bool(re.search(r'\b(ETF|ETN|Warrant|Units|SPAC)\b',name,re.I))


def kr_risers(sosok,limit):
    headers={'User-Agent':'Mozilla/5.0','Referer':'https://finance.naver.com/'}
    # Mobile endpoint is unofficial; failure falls back to legacy HTML.
    exchange='KOSPI' if sosok==0 else 'KOSDAQ'; out=[]
    try:
        r=requests.get(f'https://m.stock.naver.com/api/stocks/up/{exchange}',
                       params={'page':1,'pageSize':80,'sortType':'up'},headers=headers,timeout=8)
        r.raise_for_status();data=r.json();rows=data.get('stocks') or data.get('stockList') or []
        for x in rows:
            code=x.get('itemCode');name=x.get('stockName')
            price=finite(str(x.get('closePrice','')).replace(',',''))
            change=finite(str(x.get('fluctuationsRatio','')).replace(',',''))
            vol=finite(str(x.get('accumulatedTradingVolume','')).replace(',',''))
            reported=finite(str(x.get('accumulatedTradingValue') or x.get('accumulatedTradingAmount') or '').replace(',',''))
            if code and price and change is not None and vol and change>0:
                turnover=reported if reported is not None and reported>0 else price*vol
                out.append({'code':code,'name':name or code,'market':'KR','exchange':exchange,
                            'price':price,'volume':vol,'change_pct':change,
                            'turnover_native':turnover,'turnover_krw':turnover,
                            'turnover_kind':'reported_turnover' if reported is not None and reported>0 else 'price_times_volume_approx',
                            'turnover_reported':bool(reported is not None and reported>0),
                            'quote_time':None,'quote_session':'unknown','source':'Naver mobile (unofficial)'})
        if out: return sorted(out,key=lambda x:x['change_pct'],reverse=True)[:limit]
    except (requests.RequestException,ValueError,AttributeError,TypeError): pass
    r=requests.get(f'https://finance.naver.com/sise/sise_rise.naver?sosok={sosok}',headers=headers,timeout=8)
    r.raise_for_status();r.encoding='euc-kr';tree=html.fromstring(r.text)
    for tr in tree.xpath('//table[contains(@class,"type_2")]//tr'):
        anchors=tr.xpath('.//a[contains(@href,"code=")]')
        if not anchors: continue
        a=anchors[0];match=re.search(r'code=([0-9A-Z]{6})',a.get('href',''));cells=[' '.join(t.itertext()).strip() for t in tr.xpath('./td')]
        if not match or len(cells)<6: continue
        def number(i): return finite(cells[i].replace(',','').replace('%','').replace('+',''))
        price,change,volume=number(2),number(4),number(5)
        if not price or change is None or not volume: continue
        # Rise table's later columns can be low/PER/ROE, NOT 거래대금.
        out.append({'code':match[1],'name':' '.join(a.itertext()).strip(),'market':'KR','exchange':exchange,
                    'price':price,'change_pct':change,'volume':volume,'turnover_native':price*volume,
                    'turnover_krw':price*volume,'turnover_kind':'price_times_volume_approx',
                    'quote_time':None,'quote_session':'unknown','source':'Naver HTML (unofficial)'})
    return sorted(out,key=lambda x:x['change_pct'],reverse=True)[:limit]


def us_risers(limit):
    # Public Yahoo screener covers a subset; never claim all US stocks were scanned.
    q=yf.EquityQuery('and',[yf.EquityQuery('eq',['region','us']),yf.EquityQuery('gt',['percentchange',0]),
                          yf.EquityQuery('gt',['dayvolume',100000])])
    try:
        data=yf.screen(q,size=min(limit,100),sortField='percentchange',sortAsc=False)
        if not isinstance(data,dict) or not data.get('quotes'):
            data=yf.screen('day_gainers',count=min(limit,100))
    except Exception:
        data=yf.screen('day_gainers',count=min(limit,100))
    raw=data.get('quotes',[]) if isinstance(data,dict) else []
    out=[]
    for x in raw:
        code=str(x.get('symbol','')).upper();ex=x.get('exchange','')
        if ex not in {'NMS','NGM','NCM','NYQ','ASE','NASDAQ','NYSE'}: continue
        if x.get('quoteType')!='EQUITY' or x.get('currency')!='USD': continue
        price,change,volume=[finite(x.get(k)) for k in ('regularMarketPrice','regularMarketChangePercent','regularMarketVolume')]
        if not price or change is None or volume is None or change<=0: continue
        ts=finite(x.get('regularMarketTime'))
        out.append({'code':code,'name':x.get('shortName') or x.get('longName') or code,'market':'US','exchange':ex,
                    'price':price,'change_pct':change,'volume':volume,'turnover_native':price*volume,
                    'turnover_kind':'price_times_volume_approx','turnover_reported':False,'currency':'USD','source':'Yahoo equity screener',
                    'quote_time':datetime.fromtimestamp(ts,timezone.utc).isoformat() if ts else None,
                    'quote_session':'regular'})
    return out[:limit]


def discover(market='ALL',min_change=2,min_kr_turnover=1e9,min_us_turnover=1e7,limit=30,common_only=True):
    jobs=[]
    if market in {'ALL','KR','KOSPI'}:jobs.append(('KOSPI',lambda:kr_risers(0,80)))
    if market in {'ALL','KR','KOSDAQ'}:jobs.append(('KOSDAQ',lambda:kr_risers(1,80)))
    if market in {'ALL','US'}:jobs.append(('US',lambda:us_risers(100)))
    raw=[];errors=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        fs={ex.submit(fn):name for name,fn in jobs}
        for f,name in fs.items():
            try:raw+=f.result()
            except Exception as exc:errors.append({'source':name,'error':str(exc)[:180]})
    if common_only:raw=[r for r in raw if normal_equity(r.get('name'),r['market'],r['code'])]
    selected=[];near=[];counts={}
    for m in ('KR','US'):
        rows=sorted([r for r in raw if r['market']==m],key=lambda r:r['change_pct'],reverse=True)
        unique={r['code']:r for r in reversed(rows)};rows=sorted(unique.values(),key=lambda r:r['change_pct'],reverse=True)
        threshold=min_us_turnover if m=='US' else min_kr_turnover
        good=[r for r in rows if r['change_pct']>=min_change and r['turnover_native']>=threshold]
        selected+=good[:limit]
        if not good:near += [{**r,'reference_only':True} for r in rows[:5]]
        counts[m]={'source_rows':len(rows),'qualified':len(good),'shown':min(len(good),limit)}
    return {'items':selected,'near_items':near,'errors':errors,'counts':counts,
            'generated_at':datetime.now(timezone.utc).isoformat(),
            'filters':{'market':market,'min_change_pct':min_change,'min_turnover_eok':min_kr_turnover/1e8,
                       'min_us_turnover_million':min_us_turnover/1e6,'limit':limit,'common_only':common_only},
            'source_note':'한국 Naver 비공식 목록 / 미국 Yahoo 스크리너. 전체시장 전수 아님. turnover_reported=true인 항목만 제공사가 보고한 거래대금이며, 나머지는 가격×거래량 근사값으로 필터 참고용. 조회시각과 시세시각은 다를 수 있고 프리·애프터 시세 미지원.'}
