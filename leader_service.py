"""Provider boundary and bounded, cached scans. Pure calculations live in leader_engine."""
import concurrent.futures
import json
import os
from datetime import datetime, timezone, timedelta
from urllib.parse import urlparse

import pandas as pd
import yfinance as yf
import engine
import market_calendar
import auto_evidence
import public_fundamentals
from leader_engine import evaluate, rank_population, finite

_CACHE = engine._TTLCache(90, maxsize=96)
_FUND = engine._TTLCache(1800, maxsize=128)
_ADJUSTED = engine._TTLCache(90,maxsize=160)


def expected_session(market, now):
    tz=market_calendar.ET if market=='US' else market_calendar.KST
    day=now.astimezone(tz).date()
    s=market_calendar.market_session(market,now)
    if s['state'] in {'pre_wait','preopen','premarket'}: day-=timedelta(days=1)
    for _ in range(15):
        if day.weekday()<5 and not market_calendar.is_holiday(market,str(day)): return str(day)
        day-=timedelta(days=1)
    return None


def verified_evidence(code, market, now):
    """Optional server-owned reviewed source file. Never accept PASS flags from browsers.
    JSON file itself is a reviewed import, not an automatic official API feed.
    """
    path=os.environ.get('LEADER_EVIDENCE_FILE','')
    if not path: return {}
    try:
        with open(path,encoding='utf-8') as f: data=json.load(f)
        record=data.get('items',{}).get(f'{market}:{code}',{})
        return record if isinstance(record,dict) else {}
    except (ValueError,OSError): return {}


def quarterly_fundamentals(code,market):
    """Prefer filed SEC facts; Yahoo quarterly tables remain explicitly unverified."""
    def load():
        if market == 'US':
            official = public_fundamentals.fetch_us_sec_quarterly_fundamentals(code)
            if (isinstance(official, dict) and official.get('verified') is True and
                official.get('same_quarter_verified') is True and
                official.get('basis') == 'quarterly_yoy' and
                official.get('published_at')):
                return official

        # Secondary provider data may help explain a company, but it is never
        # eligible to satisfy the verified quarterly-fundamentals gate.
        for symbol in engine._yahoo_symbol_candidates(code,market):
            try:
                t=yf.Ticker(symbol);q=t.quarterly_income_stmt
                if q is None or q.empty: continue
                cols=sorted(q.columns,reverse=True)
                latest=cols[0]
                def growth(col,labels):
                    same=[x for x in cols if 330 <= (pd.Timestamp(col)-pd.Timestamp(x)).days <= 400]
                    if not same: return None
                    old=min(same,key=lambda x:abs((pd.Timestamp(col)-pd.Timestamp(x)).days-365))
                    for label in labels:
                        if label not in q.index: continue
                        a,b=finite(q.loc[label,col]),finite(q.loc[label,old])
                        if a is not None and b is not None and b>0: return a/b-1
                    return None
                ni=finite(q.loc['Net Income',latest]) if 'Net Income' in q.index else None
                return {'basis':'secondary_unverified','verified':False,
                     'period_end':pd.Timestamp(latest).isoformat(),
                     'source':f'https://finance.yahoo.com/quote/{symbol}/financials/',
                     'published_at':None,'revenue_yoy':growth(latest,['Total Revenue']),
                     'operating_income_yoy':growth(latest,['Operating Income']),
                     'eps_yoy':growth(latest,['Diluted EPS','Basic EPS']),
                     'previous_eps_yoy':growth(cols[1],['Diluted EPS','Basic EPS']) if len(cols)>1 else None,
                     'loss':ni<0 if ni is not None else None,
                     'note':'보조 공급자 분기표. 공식 공시·발표시점 미검증이므로 매수 재무 게이트 통과에 사용할 수 없음.'}
            except Exception: continue
        return {}
    return dict(_FUND.get_or_set(f'{market}:{code}',load,accept=lambda r:bool(r)))


def benchmark_context(market,exchange):
    key='^IXIC' if market=='US' and exchange in {'NASDAQ','NMS','NGM','NCM'} else ('^GSPC' if market=='US' else ('KQ11' if exchange=='KOSDAQ' else 'KS11'))
    def load():
        try:
            df=(yf.Ticker(key).history(period='1y',auto_adjust=True) if market=='US'
                else engine.fdr.DataReader(key,(pd.Timestamp.now()-pd.Timedelta(days=400)).strftime('%Y-%m-%d')))
            if df is None or len(df)<200: return None
            c=df.Close
            return bool(c.iloc[-1]>c.tail(50).mean()>c.tail(200).mean())
        except Exception: return None
    return key,_CACHE.get_or_set('benchmark:'+key,load,accept=lambda r:r is not None)


def native_bars(code,market):
    """Use existing price cache; adjust all OHLC consistently when Adj Close is present."""
    df=engine._load_price(code,market)
    verified=False
    if df is not None and not df.empty and 'Adj Close' in df:
        ratio=df['Adj Close']/df.Close
        if ratio.notna().all() and (ratio>0).all():
            df=df.copy()
            for k in ['Open','High','Low','Close']: df[k]*=ratio
            verified=True
    if not verified:
        # Automatically try an explicitly adjusted provider rather than requiring a file import.
        for symbol in engine._yahoo_symbol_candidates(code,market):
            try:
                def load():return yf.Ticker(symbol).history(period='2y',auto_adjust=True,timeout=8)
                adjusted=_ADJUSTED.get_or_set(symbol,load,accept=lambda r:r is not None and not r.empty)
                if adjusted is not None and len(adjusted)>=252:
                    df=adjusted;verified=True;break
            except Exception:continue
    return df,verified


def scan(candidates,limit=12,now=None):
    now=now or datetime.now(timezone.utc)
    # Seeded scan is intentionally bounded, and NOT labelled whole-market scan.
    selected=[];seen=set()
    for market in ('KR','US'):
        group=[c for c in candidates if c.get('market')==market][:limit]
        for c in group:
            code=str(c.get('code','')).upper(); key=f'{market}:{code}'
            if not code or key in seen: continue
            seen.add(key);selected.append({**c,'code':code})
    frames={};adjustments={};errors=[]
    def price(c): return c,native_bars(c['code'],c['market'])
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        for f in concurrent.futures.as_completed([ex.submit(price,c) for c in selected]):
            try:
                c,(df,adj)=f.result();k=f"{c['market']}:{c['code']}"
                if df is None or df.empty: errors.append({'market':c['market'],'code':c['code'],'error':'가격 수신 실패'})
                else: frames[k]=df;adjustments[k]=adj
            except Exception as exc: errors.append({'error':str(exc)[:120]})
    ranks={m:rank_population({k:v for k,v in frames.items() if k.startswith(m+':')}) for m in ('KR','US')}
    def one(c):
        m,code=c['market'],c['code'];k=f'{m}:{code}'
        auto=auto_evidence.collect(code,m,now)
        reviewed=verified_evidence(code,m,now)
        e={**auto,**reviewed}
        # A fresh positive official halt cannot be hidden by a manual false flag.
        if (auto.get('risk') or {}).get('flags',{}).get('suspended') is True:
            e['risk']=auto['risk']
        if 'fundamentals' not in e: e['fundamentals']=quarterly_fundamentals(code,m)
        e['adjustment_verified']=adjustments.get(k,False)
        e['discovery']={'change_pct':c.get('change_pct'),'as_of':c.get('quote_time')}
        if c.get('quote_time'):
            e['quote_time']=c.get('quote_time');e['quote_session']=c.get('quote_session')
        bm_key,bm=benchmark_context(m,c.get('exchange'))
        ctx={'benchmark':bm_key,'benchmark_trend':bm,'industry_trend':e.get('industry_trend'),'industry_proxy':e.get('industry_proxy'),
             'rs_percentile':ranks[m].get(k),'rs_scope':'sample','rs_sample':len(ranks[m]),
             'expected_session_date':expected_session(m,now)}
        # A server-admin reviewed full-universe snapshot can replace sample rank.
        pop=e.get('population') or {}
        at=pd.to_datetime(pop.get('as_of'),utc=True,errors='coerce')
        allowed={'KR':{'kind.krx.co.kr','data.krx.co.kr'},'US':{'www.nasdaq.com','www.nyse.com'}}
        source_host=urlparse(str(pop.get('source',''))).hostname
        size=finite(pop.get('population_size'));rs=finite(pop.get('percentile'))
        if (pop.get('verified') is True and pop.get('complete') is True and source_host in allowed[m] and
            pop.get('market')==m and rs is not None and 0<=rs<=100 and size is not None and size>=100 and
            not pd.isna(at) and 0<=(pd.Timestamp(now)-at).total_seconds()<=86400):
            ctx.update(rs_scope='verified_full_universe',rs_percentile=rs,rs_sample=int(size))
        r=evaluate(code,m,frames.get(k),e,ctx,now)
        gate_status={g.get('key'):g.get('status') for g in r.get('gates',[])}
        r['quote_price']=e.get('quote_price')
        r['quote_time']=e.get('quote_time')
        r['quote_session']=e.get('quote_session')
        r['quote_price_verified']=bool(gate_status.get('live_quote')=='PASS' and
                                        gate_status.get('quote_alignment')=='PASS' and
                                        finite(e.get('quote_price')) is not None)
        r['name']=c.get('name') or code;r['exchange']=c.get('exchange');r['seed_sources']=c.get('sources',[])
        r['auto_sources']=auto.get('auto_sources',[]);r['auto_errors']=auto.get('auto_errors',[])
        return r
    rows=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as ex:
        futures={ex.submit(one,c):c for c in selected}
        for f in concurrent.futures.as_completed(futures):
            try: rows.append(f.result())
            except Exception as exc:
                c=futures[f];errors.append({'market':c['market'],'code':c['code'],'error':str(exc)[:120]})
    rows.sort(key=lambda r:(r['state']=='review',r['score']),reverse=True)
    return {'items':rows,'errors':errors,'generated_at':now.isoformat(),'scope':'bounded_seed_scan',
            'scope_note':f'시장별 최대 {limit}개 탐색 후보 분석. 전체시장 스캔 아님. 전체 RS/공식 위험 자료 미확인 시 관찰로 제한.',
            'counts':{m:sum(c['market']==m for c in selected) for m in ('KR','US')}}
