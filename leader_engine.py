"""Deterministic KR/US leader research model. No provider I/O, no win probability.

All thresholds except exchange mechanics are app hypotheses, not trader-authored
rules. Missing critical evidence is UNKNOWN and cannot become a buy review.
"""
import hashlib
import json
import math
from datetime import datetime, timezone

import numpy as np
import pandas as pd
from market_calendar import market_session, KST, ET

MODEL_VERSION = 'leader-1.2.0'
PROFILES = {
    'KR': {'name': 'K-LEADER 100', 'currency': 'KRW', 'min_turnover': 1e9,
           'min_price': 1000, 'chase_pct': 25, 'heat_steps': [(8, 3), (12, 8), (20, 15)],
           'required_risks': ['suspended', 'administrative', 'investment_warning',
                              'investment_risk', 'short_term_overheated', 'audit_issue', 'dilution'],
           'mechanics': 'KRX 일반 보통주 기준 ±30% 가격제한. 신규상장 등 예외 제외. NXT 미지원'},
    'US': {'name': 'US-LEADER 100', 'currency': 'USD', 'min_turnover': 1e7,
           'min_price': 5, 'chase_pct': None, 'heat_steps': [],
           'required_risks': ['suspended', 'sec_halt', 'delisting', 'audit_issue', 'dilution'],
           'mechanics': 'NYSE/Nasdaq 정규장 기준. KRX ±30% 상한 적용 없음. LULD/SEC 거래정지 별도'},
}
WEIGHTS = {'M': 15, 'T': 20, 'RS': 15, 'B': 20, 'V': 10, 'F': 15, 'C': 5}


def finite(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (ValueError, TypeError):
        return None


def timestamp(value):
    try:
        d = pd.Timestamp(value)
        return None if pd.isna(d) else (d.tz_localize('UTC') if d.tzinfo is None else d.tz_convert('UTC'))
    except Exception:
        return None


def momentum(df):
    """Proposed weighted returns; not IBD's proprietary RS Rating."""
    if df is None or len(df) < 127:
        return None
    c = df.Close
    values = [finite(c.iloc[-1] / c.iloc[-n-1] - 1) if c.iloc[-n-1] > 0 else None
              for n in (126, 63, 21, 5)]
    return sum(w * v for w, v in zip((.35, .30, .20, .15), values)) if all(v is not None for v in values) else None


def rank_population(frames):
    """Midrank ties. A singleton/constant universe has no discriminating rank."""
    vals = {k: momentum(v) for k, v in frames.items()}
    vals = {k: v for k, v in vals.items() if v is not None}
    if len(vals) < 2 or len(set(vals.values())) < 2:
        return {}
    s = pd.Series(vals)
    return (((s.rank(method='average') - 1) / (len(s) - 1)) * 100).to_dict()


def clean_bars(df, now, market):
    if df is None or df.empty or not all(c in df for c in ['Open', 'High', 'Low', 'Close', 'Volume']):
        return None, 'OHLCV 누락'
    x = df[['Open', 'High', 'Low', 'Close', 'Volume']].copy()
    idx = pd.DatetimeIndex(x.index)
    if idx.has_duplicates or not idx.is_monotonic_increasing:
        return None, '중복 또는 역순 일봉'
    tz = ET if market == 'US' else KST
    local_dates = idx.tz_convert(tz).date if idx.tz is not None else idx.date
    if any(d > now.astimezone(tz).date() for d in local_dates):
        return None, '미래 일봉 포함'
    x = x.apply(pd.to_numeric, errors='coerce')
    if not np.isfinite(x.to_numpy()).all() or (x[['Open','High','Low','Close']] <= 0).any().any() or (x.Volume < 0).any():
        return None, '비정상/누락 가격·거래량'
    if ((x.High < x[['Open','Low','Close']].max(axis=1)) | (x.Low > x[['Open','High','Close']].min(axis=1))).any():
        return None, 'OHLC 고저 범위 오류'
    return x, None


def evaluate(code, market, df, evidence=None, context=None, now=None):
    """Returns score components, tri-state gates, raw metrics and reproducible audit."""
    if market not in PROFILES:
        raise ValueError('market must be KR or US')
    now = now or datetime.now(timezone.utc)
    if now.tzinfo is None:
        raise ValueError('timezone-aware now required')
    e, ctx, p = evidence or {}, context or {}, PROFILES[market]
    sess = market_session(market, now)
    gates, comp, metrics, reasons = [], {}, {}, []
    def gate(key, test, reason):
        status = 'UNKNOWN' if test is None else ('PASS' if bool(test) else 'FAIL')
        gates.append({'key': key, 'status': status, 'reason': reason})
        if status != 'PASS': reasons.append(reason)
    def component(key, fraction, reason):
        comp[key] = {'points': None if fraction is None else round(WEIGHTS[key]*max(0,min(1,fraction)), 2),
                     'max': WEIGHTS[key], 'reason': reason}
    frame, error = clean_bars(df, now, market)
    gate('bars', False if error else (len(frame) >= 252), error or '252거래일 이상 필요')
    if frame is not None and len(frame) >= 252:
        c = frame.Close
        price = float(c.iloc[-1]); prior = frame.iloc[:-1]
        ma50, ma150, ma200 = [float(c.tail(n).mean()) for n in (50,150,200)]
        ma200_old = float(c.iloc[-220:-20].mean())
        low52, high52 = float(frame.Low.tail(252).min()), float(frame.High.tail(252).max())
        checks = [price > ma50, ma50 > ma150, ma150 > ma200, ma200 > ma200_old,
                  price >= low52*1.3, price >= high52*.75]
        gate('trend', all(checks), '50>150>200일선·200일선 상승·52주 위치')
        component('T', sum(checks)/6, '추세 6조건 통과 비율')
        # Pivot excludes the signal day, avoiding self-referential breakout / lookahead.
        pivot = float(prior.High.tail(60).max())
        distance = (price / pivot-1)*100
        gate('entry', -3 <= distance <= 5, '60일 고점 기준 -3~+5% 진입 검토 범위')
        component('B', 1 if 0 < distance <= 5 else (.65 if -3 <= distance <= 0 else 0),
                  '60일 고점 근사 기준점. VCP/컵앤핸들 검출 주장 안 함')
        avg_volume = float(prior.Volume.tail(20).mean())
        raw_rvol = float(frame.Volume.iloc[-1])/avg_volume if avg_volume > 0 else None
        idx = pd.Timestamp(frame.index[-1]); tz = ET if market == 'US' else KST
        last_day = idx.tz_convert(tz).date() if idx.tzinfo is not None else idx.date()
        # Today's incomplete daily volume cannot be used as full-day RVOL.
        intraday = last_day == now.astimezone(tz).date() and sess['state'] in {'preopen','premarket','regular'}
        matched = e.get('matched_volume') or {}
        mt = timestamp(matched.get('as_of')); sample_n = finite(matched.get('sample_days'))
        same_time = (matched.get('session') == 'regular' and matched.get('verified') is True and
                     mt is not None and 0 <= (pd.Timestamp(now)-mt).total_seconds() <= 180 and
                     sample_n is not None and sample_n >= 20 and matched.get('source'))
        numerator, denominator = finite(matched.get('current')), finite(matched.get('historical_mean'))
        rvol = (numerator/denominator if same_time and numerator is not None and numerator >= 0 and
                denominator is not None and denominator > 0 else None) if intraday else raw_rvol
        gate('volume', None if rvol is None else rvol >= 1.5, '동시간대 20일 상대거래량 필요' if intraday else '완료 일봉 상대거래량 ≥1.5')
        component('V', None if rvol is None else min(rvol/2,1), '장중 동시간대/장마감 완료 일봉 구분')
        turnover = price * float(frame.Volume.iloc[-1])
        change = (price/float(c.iloc[-2])-1)*100
        obs = e.get('discovery') or {}; oc = finite(obs.get('change_pct'))
        ot = timestamp(obs.get('as_of'))
        # Discovery timestamp is quote time, never server fetch time.
        if oc is not None and ot is not None and ot.astimezone(tz).date() == last_day:
            change = max(change, oc)
        atr = float(pd.concat([(frame.High-frame.Low), (frame.High-c.shift()).abs(),
                               (frame.Low-c.shift()).abs()], axis=1).max(axis=1).tail(14).mean())
        atr_pct = atr/price*100
        normalized_move = change/max(atr_pct, .01)
        if market == 'KR':
            heat_fail = change >= p['chase_pct']
            penalty = max([v for threshold,v in p['heat_steps'] if change >= threshold] or [0])
        else:
            heat_fail = normalized_move >= 3 or (distance > 0 and (price-pivot)/max(atr,.01) >= 2)
            penalty = 15 if normalized_move >= 3 else (8 if normalized_move >= 2 else 0)
        gate('heat', not heat_fail, '한국 +25% 추격 제한' if market == 'KR' else '미국 ATR 대비 3배 상승/기준점 2ATR 이탈 제한')
        gate('liquidity', price >= p['min_price'] and turnover >= p['min_turnover'],
             f"{p['currency']} 기준 최소 가격 {p['min_price']:g}·가격×거래량 {p['min_turnover']:g} (근사 거래대금)")
        expected = ctx.get('expected_session_date')
        gate('fresh_daily', None if not expected else expected <= str(last_day) <= str(now.astimezone(tz).date()),
             f'일봉 {last_day} / 요구 세션 {expected or "미확인"}')
        gate('adjustment', True if e.get('adjustment_verified') is True else None, '수정주가 일관성 확인 필요')
        qt = timestamp(e.get('quote_time'))
        quote_ok = (e.get('quote_session') == 'regular' and qt is not None and
                    0 <= (pd.Timestamp(now)-qt).total_seconds() <= 180)
        gate('live_quote', quote_ok if qt is not None else None, '정규장 시세 timestamp 3분 이내 필요')
        qp=finite(e.get('quote_price'))
        gate('quote_price', None if qp is None else qp > 0, '원본 시세 양수 확인')
        gap = abs(qp/price-1)*100 if qp is not None and qp > 0 else None
        gate('quote_alignment', None if gap is None else gap <= .5, '시세와 분석 일봉 가격 차이 ≤0.5% 확인')
        metrics.update(quote_price=qp if qp is not None and qp > 0 else None,
                       quote_time=qt.isoformat() if qt is not None else None,
                       quote_age_seconds=(pd.Timestamp(now)-qt).total_seconds() if qt is not None else None,
                       quote_gap_pct=gap, quote_session=e.get('quote_session'),
                       expected_session_date=expected)
        metrics.update(price=price, ma50=ma50, ma150=ma150, ma200=ma200, ma200_20d_ago=ma200_old,
                       high52=high52, low52=low52, pivot=pivot, distance_pct=distance,
                       rvol=rvol, rvol_daily_raw=raw_rvol, rvol_kind='same_time' if intraday else 'completed_daily',
                       change_pct=change, atr_pct=atr_pct, move_atr=normalized_move,
                       turnover_native_approx=turnover, last_bar_date=str(last_day))
    else:
        penalty = 0
        for key in ['trend','entry','volume','heat','liquidity','fresh_daily','adjustment','live_quote','quote_price','quote_alignment']:
            gate(key,None,'일별 가격 데이터 부족')
        for key in ['T','B','V']: component(key,None,'가격 이력 부족')
    rs = finite(ctx.get('rs_percentile'))
    full = ctx.get('rs_scope') == 'verified_full_universe'
    gate('relative_strength', None if rs is None or not full else rs >= 80,
         '전체 동시장 보통주 상대강도 ≥80 필요; 현재 '+str(ctx.get('rs_scope','미확인')))
    component('RS', None if rs is None else rs/100, '동일 시장 수익률 백분위 (표본이면 전체순위 아님)')
    metrics['rs_percentile'], metrics['rs_scope'], metrics['rs_sample'] = rs, ctx.get('rs_scope','unknown'), ctx.get('rs_sample',0)
    bm, industry = ctx.get('benchmark_trend'), ctx.get('industry_trend')
    gate('market', bm if isinstance(bm,bool) else None, '한국 KOSPI/KOSDAQ 또는 미국 S&P500/Nasdaq 추세 확인')
    proxy=ctx.get('industry_proxy') or {}
    gate('industry', industry if isinstance(industry,bool) else None,
         f"업종 대리 ETF {proxy.get('symbol')} 추세 (정확한 산업지수 아님)" if proxy else '해당 업종 추세 확인 필요')
    component('M', None if not isinstance(bm,bool) or not isinstance(industry,bool) else (.67*bm+.33*industry), '해당 시장 지수+업종 추세')
    f = e.get('fundamentals') or {}
    ft = timestamp(f.get('period_end')); pub = timestamp(f.get('published_at'))
    financial_current = (f.get('basis') == 'quarterly_yoy' and
                         f.get('verified') is True and
                         f.get('same_quarter_verified') is True and
                         f.get('source') and ft is not None and pub is not None and
                         0 <= (pd.Timestamp(now)-ft).days <= 150 and
                         pub <= pd.Timestamp(now))
    growth = [finite(f.get(k)) for k in ('revenue_yoy','operating_income_yoy','eps_yoy','previous_eps_yoy')]
    criteria = [.10,.20,.20,0] if market == 'KR' else [.25,.25,.25,0]
    fg = [None if v is None else v >= t for v,t in zip(growth,criteria)]
    fund_pass = False if f.get('loss') is True else (None if not financial_current or any(v is None for v in fg) else all(fg))
    gate('fundamentals', fund_pass, '한국 분기 매출10%·영업이익20%·EPS20% / 미국 25% 성장·이전분기 EPS 양수성장 확인')
    component('F', None if not financial_current or any(v is None for v in fg) else sum(fg)/4, '동기 대비 분기 실적; 요약 earningsGrowth를 EPS로 대체하지 않음')
    risk = e.get('risk') or {}; rt = timestamp(risk.get('as_of'))
    rv = risk.get('flags') if isinstance(risk.get('flags'),dict) else {}
    risk_current = risk.get('verified') is True and risk.get('source') and rt is not None and 0 <= (pd.Timestamp(now)-rt).total_seconds() <= 86400
    flags = [rv.get(k) for k in p['required_risks']]
    risk_pass = False if any(v is True for v in flags) else (True if risk_current and all(v is False for v in flags) else None)
    gate('official_risk', risk_pass, '위험 상태 확인: '+', '.join(p['required_risks']))
    if market == 'KR' and rv.get('investment_caution') is True: penalty += 10
    spread = finite(e.get('spread_pct')); gate('spread', None if spread is None else 0 <= spread <= .5, '매수/매도 호가 차이 ≤0.5% 확인')
    event = timestamp(e.get('earnings_at'))
    near_event=event is not None and -1 <= (event-pd.Timestamp(now)).total_seconds()/86400 <= 3
    event_pass=None if event is None or (e.get('earnings_estimated') is True and not near_event) else not near_event
    gate('event', event_pass, '실적발표 전3일~후1일 신규진입 보류; 추정 일정은 확정으로 처리하지 않음')
    catalyst = e.get('catalyst') or {}; ct = timestamp(catalyst.get('as_of'))
    cv = catalyst.get('verified') is True and catalyst.get('source') and ct is not None and 0 <= (pd.Timestamp(now)-ct).days <= 7
    component('C', 1 if cv else None, '원문 확인 촉매만 가점. 뉴스 제목만으로 검증 완료 처리 안 함')
    gate('session', sess['open'] and sess['calendar_covered'], '정규장 거래중·지원 연도만 현재 검토 가능')
    score = round(max(0,sum(v['points'] or 0 for v in comp.values())-min(penalty,30)),2)
    coverage = sum(v['max'] for v in comp.values() if v['points'] is not None)
    failures = [v['key'] for v in gates if v['status']=='FAIL']
    unknowns = [v['key'] for v in gates if v['status']=='UNKNOWN']
    states={g['key']:g['status'] for g in gates}
    if risk_pass is False or states.get('heat')=='FAIL' or metrics.get('distance_pct',0)>10:
        research_bucket,research_label='excluded','위험·추격으로 제외'
    elif states.get('bars')!='PASS' or states.get('fresh_daily')=='FAIL':
        research_bucket,research_label='data_missing','가격자료 부족·오래된 자료'
    elif states.get('trend')!='PASS' or states.get('liquidity')=='FAIL':
        research_bucket,research_label='trend_watch','상승추세·유동성 조건 미달'
    elif metrics.get('distance_pct',0)>5:
        research_bucket,research_label='pullback','눌림 대기'
    elif -3<=metrics.get('distance_pct',-100)<=0:
        research_bucket,research_label='breakout_wait','돌파 대기'
    elif 0<metrics.get('distance_pct',-100)<=5 and states.get('volume')=='PASS':
        research_bucket,research_label='technical_review','돌파·거래량 조건 검토 후보'
    else:
        research_bucket,research_label='volume_watch','돌파 위치·거래량 확인 대기'
    if risk_pass is False or 'heat' in failures or metrics.get('distance_pct',0)>10:
        state, label = 'excluded','제외·추격 금지'
    elif not sess['open'] or not sess['calendar_covered']:
        state, label = 'reference','참고용·다음 정규장 재검증'
    elif unknowns:
        state, label = 'unverified','검증 미완료·관찰'
    elif metrics.get('distance_pct',0)>5:
        state, label = 'pullback','눌림 대기'
    elif failures:
        state, label = 'watch','조건 미달·관찰'
    elif score>=85 and metrics.get('distance_pct',0)>0:
        state, label = 'review','매수 검토 (자동 주문 없음)'
    elif score>=75 and -3 <= metrics.get('distance_pct',-99)<=0:
        state, label = 'breakout_wait','돌파 대기'
    else:
        state, label = 'watch','관심 후보'
    bars_data = [] if frame is None else [[str(i),*[float(v) for v in row]] for i,row in frame.iterrows()]
    audit_input = {'code':str(code), 'market':market, 'now':now.isoformat(), 'bars':bars_data,
                   'evidence':e,'context':ctx,'model':MODEL_VERSION,'profile':p}
    digest = hashlib.sha256(json.dumps(audit_input,sort_keys=True,default=str,allow_nan=False).encode()).hexdigest()
    return {'code':code,'market':market,'model':MODEL_VERSION,'profile':p,'score':score,
            'coverage_points':coverage,'components':comp,'penalty':min(penalty,30),'gates':gates,
            'metrics':metrics,'state':state,'label':label,'reasons':reasons,'session':sess,
            'research':{'bucket':research_bucket,'label':research_label,'unknown_gates':unknowns,
                        'failed_gates':failures,'note':'기술조건 분류. 미확인 위험을 통과시키거나 매수 가능을 확정하지 않음'},
            'evaluated_at':now.isoformat(),'input_sha256':digest,'audit_input':audit_input,
            'validation':{'performance':'unvalidated','note':'100점은 내부 조건점수. 수익확률·수익 보장 아님'}}


def replay(audit):
    frame = pd.DataFrame([r[1:] for r in audit['bars']],columns=['Open','High','Low','Close','Volume'],
                         index=pd.to_datetime([r[0] for r in audit['bars']]))
    if audit['model'] != MODEL_VERSION or json.dumps(audit['profile'],sort_keys=True) != json.dumps(PROFILES[audit['market']],sort_keys=True):
        raise ValueError('다른 모델/설정은 해당 버전으로 재현해야 합니다.')
    return evaluate(audit['code'],audit['market'],frame,audit['evidence'],audit['context'],
                    datetime.fromisoformat(audit['now']))


def validate_price_strategy(df, market, cost_pct=None, hold_days=10):
    """Chronological technical-only experiment, NOT full model verification.

    Signal after close, next open entry, 2ATR stop/4ATR target. Stop has priority
    when both touched; adverse opening gaps fill at open. One position at a time.
    Fixed final 30% holdout; no parameter fitting, no forward fundamentals.
    """
    if market not in PROFILES: raise ValueError('unsupported market')
    cost = (.3 if market == 'KR' else .2) if cost_pct is None else finite(cost_pct)
    if cost is None or not 0 <= cost <= 5: raise ValueError('cost_pct must be 0..5')
    if not 1 <= hold_days <= 30: raise ValueError('hold_days must be 1..30')
    if df is None or len(df)<300: return {'status':'insufficient','trades':[],'note':'300일봉 이상 필요'}
    df,error = clean_bars(df,datetime.now(timezone.utc),market)
    if error: return {'status':'invalid','trades':[],'note':error}
    trades=[]; start=max(252,int(len(df)*.7)); i=start
    while i < len(df)-hold_days-1:
        h=df.iloc[:i+1]; c=h.Close; price=float(c.iloc[-1]); pivot=float(h.High.iloc[-61:-1].max())
        ma=[c.tail(n).mean() for n in (50,150,200)]
        ratio=h.Volume.iloc[-1]/max(h.Volume.iloc[-21:-1].mean(),1)
        atr=float(pd.concat([h.High-h.Low,(h.High-c.shift()).abs(),(h.Low-c.shift()).abs()],axis=1).max(axis=1).tail(14).mean())
        high,low=h.High.tail(252).max(),h.Low.tail(252).min()
        if not (price>ma[0]>ma[1]>ma[2]>c.iloc[-220:-20].mean() and price>=low*1.3 and
                price>=high*.75 and 0 < (price/pivot-1)*100 <= 5 and ratio>=1.5 and atr>0):
            i+=1;continue
        entry=float(df.Open.iloc[i+1]);stop=entry-2*atr;target=entry+4*atr
        if stop<=0: i+=1;continue
        exit_i=i+hold_days;exit_price=float(df.Close.iloc[exit_i]);why='time'
        for j in range(i+1,exit_i+1):
            b=df.iloc[j]
            if b.Open<=stop: exit_i,exit_price,why=j,float(b.Open),'gap_stop';break
            if b.Open>=target: exit_i,exit_price,why=j,float(target),'target';break
            if b.Low<=stop: exit_i,exit_price,why=j,stop,'stop_or_ambiguous';break
            if b.High>=target: exit_i,exit_price,why=j,target,'target';break
        net=(exit_price/entry-1)*100-cost
        trades.append({'signal_date':str(df.index[i]),'entry_date':str(df.index[i+1]),
                       'exit_date':str(df.index[exit_i]),'entry':entry,'exit':exit_price,
                       'net_pct':round(net,4),'reason':why})
        i=exit_i+1
    returns=[t['net_pct'] for t in trades];curve=peak=1.;drawdown=0.
    for r in returns:
        curve*=1+r/100;peak=max(peak,curve);drawdown=min(drawdown,(curve/peak-1)*100)
    return {'status':'technical_only','trades':trades,'sample':len(trades),
            'positive_rate_pct':None if not returns else sum(r>0 for r in returns)/len(returns)*100,
            'mean_net_pct':None if not returns else sum(returns)/len(returns),
            'sequential_drawdown_pct':drawdown if returns else None,'cost_pct':cost,
            'holdout_start':str(df.index[start]),'hold_days':hold_days,
            'note':'단일 종목 기술조건만 최종30% 구간 검증. 실적·공시·전체시장RS·환율·상장폐지·시장휴장/미체결 미반영. 전체 K/US-LEADER 승률 아님. 비용은 편도합산 가정값이며 실제 세율 아님.'}
