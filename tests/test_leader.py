from copy import deepcopy
from datetime import datetime, timezone, timedelta
import json
import numpy as np
import pandas as pd
import pytest
from leader_engine import evaluate, replay, rank_population, PROFILES, validate_price_strategy
import market_calendar as mc


def fixture(market='KR'):
    now=datetime(2026,9,28,1 if market=='KR' else 14,0,tzinfo=timezone.utc)
    ix=pd.bdate_range(end='2026-09-28',periods=300)
    scale=100 if market=='KR' else 1
    c=np.linspace(50,100,300)*scale;c[-1]=102.5*scale
    frame=pd.DataFrame({'Open':c*.998,'High':c*1.01,'Low':c*.99,'Close':c,'Volume':2e6},index=ix)
    frame.loc[ix[-1],'Volume']=4e6
    evidence={'adjustment_verified':True,'quote_time':now.isoformat(),'quote_session':'regular','quote_price':float(c[-1]),
       'matched_volume':{'verified':True,'source':'test same-time fixture','as_of':now.isoformat(),'session':'regular','sample_days':20,'current':4e6,'historical_mean':2e6},
       'spread_pct':.1,'earnings_at':(now+timedelta(days=15)).isoformat(),
       'fundamentals':{'basis':'quarterly_yoy','verified':True,'same_quarter_verified':True,'period_end':'2026-06-30','source':'test quarterly fixture','published_at':'2026-08-01','revenue_yoy':.3,'operating_income_yoy':.4,'eps_yoy':.4,'previous_eps_yoy':.3},
       'risk':{'verified':True,'source':'test official risk fixture','as_of':now.isoformat(),'flags':{k:False for k in PROFILES[market]['required_risks']}}}
    ctx={'benchmark_trend':True,'industry_trend':True,'rs_percentile':95,'rs_scope':'verified_full_universe','rs_sample':2000,'expected_session_date':'2026-09-28'}
    return now,frame,evidence,ctx

@pytest.mark.parametrize('market',['KR','US'])
def test_complete_and_replay(market):
    now,df,e,ctx=fixture(market);r=evaluate('TEST',market,df,e,ctx,now)
    assert r['state']=='review',r['gates']
    assert 85<=r['score']<=100
    z=replay(json.loads(json.dumps(r['audit_input'])))
    assert z['input_sha256']==r['input_sha256']
    assert z['gates']==r['gates'] and z['score']==r['score']

@pytest.mark.parametrize('market',['KR','US'])
@pytest.mark.parametrize('missing',['risk','fundamentals','quote_time','quote_price','matched_volume','spread_pct','earnings_at'])
def test_missing_cannot_buy(market,missing):
    now,df,e,c=fixture(market);e.pop(missing);r=evaluate('T',market,df,e,c,now)
    assert r['state']!='review'
    assert any(x['status']=='UNKNOWN' for x in r['gates'])

@pytest.mark.parametrize('market',['KR','US'])
def test_sample_rank_cannot_claim_universe(market):
    now,df,e,c=fixture(market);c.update(rs_scope='sample',rs_sample=12)
    r=evaluate('T',market,df,e,c,now)
    assert next(x for x in r['gates'] if x['key']=='relative_strength')['status']=='UNKNOWN'
    assert r['state']=='unverified'

@pytest.mark.parametrize('market',['KR','US'])
def test_verified_risk_excludes(market):
    now,df,e,c=fixture(market);e['risk']['flags']['suspended']=True
    r=evaluate('T',market,df,e,c,now);assert r['state']=='excluded'

@pytest.mark.parametrize('market',['KR','US'])
def test_stale_risk_and_future_quote_fail(market):
    now,df,e,c=fixture(market);e['risk']['as_of']=(now-timedelta(days=2)).isoformat();e['quote_time']=(now+timedelta(seconds=10)).isoformat()
    r=evaluate('T',market,df,e,c,now);assert r['state']!='review'
    assert next(x for x in r['gates'] if x['key']=='live_quote')['status']=='FAIL'

@pytest.mark.parametrize('bad',['nan','negative','ohlc','duplicate','future','short'])
def test_bad_bars_cannot_buy(bad):
    now,df,e,c=fixture()
    if bad=='nan':df.iloc[-1,0]=np.nan
    if bad=='negative':df.iloc[-1,3]=-1
    if bad=='ohlc':df.iloc[-1,1]=1
    if bad=='duplicate':df.index=list(df.index[:-1])+[df.index[-2]]
    if bad=='future':df.index=list(df.index[:-1])+[pd.Timestamp('2026-09-29')]
    if bad=='short':df=df.tail(100)
    r=evaluate('T','KR',df,e,c,now);assert r['state']!='review'
    assert next(x for x in r['gates'] if x['key']=='bars')['status']=='FAIL'

@pytest.mark.parametrize('market',['KR','US'])
def test_current_bar_excluded_from_pivot_and_mean_volume(market):
    now,df,e,c=fixture(market);r=evaluate('T',market,df,e,c,now)
    assert r['metrics']['pivot']==df.High.iloc[-61:-1].max()
    assert r['metrics']['rvol_daily_raw']==2
    assert r['metrics']['rvol']==2

@pytest.mark.parametrize('market',['KR','US'])
def test_missing_eps_and_summary_not_eps(market):
    now,df,e,c=fixture(market);e['fundamentals'].pop('eps_yoy');e['fundamentals']['earnings_growth']=100
    r=evaluate('T',market,df,e,c,now)
    assert r['components']['F']['points'] is None and r['state']!='review'

@pytest.mark.parametrize('market',['KR','US'])
def test_closed_market_reference(market):
    now,df,e,c=fixture(market);now=now.replace(hour=22 if market=='KR' else 21)
    assert evaluate('T',market,df,e,c,now)['state']=='reference'

def test_profiles_not_identical():
    assert PROFILES['KR']['chase_pct']==25 and PROFILES['US']['chase_pct'] is None
    assert 'investment_warning' not in PROFILES['US']['required_risks']
    assert PROFILES['KR']['currency']=='KRW' and PROFILES['US']['currency']=='USD'

def test_no_fake_singleton_rank_or_all_equal():
    _,df,_,_=fixture();assert rank_population({'a':df})=={}
    assert rank_population({'a':df,'b':df.copy()})=={}

def test_rank_ties_and_market_separate():
    _,df,_,_=fixture();b=df.copy();b.Close=np.linspace(90,100,len(b))
    ranks=rank_population({'a':df,'b':b,'c':b.copy()})
    assert ranks['b']==ranks['c'] and ranks['a']>ranks['b']

@pytest.mark.parametrize('market,t,expected',[
 ('KR','2026-09-28T00:00:00+00:00',True),('KR','2026-09-28T06:30:00+00:00',False),
 ('US','2026-09-28T13:30:00+00:00',True),('US','2026-09-28T20:00:00+00:00',False),
 ('US','2026-11-27T18:00:00+00:00',False),('US','2026-12-28T14:30:00+00:00',True),
 ('KR','2026-10-04T01:00:00+00:00',False),('US','2026-07-03T14:00:00+00:00',False)])
def test_calendar_boundaries_dst_holidays(market,t,expected):
    assert mc.market_session(market,datetime.fromisoformat(t))['open'] is expected

def test_technical_validation_scope_and_future_invariance():
    _,df,_,_=fixture();r=validate_price_strategy(df,'KR')
    assert r['status']=='technical_only' and r['holdout_start']==str(df.index[252])
    assert '전체 K/US-LEADER 승률 아님' in r['note']
    assert all(t['entry_date']>t['signal_date'] for t in r['trades'])

def test_penalty_kr25_vs_us_atr():
    now,df,e,c=fixture();df.iloc[-1,0:4]=[13000,13100,12900,13000]
    r=evaluate('T','KR',df,e,c,now);assert r['state']=='excluded'
    assert next(g for g in r['gates'] if g['key']=='heat')['status']=='FAIL'

@pytest.mark.parametrize('market',['KR','US'])
def test_no_growth_from_negative_base(market):
    now,df,e,c=fixture(market);e['fundamentals']['loss']=True
    assert evaluate('T',market,df,e,c,now)['state']!='review'

@pytest.mark.parametrize('value',[float('nan'),float('inf'),True])
def test_invalid_numeric_evidence_does_not_pass(value):
    now,df,e,c=fixture();e['spread_pct']=value
    # Non-finite values rejected, never accidentally become PASS. JSON hash must remain strict.
    if isinstance(value,float):
        with pytest.raises(ValueError):evaluate('T','KR',df,e,c,now)
    else:assert evaluate('T','KR',df,e,c,now)['state']!='review'

def traded_bars():
    ix=pd.bdate_range(end='2026-09-28',periods=450)
    c=np.linspace(5000,10000,450)
    df=pd.DataFrame({'Open':c,'High':c*1.01,'Low':c*.99,'Close':c,'Volume':2e6},index=ix)
    i=330;v=float(df.Close.iloc[i-1])*1.03
    df.iloc[i,0:4]=[v,v*1.01,v*.99,v];df.iloc[i,4]=4e6
    return df,i

def test_backtest_ambiguous_day_stop_first_and_next_open():
    df,i=traded_bars();entry=float(df.Open.iloc[i+1]);df.iloc[i+1,1]=entry*1.5;df.iloc[i+1,2]=entry*.5
    r=validate_price_strategy(df,'KR');assert r['sample']>=1
    t=r['trades'][0];assert t['signal_date']==str(df.index[i]) and t['entry_date']==str(df.index[i+1])
    assert t['entry']==entry and t['reason']=='stop_or_ambiguous' and t['net_pct']<0

def test_backtest_gap_below_stop_and_cost():
    df,i=traded_bars();entry=float(df.Open.iloc[i+1]);v=entry*.8;df.iloc[i+2,0:4]=[v,v*1.01,v*.99,v]
    a=validate_price_strategy(df,'KR',cost_pct=0);b=validate_price_strategy(df,'KR',cost_pct=.3)
    assert a['trades'][0]['reason']=='gap_stop' and a['trades'][0]['exit']==v
    assert abs(a['trades'][0]['net_pct']-b['trades'][0]['net_pct']-.3)<.001

def test_no_future_data_changes_past_closed_trade():
    df,i=traded_bars();v=float(df.Open.iloc[i+1]);df.iloc[i+1,2]=v*.5
    a=validate_price_strategy(df,'KR');changed=df.copy()
    changed.iloc[i+20:,0:4]*=3
    b=validate_price_strategy(changed,'KR')
    assert a['trades'][0]==b['trades'][0]

def test_kr_and_us_growth_thresholds_are_distinct():
    for market in ['KR','US']:
        now,df,e,c=fixture(market);e['fundamentals'].update(revenue_yoy=.15,eps_yoy=.21,operating_income_yoy=.21)
        r=evaluate('T',market,df,e,c,now)
        g=next(g for g in r['gates'] if g['key']=='fundamentals')
        assert g['status']==('PASS' if market=='KR' else 'FAIL')

def test_native_liquidity_not_exchange_rate():
    now,df,e,c=fixture('US');df.Volume=100000;df.iloc[-1,4]=200000
    r=evaluate('T','US',df,e,c,now)
    assert next(g for g in r['gates'] if g['key']=='liquidity')['status']=='PASS'
    now2,_,e2,c2=fixture('KR');r=evaluate('T','KR',df,e2,c2,now2)
    assert next(g for g in r['gates'] if g['key']=='liquidity')['status']=='FAIL'

def test_us_has_no_fixed_25pct_korean_limit():
    results={}
    for market in ['KR','US']:
        now,df,e,c=fixture(market);df.High=df.Close*1.5;df.Low=df.Close*.5
        v=df.Close.iloc[-2]*1.26;df.iloc[-1,0:4]=[v,v*1.5,v*.5,v]
        results[market]=next(g['status'] for g in evaluate('T',market,df,e,c,now)['gates'] if g['key']=='heat')
    assert results=={'KR':'FAIL','US':'PASS'}


@pytest.mark.parametrize('field,value',[
    ('verified',False),('same_quarter_verified',False),('published_at',None)
])
def test_unverified_or_unfiled_fundamentals_cannot_pass(field,value):
    now,df,e,c=fixture('US')
    e['fundamentals'][field]=value
    r=evaluate('T','US',df,e,c,now)
    gate=next(x for x in r['gates'] if x['key']=='fundamentals')
    assert gate['status']=='UNKNOWN'
    assert r['state']!='review'


def test_secondary_provider_quarterly_data_cannot_pass():
    now,df,e,c=fixture('US')
    e['fundamentals'].update(basis='secondary_unverified',verified=False,
                             same_quarter_verified=False,published_at=None)
    r=evaluate('T','US',df,e,c,now)
    assert next(x for x in r['gates'] if x['key']=='fundamentals')['status']=='UNKNOWN'
    assert r['components']['F']['points'] is None


@pytest.mark.parametrize('market',['KR','US'])
@pytest.mark.parametrize('factor,price_status,alignment_status',[(0,'FAIL','UNKNOWN'),(-1,'FAIL','UNKNOWN'),(1.004,'PASS','PASS'),(1.006,'PASS','FAIL'),(None,'UNKNOWN','UNKNOWN')])
def test_quote_quality(market,factor,price_status,alignment_status):
    now,df,e,c=fixture(market)
    e['quote_price']=None if factor is None else float(df.Close.iloc[-1])*factor
    r=evaluate('T',market,df,e,c,now)
    gates={g['key']:g['status'] for g in r['gates']}
    assert gates['quote_price']==price_status
    assert gates['quote_alignment']==alignment_status
    assert r['metrics']['quote_age_seconds']==0
    assert r['metrics']['quote_time']==now.isoformat()
    assert (r['state']=='review')==(alignment_status=='PASS')
