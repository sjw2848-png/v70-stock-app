from pathlib import Path
import json

ROOT = Path(__file__).resolve().parent
def read(p): return (ROOT / p).read_text(encoding="utf-8")
def write(p, s): (ROOT / p).write_text(s, encoding="utf-8")
def rep(p, old, new):
    s=read(p); n=s.count(old)
    if n==0 and new in s: return
    if n!=1: raise SystemExit("V79.5 PATCH ERROR: %s expected one match, found %s: %r" % (p,n,old[:90]))
    write(p,s.replace(old,new))
def repall(p, old, new):
    s=read(p)
    if old not in s and new in s: return
    if old not in s: raise SystemExit("V79.5 PATCH ERROR: %s missing: %r" % (p,old[:90]))
    write(p,s.replace(old,new))

rep("engine.py","import market_calendar\n","import market_calendar\nimport market_data_quality\n")

old_fx = """def get_usdkrw_rate(fallback=1400.0):
    return _MARKET_CACHE.get_or_set('USDKRW', lambda: _fetch_usdkrw_rate(None), accept=lambda v: v is not None) or float(fallback)


def _fetch_usdkrw_rate(fallback=1400.0):
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            fx = yf.download('KRW=X', period='5d', progress=False, auto_adjust=False, threads=False)
        if fx is not None and not fx.empty:
            if isinstance(fx.columns, pd.MultiIndex):
                fx.columns = fx.columns.droplevel(1)
            val = float(fx['Close'].dropna().iloc[-1])
            if 900 <= val <= 2500:
                return val
    except Exception:
        pass
    return None if fallback is None else float(fallback)
"""
new_fx = """_FX_CACHE = _TTLCache(ttl=300, maxsize=4)


def _fetch_usdkrw_evidence():
    try:
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            fx = yf.download('KRW=X', period='5d', progress=False, auto_adjust=False, threads=False)
        if fx is not None and not fx.empty:
            if isinstance(fx.columns, pd.MultiIndex):
                fx.columns = fx.columns.droplevel(1)
            close = pd.to_numeric(fx['Close'], errors='coerce').dropna()
            if len(close):
                val = float(close.iloc[-1])
                bar = pd.Timestamp(close.index[-1])
                if bar.tzinfo is not None:
                    bar = bar.tz_convert('UTC')
                age_days = max(0, (pd.Timestamp.now(tz='UTC').date() - bar.date()).days)
                if 900 <= val <= 2500 and age_days <= 4:
                    return {'rate': val, 'verified': True, 'source': 'Yahoo Finance KRW=X',
                            'as_of': bar.isoformat(), 'age_days': age_days, 'status': 'fresh_reference_fx'}
    except Exception:
        pass
    return None


def get_usdkrw_evidence(fallback=1400.0):
    evidence = _FX_CACHE.get_or_set('USDKRW', _fetch_usdkrw_evidence,
                                    accept=lambda v: isinstance(v, dict) and v.get('verified') is True)
    if evidence and evidence.get('verified') is True:
        return dict(evidence)
    return {'rate': float(fallback), 'verified': False, 'source': '고정 기본환율 대체값',
            'as_of': None, 'age_days': None, 'status': 'unverified_fallback',
            'note': '환율 공급자 최신 자료를 확인하지 못해 계산용 기본값을 사용했습니다. 미국 종목 KRW 환산·수량은 참고용입니다.'}


def get_usdkrw_rate(fallback=1400.0):
    return float(get_usdkrw_evidence(fallback).get('rate') or fallback)


def _fetch_usdkrw_rate(fallback=1400.0):
    evidence = _fetch_usdkrw_evidence()
    if evidence and evidence.get('verified'):
        return float(evidence['rate'])
    return None if fallback is None else float(fallback)
"""
rep("engine.py",old_fx,new_fx)

helper="""def _tag_price_frame(df, provider, symbol):
    if df is None or df.empty:
        return df
    df = df.copy()
    df.attrs.update({'provider': provider, 'symbol': str(symbol), 'interval': '1d',
                     'fetched_at': pd.Timestamp.now(tz='UTC').isoformat(),
                     'adjustment_status': 'adj_close_available' if 'Adj Close' in df.columns else 'not_provided'})
    return df


"""
rep("engine.py","def _load_price_uncached(code, market):\n",helper+"def _load_price_uncached(code, market):\n")
s=read("engine.py")
a=s.index("def _load_price_uncached(code, market):")
b=s.index("\n\ndef analyze_one",a)
block=s[a:b]
block=block.replace("df.attrs.update(data_source='Yahoo Finance daily', source_symbol=ticker, adjustment_basis='unadjusted OHLCV')\n                    return df","df.attrs.update(data_source='Yahoo Finance daily', source_symbol=ticker, adjustment_basis='unadjusted OHLCV')\n                    return _tag_price_frame(df, 'Yahoo Finance', ticker)",1)
block=block.replace("df.attrs.update(data_source='FinanceDataReader daily', source_symbol=ticker, adjustment_basis='provider basis unverified')\n                        return df","df.attrs.update(data_source='FinanceDataReader daily', source_symbol=ticker, adjustment_basis='provider basis unverified')\n                        return _tag_price_frame(df, 'FinanceDataReader', ticker)",1)
block=block.replace("df.attrs.update(data_source='FinanceDataReader KRX daily', source_symbol=str(code), adjustment_basis='provider basis unverified')\n            return df","df.attrs.update(data_source='FinanceDataReader KRX daily', source_symbol=str(code), adjustment_basis='provider basis unverified')\n            return _tag_price_frame(df, 'FinanceDataReader', code)",1)
block=block.replace("df.attrs.update(data_source='Yahoo Finance daily', source_symbol=f'{code}{suffix}', adjustment_basis='unadjusted OHLCV')\n                return df","df.attrs.update(data_source='Yahoo Finance daily', source_symbol=f'{code}{suffix}', adjustment_basis='unadjusted OHLCV')\n                return _tag_price_frame(df, 'Yahoo Finance', f'{code}{suffix}')",1)
if block.count("return _tag_price_frame") != 4: raise SystemExit("V79.5 PATCH ERROR: provider paths not all tagged")
write("engine.py",s[:a]+block+s[b:])

rep("engine.py", """        df = _load_price(code, market)
        if df is None or df.empty:
            raise ValueError('가격 데이터 수신 실패')
        df = df.dropna(subset=['Close'])
        if len(df) < 20:
            raise ValueError('분석에 필요한 일봉 부족')
""", """        df = _load_price(code, market)
        if df is None or df.empty:
            raise ValueError('가격 데이터 수신 실패')
        df, market_data = market_data_quality.prepare_daily_frame(df, market)
        if not market_data.get('structurally_valid'):
            raise ValueError('가격 데이터 무결성 검증 실패: ' + str(market_data.get('reason') or 'OHLCV 확인 필요'))
        df = df.dropna(subset=['Close'])
        if len(df) < 20:
            raise ValueError('분석에 필요한 일봉 부족')
""")

rep("engine.py", """        data_quality = assess_data_quality(df, market)
        backtest = build_backtest_proxy(df, market)
""", """        data_quality = assess_data_quality(df, market)
        fx_evidence = settings.get('_fx_evidence') or {'verified': False, 'source': '미확인', 'rate': fx}
        fx_verified = market != 'US' or fx_evidence.get('verified') is True
        market_data.update({
            'fx_verified': bool(fx_verified), 'fx_source': fx_evidence.get('source'),
            'fx_as_of': fx_evidence.get('as_of'), 'fx_rate': fx_evidence.get('rate') if market == 'US' else None,
            'price_data_ready': bool(market_data.get('daily_fresh') and market_data.get('adjustment_verified') and
                                     market_data.get('source_identified') and market_data.get('calendar_covered') and fx_verified),
            'entry_quote_verified': False,
            'entry_quote_note': '별도 주도주 검증에서 정규장 실시간 시세·호가를 확인해야 합니다.'
        })
        if not market_data.get('daily_fresh'):
            data_quality['score'] = min(float(data_quality.get('score', 0)), 55.0)
            data_quality.setdefault('reasons', []).append(market_data.get('reason') or '최신 일봉 확인 실패')
        if not market_data.get('adjustment_verified'):
            data_quality['score'] = min(float(data_quality.get('score', 0)), 80.0)
            data_quality.setdefault('reasons', []).append('수정주가 자료 미제공 또는 검증 불가')
        if not market_data.get('source_identified'):
            data_quality['score'] = min(float(data_quality.get('score', 0)), 60.0)
            data_quality.setdefault('reasons', []).append('가격 공급원 식별 불가')
        data_quality['score'] = round(float(data_quality.get('score', 0)), 1)
        data_quality['label'] = '양호' if data_quality['score'] >= 85 else ('주의' if data_quality['score'] >= 65 else '불충분')
        data_quality['market_data_status'] = market_data.get('status')
        data_quality['last_bar_date'] = market_data.get('last_bar_date')
        data_quality['expected_bar_date'] = market_data.get('expected_bar_date')
        backtest = build_backtest_proxy(df, market)
""")

rep("engine.py", """        safety = build_safety_and_quality(
            df, close, ma, atr_pct, rsi, recent5, trading_value_krw, avg_trading_value20_krw,
            long_plan, market, close_krw, total_budget, trade_budget
        )
""", """        safety = build_safety_and_quality(
            df, close, ma, atr_pct, rsi, recent5, trading_value_krw, avg_trading_value20_krw,
            long_plan, market, close_krw, total_budget, trade_budget
        )
        if not (market_data.get('daily_fresh') and market_data.get('adjustment_verified')):
            safety['long_quality_candidate'] = False
            safety['long_quality_label'] = '자료 검증 대기'
            safety['long_quality_reason'] = '최신 일봉·수정주가 검증을 통과한 뒤 장기 기술 후보로 표시합니다.'
""")

rep("engine.py", """            'data_quality': data_quality['score'] >= 65,
            'budget_capacity': qty_capacity > 0,
""", """            'data_quality': data_quality['score'] >= 65,
            'price_data_ready': bool(market_data.get('price_data_ready')),
            'daily_freshness': bool(market_data.get('daily_fresh')),
            'adjustment_verified': bool(market_data.get('adjustment_verified')),
            'source_identified': bool(market_data.get('source_identified')),
            'fx_verified': bool(market_data.get('fx_verified')),
            'calendar_covered': bool(market_data.get('calendar_covered')),
            'budget_capacity': qty_capacity > 0,
""")

rep("engine.py", """        if data_quality['score'] < 65 and held_price <= 0:
            qty = 0
            decision = '데이터 품질 부족으로 신규진입 보류'
        elif safety['hard_block'] and held_price <= 0:
""", """        if not market_data.get('price_data_ready'):
            qty = 0
            if held_price > 0:
                decision = '가격 자료 검증 미완료로 보유 대응 판단 보류'
            elif not market_data.get('daily_fresh'):
                decision = '최신 일봉 미확인으로 신규진입 보류'
            elif not market_data.get('adjustment_verified'):
                decision = '수정주가 미검증으로 신규진입 보류'
            elif not market_data.get('fx_verified'):
                decision = '환율 미검증으로 미국 종목 신규진입 보류'
            else:
                decision = '가격 데이터 검증 미완료로 신규진입 보류'
        elif data_quality['score'] < 65 and held_price <= 0:
            qty = 0
            decision = '데이터 품질 부족으로 신규진입 보류'
        elif safety['hard_block'] and held_price <= 0:
""")

rep("engine.py", """            'price_as_of': str(df.index[-1]),
            'quote_timestamp_verified': False,
""", """            'price_as_of': str(df.index[-1]),
            'price_source': market_data.get('provider'), 'price_source_symbol': market_data.get('symbol'),
            'market_data': market_data, 'fx_evidence': fx_evidence if market == 'US' else None,
            'data_quality_score': data_quality.get('score'),
            'quote_timestamp_verified': False,
""")

rep("engine.py", """    for x in results:
        if not x.get('ok') or x.get('hard_block') or x.get('held_price_krw'):
            continue
        lp=x.get('long_term') or {}
""", """    for x in results:
        if not x.get('ok') or x.get('hard_block') or x.get('held_price_krw'):
            continue
        md = x.get('market_data') or {}
        if not (md.get('daily_fresh') and md.get('adjustment_verified')):
            continue
        lp=x.get('long_term') or {}
""")
rep("engine.py", """    for x in results:
        if not x.get('ok') or x.get('category')=='ETF' or x.get('hard_block') or x.get('held_price_krw'):
            continue
        avg_turn=_safe_float(x.get('avg_trading_value20_krw'),0)
""", """    for x in results:
        if not x.get('ok') or x.get('category')=='ETF' or x.get('hard_block') or x.get('held_price_krw'):
            continue
        md = x.get('market_data') or {}
        if not (md.get('daily_fresh') and md.get('adjustment_verified')):
            continue
        avg_turn=_safe_float(x.get('avg_trading_value20_krw'),0)
""")
rep("engine.py", """            'score':round(score,1),'risk_level':risk_level,'trade_class':trade_class,'risk_points':risk_points,'risk_reasons':reasons[:4],
""", """            'score':round(score,1),'risk_level':risk_level,'trade_class':trade_class,'risk_points':risk_points,'risk_reasons':reasons[:4],
            'market_data': x.get('market_data') or {},
""")

rep("engine.py", """    summary = {
        'total': len(results),
""", """    data_quality_summary = {
        'fresh_daily': sum(1 for x in valid if (x.get('market_data') or {}).get('daily_fresh')),
        'stale_or_unverified_daily': sum(1 for x in valid if not (x.get('market_data') or {}).get('daily_fresh')),
        'adjustment_verified': sum(1 for x in valid if (x.get('market_data') or {}).get('adjustment_verified')),
        'price_data_ready': sum(1 for x in valid if (x.get('market_data') or {}).get('price_data_ready')),
        'live_quote_verified': sum(1 for x in valid if (x.get('market_data') or {}).get('live_quote_verified')),
        'fx_verified': bool((settings.get('_fx_evidence') or {}).get('verified')),
    }
    summary = {
        'total': len(results),
""")
rep("engine.py", """        'usdkrw': round(fx, 2),
    }
    return {'market': market, 'market_context': market_context, 'summary': summary, 'sector_analysis': sector_analysis, 'portfolio_risk': portfolio_risk, 'scalp_candidates': scalp_candidates, 'accumulation_candidates': accumulation_candidates, 'results': results}
""", """        'usdkrw': round(fx, 2),
        'usdkrw_verified': bool((settings.get('_fx_evidence') or {}).get('verified')),
        'usdkrw_source': (settings.get('_fx_evidence') or {}).get('source'),
        'data_quality_summary': data_quality_summary,
    }
    return {'market': market, 'market_context': market_context, 'summary': summary,
            'data_quality_summary': data_quality_summary, 'fx_evidence': settings.get('_fx_evidence'),
            'sector_analysis': sector_analysis, 'portfolio_risk': portfolio_risk,
            'scalp_candidates': scalp_candidates, 'accumulation_candidates': accumulation_candidates, 'results': results}
""")

rep("engine.py", """    fx = get_usdkrw_rate()
    market = diagnostic_market()
""", """    fx_evidence = get_usdkrw_evidence()
    fx = float(fx_evidence['rate'])
    market = diagnostic_market()
""")
rep("engine.py", """    settings = dict(settings)
    settings['_kospi_5d'] = market.get('kospi_5d') or 0.0
""", """    settings = dict(settings)
    settings['_fx_evidence'] = fx_evidence
    settings['_kospi_5d'] = market.get('kospi_5d') or 0.0
""")
rep("engine.py", """    fx = get_usdkrw_rate()

    # Optional holding inputs from the live-search form.
""", """    fx_evidence = get_usdkrw_evidence()
    fx = float(fx_evidence['rate'])
    settings = dict(settings)
    settings['_fx_evidence'] = fx_evidence

    # Optional holding inputs from the live-search form.
""")

rep("app.py", "APP_VERSION = 'V79.4.0'", "APP_VERSION = 'V79.5.0'")
repall("templates/index.html", "V79.4.0", "V79.5.0")
repall("static/app.js", "V79.4.0", "V79.5.0")
manifest = json.loads(read("static/manifest.json"))
manifest["name"] = str(manifest.get("name", "")).replace("V79.4.0", "V79.5.0")
manifest["short_name"] = str(manifest.get("short_name", "")).replace("V79.4.0", "V79.5.0")
write("static/manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
repall("verify_v79.py", "APP_VERSION = 'V79.4.0'", "APP_VERSION = 'V79.5.0'")
repall("verify_v79.py", "'V79.4.0'", "'V79.5.0'")

rep("static/app.js",
    "const rows=[['분석 구분',item.analysis_origin_label||'자동 스캐너'],['시장 국면',item.market_regime||'-'],",
    "const md=item.market_data||{};const rows=[['가격 공급원',String(md.provider||'미확인')+' · '+String(md.symbol||item.code||'-')],['일봉 기준일',String(md.last_bar_date||item.price_as_of||'-')+' · '+String(md.status_label||'상태 미확인')],['일봉 최신성',md.reason||'-'],['수정주가',String(md.adjustment_verified?'검증':'미확인')+' · '+String(md.adjustment_status||'-')],['실시간 시세',md.quote_status||'주도주 검증 전'],['환율 검증',item.market==='US'?(String(item.fx_evidence?.verified?'확인':'미확인')+' · '+String(item.fx_evidence?.source||'-')+' · '+String(item.fx_evidence?.as_of||'-')):'해당 없음'],['분석 구분',item.analysis_origin_label||'자동 스캐너'],['시장 국면',item.market_regime||'-'],")
rep("static/app.js",
    "const g=String(item.grade||'C'),q=Number(item.qty||0),r=Number(item.rrr||0),m=Number(item.momentum||0),o=Number(item.opportunity_score||0),rank=Number(item.buyable_rank||0),sess=sessionForItem(item);",
    "const md=item.market_data||{};if(md.status&&!md.daily_fresh)return{level:'red',text:'🔴 일봉 갱신 확인 필요 · 신규진입 보류',why:[md.reason||'최신 완료 일봉을 확인하지 못했습니다.','출처 '+(md.provider||'미확인')+' · 기준일 '+(md.last_bar_date||'-')]};if(md.status&&!md.adjustment_verified)return{level:'red',text:'🔴 수정주가 미검증 · 신규진입 보류',why:['배당·분할 등 기업행동 조정 자료가 확인되지 않았습니다.','가격 출처 '+(md.provider||'미확인')+' · '+(md.adjustment_status||'-')]};if(md.price_data_ready===false&&item.market==='US'&&md.fx_verified===false)return{level:'red',text:'🔴 환율 미검증 · 미국 종목 신규진입 보류',why:['환율 출처 '+(md.fx_source||'미확인')+' · 기준시각 '+(md.fx_as_of||'미확인')]};if(md.price_data_ready===false)return{level:'red',text:'🔴 가격 자료 검증 미완료 · 신규진입 보류',why:[md.reason||'가격 자료 검증 조건을 통과하지 못했습니다.','수정주가 '+(md.adjustment_status||'미확인')+' · 공급원 '+(md.provider||'미확인')]};const g=String(item.grade||'C'),q=Number(item.qty||0),r=Number(item.rrr||0),m=Number(item.momentum||0),o=Number(item.opportunity_score||0),rank=Number(item.buyable_rank||0),sess=sessionForItem(item);")


rep("engine.py", """        held_action = build_held_action(
            held_price, held_qty, close_krw, momentum, rsi, grade,
            _safe_int(ma.get('ma20', 0) * krw_mult), _safe_int(stop1 * krw_mult), qty,
            rvol=rvol, flow_score=flow_proxy.get('score',50)
        )
""", """        held_action = build_held_action(
            held_price, held_qty, close_krw, momentum, rsi, grade,
            _safe_int(ma.get('ma20', 0) * krw_mult), _safe_int(stop1 * krw_mult), qty,
            rvol=rvol, flow_score=flow_proxy.get('score',50)
        )
        if held_action and not market_data.get('price_data_ready'):
            held_action['action'] = '⏳ 가격자료 검증 대기'
            held_action['reason'] = '최신 일봉·수정주가·환율 검증이 끝나지 않아 손익 및 보유 대응 판단을 보류합니다.'
            held_action['pnl_pct'] = None
            held_action['pnl_krw'] = None
            held_action['market_value_krw'] = None
            held_action['add_qty'] = 0
            held_action['loss_stage'] = '검증 대기'
            held_action['trend_broken'] = None
            held_action['avg_recovery_pct'] = None
            held_action['recovery_steps'] = ['가격 공급원과 일봉 기준일 확인', '수정주가 또는 환율 검증 완료 대기', '별도 실시간 시세 확인 후 보유 대응 재평가']
""")


# Add data-quality counters to the top analysis status strip.
tick = chr(96)
dollar = chr(36)
old_status = "$('updatedAt').textContent=" + tick + "마지막 분석: " + dollar + "{dateLabel(data.generated_at)}" + dollar + "{restored?' · 저장된 결과':''} · 기준통과 " + dollar + "{data.summary?.qualified_buy_count??0} / 배정 " + dollar + "{data.summary?.buyable_count??0} / 근접 " + dollar + "{data.summary?.near_buy_count??0}" + tick + ";"
new_status = "const dq=data.data_quality_summary||data.summary?.data_quality_summary||{};$('updatedAt').textContent='마지막 분석: '+dateLabel(data.generated_at)+(restored?' · 저장된 결과':'')+' · 최신 일봉 '+(dq.fresh_daily??0)+'/'+(data.summary?.valid??0)+' · 수정주가 확인 '+(dq.adjustment_verified??0)+' · 가격자료 준비 '+(dq.price_data_ready??0)+' · 실시간 검증 '+(dq.live_quote_verified??0);"
if old_status in read("static/app.js"):
    rep("static/app.js", old_status, new_status)
else:
    print("V79.5 UI summary label not found; per-symbol evidence remains available")

print("V79.5.0 data-accuracy patch applied")


# V79.6.0: no-key official/market public fundamentals + page-jump controls.
rep("engine.py", "import market_data_quality\n", "import market_data_quality\nimport public_fundamentals\n")
rep("engine.py", "def fetch_fundamentals(code: str, market: str):", "def _fetch_yahoo_fundamentals(code: str, market: str):")

public_wrapper = """def fetch_fundamentals(code: str, market: str):
    market = 'US' if str(market).upper() == 'US' else 'KR'
    out = _fetch_yahoo_fundamentals(code, market)
    if market == 'US':
        sec = public_fundamentals.fetch_us_sec_quarterly_fundamentals(code)
        if sec:
            for key in ('revenue', 'net_income', 'operating_income', 'eps_diluted',
                        'operating_margin', 'profit_margin'):
                if sec.get(key) is not None:
                    out[key] = sec[key]
            out['revenue_growth'] = sec.get('revenue_yoy')
            out['earnings_growth'] = sec.get('eps_yoy')
            out['source'] = 'SEC EDGAR CompanyFacts (공식 분기 공시) + Yahoo Finance (시장지표)'
            out['source_url'] = sec.get('source_url')
            out['source_as_of'] = sec.get('published_at')
            out['period_end'] = sec.get('period_end')
            out['published_at'] = sec.get('published_at')
            out['basis'] = sec.get('basis')
            out['source_verified'] = True
            out['financial_growth_verified'] = bool(sec.get('verified') is True and sec.get('basis') == 'quarterly_yoy')
            out['sec_fundamentals'] = sec
            fs, fl, fr = build_fundamental_outlook(out)
            complete = all(sec.get(k) is not None for k in
                           ('revenue_yoy', 'operating_income_yoy', 'eps_yoy', 'previous_eps_yoy'))
            out['outlook_score'] = fs if complete else None
            out['outlook_label'] = fl if complete else 'SEC 공시 일부 항목 확인 · 성장성 판단 보류'
            out['outlook_reasons'] = fr if complete else ['공식 분기자료 일부 항목 미확인']
            out['quality_confirmed'] = bool(
                complete and fs >= 70 and sec.get('loss') is not True and
                sec.get('operating_margin') is not None and sec.get('operating_margin') > 0
            )
            out['quality_label'] = ('SEC 공시 기반 실적 확인 우량' if out['quality_confirmed']
                                    else 'SEC 공시자료 확인 · 우량 확정 아님')
            out['source_note'] = sec.get('note')
        else:
            out['source'] = 'Yahoo Finance (보조자료; SEC 공식 분기자료 미확인)'
            out['source_verified'] = False
            out['financial_growth_verified'] = False
            out['quality_confirmed'] = False
            out['quality_label'] = 'SEC 공식 분기자료 미확인 · 참고용'
            out['source_note'] = '공식 SEC 분기자료를 조회하지 못했습니다. 보조 시세·재무 요약만 참고하세요.'
        return out

    krx = public_fundamentals.fetch_krx_valuation(code)
    out['dart_url'] = public_fundamentals.public_dart_search_url()
    out['financial_growth_verified'] = False
    out['quality_confirmed'] = False
    out['outlook_score'] = None
    out['outlook_label'] = '분기 재무성장 공식 검증 대기'
    if krx:
        out['krx_valuation'] = krx
        out['source'] = 'KRX 기반 참고 가치지표 (pykrx) + Yahoo Finance 보조 실적'
        out['source_verified'] = False
        out['valuation_available'] = bool(krx.get('available'))
        out['source_as_of'] = krx.get('as_of')
        out['valuation_source'] = krx.get('source')
        out['valuation_as_of'] = krx.get('as_of')
        out['quality_label'] = 'KRX 기반 참고 가치지표 수신 · 분기 실적 원문 확인 필요'
        out['source_note'] = krx.get('note')
    else:
        out['source'] = 'Yahoo Finance (보조자료; KRX 가치지표 미확인)'
        out['source_verified'] = False
        out['quality_label'] = 'KRX/DART 공식 자료 확인 대기'
        out['source_note'] = 'KRX 가치지표를 가져오지 못했습니다. DART 공개 공시 원문을 확인하세요.'
    return out
"""
rep("engine.py", "\n\ndef diagnostic_market():", "\n\n" + public_wrapper + "\n\ndef diagnostic_market():")

rep("leader_service.py", "import engine\nimport market_calendar\nimport auto_evidence\n",
    "import engine\nimport market_calendar\nimport auto_evidence\nimport public_fundamentals\n")

old_quarterly = """def quarterly_fundamentals(code,market):
    def load():
        for symbol in engine._yahoo_symbol_candidates(code,market):
            try:
                t=yf.Ticker(symbol);q=t.quarterly_income_stmt
                if q is None or q.empty: continue
                # Match the same quarter a year earlier, never blindly index column 4.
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
                out={'basis':'quarterly_yoy','period_end':pd.Timestamp(latest).isoformat(),
                     'source':f'https://finance.yahoo.com/quote/{symbol}/financials/',
                     'published_at':None,'revenue_yoy':growth(latest,['Total Revenue']),
                     'operating_income_yoy':growth(latest,['Operating Income']),
                     'eps_yoy':growth(latest,['Diluted EPS','Basic EPS']),
                     'previous_eps_yoy':growth(cols[1],['Diluted EPS','Basic EPS']) if len(cols)>1 else None,
                     'loss':ni<0 if ni is not None else None,
                     'note':'현재 제공 분기표. 발표시점 이력 미확인; 과거 백테스트에 사용 금지'}
                return out
            except Exception: continue
        return {}
    return dict(_FUND.get_or_set(f'{market}:{code}',load,accept=lambda r:bool(r)))
"""
new_quarterly = """def quarterly_fundamentals(code,market):
    def load():
        if market == 'US':
            official = public_fundamentals.fetch_us_sec_quarterly_fundamentals(code)
            if official:
                return official
        krx_valuation = public_fundamentals.fetch_krx_valuation(code) if market == 'KR' else None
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
                out={'basis':'secondary_unverified','verified':False,'period_end':pd.Timestamp(latest).isoformat(),
                     'source':f'https://finance.yahoo.com/quote/{symbol}/financials/',
                     'published_at':None,'revenue_yoy':growth(latest,['Total Revenue']),
                     'operating_income_yoy':growth(latest,['Operating Income']),
                     'eps_yoy':growth(latest,['Diluted EPS','Basic EPS']),
                     'previous_eps_yoy':growth(cols[1],['Diluted EPS','Basic EPS']) if len(cols)>1 else None,
                     'loss':ni<0 if ni is not None else None,
                     'note':'Yahoo Finance 보조 분기표. 공식 공시 접수일 검증 전에는 주도주 실적 통과 근거로 사용하지 않음'}
                if krx_valuation:
                    out['krx_valuation']=krx_valuation
                return out
            except Exception: continue
        return {'basis':'secondary_unavailable','verified':False,'source':'공개 분기자료 미수신',
                'krx_valuation':krx_valuation}
    return dict(_FUND.get_or_set(f'{market}:{code}',load,accept=lambda r:bool(r)))
"""
rep("leader_service.py", old_quarterly, new_quarterly)

rep("leader_service.py",
    "        if 'fundamentals' not in e: e['fundamentals']=quarterly_fundamentals(code,m)\n",
    "        if 'fundamentals' not in e: e['fundamentals']=quarterly_fundamentals(code,m)\n        if m == 'KR' and not e.get('krx_valuation'):\n            e['krx_valuation'] = public_fundamentals.fetch_krx_valuation(code)\n")
rep("leader_service.py",
    "        r['auto_sources']=auto.get('auto_sources',[]);r['auto_errors']=auto.get('auto_errors',[])\n",
    "        r['auto_sources']=auto.get('auto_sources',[]);r['auto_errors']=auto.get('auto_errors',[])\n        r['krx_valuation']=e.get('krx_valuation') or (e.get('fundamentals') or {}).get('krx_valuation')\n        r['fundamentals_verified']=bool((e.get('fundamentals') or {}).get('verified') is True)\n")

# Replace the old fundamentals renderer with a provenance-aware renderer.
import re as _re
new_fund = """async function loadFundamentals(btn,body){
 if(btn.disabled)return;
 btn.disabled=true;
 const original=btn.textContent;
 btn.textContent='조회 중…';
 body.textContent='인증키 없는 공개 재무자료를 확인하는 중입니다.';
 try{
  const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();
  if(pin)headers['X-App-Pin']=pin;
  const res=await fetch('/api/fundamentals',{method:'POST',headers,body:JSON.stringify({code:btn.dataset.code,market:btn.dataset.market})});
  const out=await res.json();
  if(!res.ok||!out.ok)throw new Error(out.error||'실적 조회 실패');
  const d=out.data||{},kv=d.krx_valuation||{};
  const money=v=>v===null||v===undefined?'-':compact(v);
  const ratio=v=>v===null||v===undefined?'-':(Number(v)*100).toFixed(1)+'%';
  const raw=v=>v===null||v===undefined?'-':Number(v).toFixed(1);
  const growthLabel=d.financial_growth_verified?'매출 성장률 (공시)':'매출 성장률 (보조)';
  let html='<div class="fund-grid">';
  html+='<div>매출<b>'+escapeText(money(d.revenue))+'</b></div>';
  html+='<div>'+growthLabel+'<b>'+escapeText(ratio(d.revenue_growth))+'</b></div>';
  html+='<div>순이익<b>'+escapeText(money(d.net_income))+'</b></div>';
  html+='<div>이익 성장률<b>'+escapeText(ratio(d.earnings_growth))+'</b></div>';
  html+='<div>영업이익률<b>'+escapeText(ratio(d.operating_margin))+'</b></div>';
  html+='<div>PER (보조 시세)<b>'+escapeText(raw(d.trailing_pe))+'</b></div>';
  html+='<div>시가총액 (보조 시세)<b>'+escapeText(money(d.market_cap))+'</b></div>';
  html+='<div>52주 변화 (보조 시세)<b>'+escapeText(ratio(d.fifty_two_week_change))+'</b></div>';
  if(d.operating_income!==undefined&&d.operating_income!==null)html+='<div>영업이익 (분기)<b>'+escapeText(money(d.operating_income))+'</b></div>';
  if(d.diluted_eps!==undefined&&d.diluted_eps!==null)html+='<div>희석 EPS (분기)<b>'+escapeText(raw(d.diluted_eps))+'</b></div>';
  html+='</div>';
  if(Object.keys(kv).length){
   html+='<div class="fund-grid">';
   html+='<div>KRX 참고 PER<b>'+escapeText(raw(kv.per))+'</b></div>';
   html+='<div>KRX 참고 PBR<b>'+escapeText(raw(kv.pbr))+'</b></div>';
   html+='<div>KRX EPS<b>'+escapeText(money(kv.eps))+'</b></div>';
   html+='<div>KRX BPS<b>'+escapeText(money(kv.bps))+'</b></div>';
   html+='<div>배당수익률<b>'+escapeText(kv.dividend_yield_pct===null||kv.dividend_yield_pct===undefined?'-':raw(kv.dividend_yield_pct)+'%')+'</b></div>';
   html+='<div>주당배당금<b>'+escapeText(money(kv.dps))+'</b></div>';
   html+='</div><small>KRX 기준일 '+escapeText(kv.as_of||'-')+' · '+escapeText(kv.source||'')+'</small>';
  }
  html+='<div class="fund-quality '+(d.quality_confirmed?'confirmed':'not-confirmed')+'">'+escapeText(d.quality_label||'')+'</div>';
  const sourceGrade=d.source_verified?'공식 공시자료':'보조/참고자료 · 원문 대조 필요';
  const growthGrade=d.financial_growth_verified?'분기 성장 비교 가능':'분기 성장 비교 보류';
  html+='<div class="fund-source"><b>자료원:</b> '+escapeText(d.source||'미확인')+' · '+sourceGrade+' · '+growthGrade+' · 기준일 '+escapeText(d.source_as_of||d.valuation_as_of||'-');
  if(d.period_end)html+=' · 실적기간 종료 '+escapeText(d.period_end);
  html+='</div>';
  if(d.source_note)html+='<small>'+escapeText(d.source_note)+'</small>';
  if(d.sec_fundamentals&&d.sec_fundamentals.source_url)html+='<p><a target="_blank" rel="noopener" href="'+escapeText(d.sec_fundamentals.source_url)+'">SEC 공식 XBRL 원문 ↗</a></p>';
  if(d.dart_url)html+='<p><a target="_blank" rel="noopener" href="'+escapeText(d.dart_url)+'">DART 공개 공시 직접 확인 ↗</a></p>';
  if(d.earnings_risk)html+='<div class="earnings-risk">'+escapeText(d.earnings_risk)+'</div>';
  if(d.error)html+='<small>'+escapeText(d.error)+'</small>';
  body.innerHTML=html;
  btn.textContent=out.cache_hit?'실적 새로보기':'실적 다시보기';
 }catch(e){
  body.textContent='실적 조회 오류: '+e.message;
  btn.textContent=original;
 }finally{btn.disabled=false}
}"""
js = read("static/app.js")
js, n = _re.subn(r"async function loadFundamentals\(btn,body\)\{.*?\n\}", new_fund, js, count=1, flags=_re.S)
if n != 1:
    raise SystemExit("V79.6 PATCH ERROR: loadFundamentals renderer replacement count " + str(n))
write("static/app.js", js)


# Add the floating jump controls after whichever bottom-nav markup the V79 template uses.
html_text = read("templates/index.html")
if 'id="pageJump"' not in html_text:
    jump_html = """\n  <div class="page-jump" id="pageJump" aria-label="페이지 위아래 이동">
    <button id="pageTopBtn" type="button" aria-label="맨 위로 이동" title="맨 위로" hidden><span aria-hidden="true">↑</span><small>맨 위</small></button>
    <button id="pageBottomBtn" type="button" aria-label="맨 아래로 이동" title="맨 아래로"><span aria-hidden="true">↓</span><small>맨 아래</small></button>
  </div>"""
    html_text, html_count = _re.subn(
        r'(<nav\b[^>]*class=["\'][^"\']*bottom-nav[^"\']*["\'][^>]*>.*?</nav>)',
        lambda m: m.group(1) + jump_html,
        html_text, count=1, flags=_re.S
    )
    if html_count != 1:
        raise SystemExit("V79.6 PATCH ERROR: could not locate bottom navigation in index template")
    write("templates/index.html", html_text)

# Append independent controls rather than coupling them to the existing bottom-nav handler.
js_text = read("static/app.js")
if "const pageTopBtn=$('pageTopBtn')" not in js_text:
    jump_js = """
const pageTopBtn=$('pageTopBtn'),pageBottomBtn=$('pageBottomBtn'),pageJump=$('pageJump');
function updatePageJumpVisibility(){
 const y=window.scrollY||document.documentElement.scrollTop||0;
 const max=Math.max(0,document.documentElement.scrollHeight-window.innerHeight);
 if(pageTopBtn)pageTopBtn.hidden=y<240;
 if(pageBottomBtn)pageBottomBtn.hidden=max-y<240;
 if(pageJump)pageJump.hidden=max<320;
}
pageTopBtn?.addEventListener('click',()=>window.scrollTo({top:0,behavior:'smooth'}));
pageBottomBtn?.addEventListener('click',()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'smooth'}));
window.addEventListener('scroll',updatePageJumpVisibility,{passive:true});
window.addEventListener('resize',updatePageJumpVisibility);
updatePageJumpVisibility();
"""
    write("static/app.js", js_text + "\n" + jump_js)

# Refresh the service-worker shell cache so installed clients do not keep old HTML/JS.
sw_text = read("static/sw.js")
sw_text, sw_count = _re.subn(r"const CACHE='[^']+';", "const CACHE='v79.6.0-shell';", sw_text, count=1)
if sw_count != 1:
    raise SystemExit("V79.6 PATCH ERROR: service-worker cache key not found")
write("static/sw.js", sw_text)

css_path = ROOT / "static/app.css"
css_text = css_path.read_text(encoding="utf-8")
if ".page-jump" not in css_text:
    css_text += """
/* V79.6.0: one-tap page navigation, clear of the fixed bottom menu. */
html{scroll-padding-top:84px}
.shell section[id]{scroll-margin-top:84px}
body{padding-bottom:104px}
.page-jump{position:fixed;right:13px;bottom:calc(82px + env(safe-area-inset-bottom));z-index:40;display:flex;flex-direction:column;gap:8px}
.page-jump[hidden],.page-jump button[hidden]{display:none!important}
.page-jump button{width:58px;min-height:52px;border:1px solid #3a5878;border-radius:15px;background:rgba(9,25,44,.96);color:#e4efff;box-shadow:0 8px 24px rgba(0,0,0,.28);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;cursor:pointer;backdrop-filter:blur(12px)}
.page-jump button span{font-size:20px;line-height:20px;font-weight:900}
.page-jump button small{font-size:10px;font-weight:800}
.page-jump button:active{background:#173b62;transform:scale(.97)}
.fund-source{margin-top:8px;padding:9px 10px;border:1px solid #2b405b;border-radius:10px;background:#0a1728;color:#a9bfd9;font-size:11px;line-height:1.5}
@media(min-width:761px){.page-jump{right:max(22px,calc((100vw - 1180px)/2));bottom:24px}}
"""
    css_path.write_text(css_text, encoding="utf-8")

req_text = read("requirements.txt")
if "pykrx>=" not in req_text:
    rep("requirements.txt", "psycopg[binary]>=3.2,<4", "psycopg[binary]>=3.2,<4\npykrx>=1.2.10,<2")

# Bump the application version only on the isolated validation branch.
rep("app.py", "APP_VERSION = 'V79.5.0'", "APP_VERSION = 'V79.6.0'")
repall("templates/index.html", "V79.5.0", "V79.6.0")
repall("static/app.js", "V79.5.0", "V79.6.0")
repall("static/app.js", "V78.17.0", "V79.6.0")
repall("verify_v79.py", "V79.5.0", "V79.6.0")
verify_text = read("verify_v79.py").replace("v79.4.0-shell", "v79.6.0-shell").replace("v79.5.0-shell", "v79.6.0-shell")
write("verify_v79.py", verify_text)
manifest = json.loads(read("static/manifest.json"))
manifest["name"] = str(manifest.get("name", "")).replace("V79.5.0", "V79.6.0")
manifest["short_name"] = str(manifest.get("short_name", "")).replace("V79.5.0", "V79.6.0")
write("static/manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")

import py_compile
py_compile.compile("public_fundamentals.py", doraise=True)
print("V79.6.0 no-key public fundamentals and page navigation patch applied")



# V79.7.0: stricter field-level provenance, verified SEC gates, and dashboard-first layout.
import re as _re

# Replace the runtime wrapper added above with a no-mixing implementation.
new_public_wrapper = """def fetch_fundamentals(code: str, market: str):
    market = 'US' if str(market).upper() == 'US' else 'KR'
    out = _fetch_yahoo_fundamentals(code, market)
    out['market_source'] = 'Yahoo Finance'
    out['market_source_as_of'] = out.get('source_as_of')
    if market == 'US':
        sec = public_fundamentals.fetch_us_sec_quarterly_fundamentals(code)
        if sec:
            # SEC is the only source for these financial-statement fields.
            # Never silently keep Yahoo values when an SEC metric is absent.
            for key in ('revenue', 'net_income', 'operating_income',
                        'operating_margin', 'profit_margin'):
                out[key] = sec.get(key)
            out['eps_diluted'] = sec.get('eps_value') if sec.get('eps_type') == 'diluted' else None
            out['eps_basic'] = sec.get('eps_value') if sec.get('eps_type') == 'basic' else None
            out['eps_type'] = sec.get('eps_type')
            out['revenue_growth'] = sec.get('revenue_yoy')
            out['operating_income_yoy'] = sec.get('operating_income_yoy')
            out['earnings_growth'] = sec.get('eps_yoy')
            out['previous_eps_yoy'] = sec.get('previous_eps_yoy')
            out['currency'] = sec.get('currency')
            out['source'] = 'SEC EDGAR CompanyFacts (분기 공시) + Yahoo Finance (시장 지표)'
            out['source_url'] = sec.get('source_url')
            out['source_as_of'] = sec.get('published_at')
            out['period_end'] = sec.get('period_end')
            out['published_at'] = sec.get('published_at')
            out['basis'] = sec.get('basis')
            out['metric_basis'] = 'sec_quarterly'
            out['source_verified'] = True
            out['financial_growth_verified'] = bool(
                sec.get('verified') is True
                and sec.get('basis') == 'quarterly_yoy'
                and sec.get('same_quarter_verified') is True
                and sec.get('published_at')
            )
            out['sec_fundamentals'] = sec
            out['metric_sources'] = {
                key: ('SEC EDGAR' if sec.get(key) is not None else 'SEC 항목 미제공')
                for key in ('revenue', 'net_income', 'operating_income', 'eps_value',
                            'revenue_yoy', 'operating_income_yoy', 'eps_yoy')
            }
            fs, fl, fr = build_fundamental_outlook(out)
            complete = out['financial_growth_verified'] and all(
                sec.get(k) is not None for k in
                ('revenue_yoy', 'operating_income_yoy', 'eps_yoy', 'previous_eps_yoy')
            )
            out['outlook_score'] = fs if complete else None
            out['outlook_label'] = fl if complete else 'SEC 공시 일부 항목 확인 · 성장성 판단 보류'
            out['outlook_reasons'] = fr if complete else ['공식 분기자료 일부 항목 미확인']
            out['quality_confirmed'] = bool(
                complete and fs >= 70 and sec.get('loss') is not True
                and sec.get('operating_margin') is not None
                and sec.get('operating_margin') > 0
            )
            out['quality_label'] = (
                'SEC 공시 기반 실적 확인 우량' if out['quality_confirmed']
                else 'SEC 공시자료 확인 · 우량 확정 아님'
            )
            out['source_note'] = sec.get('note')
        else:
            out['source'] = 'Yahoo Finance (보조자료; SEC 공식 분기자료 미확인)'
            out['metric_basis'] = 'secondary_summary'
            out['source_verified'] = False
            out['financial_growth_verified'] = False
            out['quality_confirmed'] = False
            out['quality_label'] = 'SEC 공식 분기자료 미확인 · 참고용'
            out['source_note'] = 'Yahoo 재무 요약은 보조자료입니다. 공식 분기 성장성 판단에 사용하지 않습니다.'
        return out

    krx = public_fundamentals.fetch_krx_valuation(code)
    out['dart_url'] = public_fundamentals.public_dart_search_url()
    out['metric_basis'] = 'secondary_summary'
    out['financial_growth_verified'] = False
    out['quality_confirmed'] = False
    out['outlook_score'] = None
    out['outlook_label'] = '분기 재무성장 공식 검증 대기'
    out['source_verified'] = False
    if krx:
        out['krx_valuation'] = krx
        out['source'] = 'KRX 기반 참고 가치지표 (pykrx) + Yahoo Finance 보조 실적'
        out['valuation_available'] = bool(krx.get('available'))
        out['valuation_fresh'] = bool(krx.get('fresh'))
        out['source_as_of'] = krx.get('as_of')
        out['valuation_source'] = krx.get('source')
        out['valuation_as_of'] = krx.get('as_of')
        out['quality_label'] = (
            'KRX 참고 가치지표 수신 · 분기 실적 원문 확인 필요'
            if krx.get('fresh') else 'KRX 가치지표 수신 지연 · 최신 자료 확인 필요'
        )
        out['source_note'] = krx.get('note')
    else:
        out['source'] = 'Yahoo Finance (보조자료; KRX 가치지표 미확인)'
        out['valuation_available'] = False
        out['valuation_fresh'] = False
        out['quality_label'] = 'KRX/DART 공식 자료 확인 대기'
        out['source_note'] = 'KRX 가치지표를 가져오지 못했습니다. DART 공개 공시 원문을 확인하세요.'
    return out
"""
engine_text = read("engine.py")
engine_text, wrapper_count = _re.subn(
    r"def fetch_fundamentals\(code: str, market: str\):.*?(?=\n\ndef diagnostic_market\(\):)",
    new_public_wrapper.rstrip(), engine_text, count=1, flags=_re.S
)
if wrapper_count != 1:
    raise SystemExit("V79.7 PATCH ERROR: engine fundamentals wrapper replacement failed")
if "import public_fundamentals" not in engine_text:
    engine_text = engine_text.replace("import market_data_quality\n", "import market_data_quality\nimport public_fundamentals\n")
write("engine.py", engine_text)

# A financial gate must require a verified SEC-style filing date, not just a Yahoo quarter table.
leader_text = read("leader_engine.py")
if "def financial_period_current(" not in leader_text:
    helper = """def financial_period_current(f, now):
    if not isinstance(f, dict):
        return False
    ft = timestamp(f.get('period_end'))
    pub = timestamp(f.get('published_at'))
    current = timestamp(now)
    return bool(
        f.get('verified') is True
        and f.get('basis') == 'quarterly_yoy'
        and f.get('source')
        and ft is not None and pub is not None and current is not None
        and 0 <= (current - ft).days <= 150
        and pub <= current
    )


"""
    leader_text = leader_text.replace("def momentum(df):", helper + "def momentum(df):")
old_gate = """    financial_current = (f.get('basis') == 'quarterly_yoy' and f.get('source') and
                         ft is not None and 0 <= (pd.Timestamp(now)-ft).days <= 150 and
                         (pub is None or pub <= pd.Timestamp(now)))"""
if old_gate in leader_text:
    leader_text = leader_text.replace(old_gate, "    financial_current = financial_period_current(f, now)")
elif "financial_current = financial_period_current(f, now)" not in leader_text:
    raise SystemExit("V79.7 PATCH ERROR: leader financial gate anchor missing")
write("leader_engine.py", leader_text)

# Show source and reporting period separately in the per-stock fundamentals detail.
new_fund = """async function loadFundamentals(btn,body){
 if(btn.disabled)return;
 btn.disabled=true;
 const original=btn.textContent;
 btn.textContent='조회 중…';
 body.textContent='공식 공시와 참고자료의 출처·기준일을 구분해 확인하는 중입니다.';
 try{
  const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();
  if(pin)headers['X-App-Pin']=pin;
  const res=await fetch('/api/fundamentals',{method:'POST',headers,body:JSON.stringify({code:btn.dataset.code,market:btn.dataset.market})});
  const out=await res.json();
  if(!res.ok||!out.ok)throw new Error(out.error||'실적 조회 실패');
  const d=out.data||{},kv=d.krx_valuation||{},sec=d.sec_fundamentals||null;
  const money=v=>v===null||v===undefined?'-':compact(v);
  const ratio=v=>v===null||v===undefined?'-':(Number(v)*100).toFixed(1)+'%';
  const raw=v=>v===null||v===undefined?'-':Number(v).toFixed(2);
  const secUsed=!!sec;
  const revenueLabel=secUsed?'최근 분기 매출 (SEC)':'매출 (Yahoo 참고)';
  const netLabel=secUsed?'최근 분기 순이익 (SEC)':'순이익 (Yahoo 참고)';
  const revenueGrowthLabel=secUsed?'매출 YoY (SEC)':'매출 성장률 (보조)';
  const earningsGrowthLabel=secUsed?'EPS YoY (SEC)':'이익 성장률 (보조)';
  let html='<div class="fund-grid">';
  html+='<div>'+revenueLabel+'<b>'+escapeText(money(d.revenue))+'</b></div>';
  html+='<div>'+revenueGrowthLabel+'<b>'+escapeText(ratio(d.revenue_growth))+'</b></div>';
  html+='<div>'+netLabel+'<b>'+escapeText(money(d.net_income))+'</b></div>';
  html+='<div>'+earningsGrowthLabel+'<b>'+escapeText(ratio(d.earnings_growth))+'</b></div>';
  html+='<div>'+(secUsed?'영업이익률 (SEC)':'영업이익률 (Yahoo 참고)')+'<b>'+escapeText(ratio(d.operating_margin))+'</b></div>';
  html+='<div>PER (Yahoo 참고)<b>'+escapeText(raw(d.trailing_pe))+'</b></div>';
  html+='<div>시가총액 (Yahoo 참고)<b>'+escapeText(money(d.market_cap))+'</b></div>';
  html+='<div>52주 변화 (Yahoo 참고)<b>'+escapeText(ratio(d.fifty_two_week_change))+'</b></div>';
  if(d.operating_income!==undefined&&d.operating_income!==null)html+='<div>'+(secUsed?'최근 분기 영업이익 (SEC)':'영업이익 (Yahoo 참고)')+'<b>'+escapeText(money(d.operating_income))+'</b></div>';
  const epsValue=secUsed?(sec.eps_value):(d.diluted_eps);
  if(epsValue!==undefined&&epsValue!==null)html+='<div>'+(secUsed?(sec.eps_type==='diluted'?'희석 EPS (SEC)':'기본 EPS (SEC)'):'EPS (Yahoo 참고)')+'<b>'+escapeText(raw(epsValue))+'</b></div>';
  html+='</div>';
  if(Object.keys(kv).length){
   html+='<div class="fund-grid">';
   html+='<div>KRX 참고 PER<b>'+escapeText(raw(kv.per))+'</b></div>';
   html+='<div>KRX 참고 PBR<b>'+escapeText(raw(kv.pbr))+'</b></div>';
   html+='<div>KRX 참고 EPS<b>'+escapeText(money(kv.eps))+'</b></div>';
   html+='<div>KRX 참고 BPS<b>'+escapeText(money(kv.bps))+'</b></div>';
   html+='<div>배당수익률 (KRX 참고)<b>'+escapeText(kv.dividend_yield_pct===null||kv.dividend_yield_pct===undefined?'-':raw(kv.dividend_yield_pct)+'%')+'</b></div>';
   html+='<div>주당배당금 (KRX 참고)<b>'+escapeText(money(kv.dps))+'</b></div>';
   html+='</div>';
   html+='<div class="fund-source">KRX 수집일 '+escapeText(kv.as_of||'-')+' · '+(kv.fresh?'최근 거래일 자료':'수집 지연 자료')+' · '+escapeText(kv.indicator_update_note||'')+'</div>';
   if(kv.guide_url)html+='<p><a target="_blank" rel="noopener" href="'+escapeText(kv.guide_url)+'">KRX 투자지표 산출·갱신 기준 ↗</a></p>';
  }
  html+='<div class="fund-quality '+(d.quality_confirmed?'confirmed':'not-confirmed')+'">'+escapeText(d.quality_label||'')+'</div>';
  const sourceGrade=secUsed?'SEC 공식 공시자료':'보조/참고자료 · 원문 대조 필요';
  const growthGrade=d.financial_growth_verified?'분기 성장 비교 가능':'분기 성장 비교 보류';
  html+='<div class="fund-source"><b>자료원:</b> '+escapeText(d.source||'미확인')+' · '+sourceGrade+' · '+growthGrade;
  if(d.source_as_of)html+=' · 자료 접수/수집일 '+escapeText(d.source_as_of);
  if(d.period_end)html+=' · 실적기간 종료 '+escapeText(d.period_end);
  if(d.market_source_as_of)html+=' · 시장지표 기준 '+escapeText(d.market_source_as_of);
  html+='</div>';
  if(secUsed&&!sec.user_agent_configured)html+='<small>SEC 자동접근 식별을 위해 서버 SEC_USER_AGENT에 운영자 연락처를 포함하는 설정을 권장합니다. API 인증키는 필요하지 않습니다.</small>';
  if(d.source_note)html+='<small>'+escapeText(d.source_note)+'</small>';
  if(sec&&sec.source_url)html+='<p><a target="_blank" rel="noopener" href="'+escapeText(sec.source_url)+'">SEC 공식 XBRL 원문 ↗</a></p>';
  if(d.dart_url)html+='<p><a target="_blank" rel="noopener" href="'+escapeText(d.dart_url)+'">DART 공개 공시 직접 확인 ↗</a></p>';
  if(d.earnings_risk)html+='<div class="earnings-risk">'+escapeText(d.earnings_risk)+'</div>';
  if(d.error)html+='<small>'+escapeText(d.error)+'</small>';
  body.innerHTML=html;
  btn.textContent=out.cache_hit?'실적 새로보기':'실적 다시보기';
 }catch(e){
  body.textContent='실적 조회 오류: '+e.message;
  btn.textContent=original;
 }finally{btn.disabled=false}
}"""
js_text=read("static/app.js");
js_text, fund_count = _re.subn(
    r"async function loadFundamentals\(btn,body\)\{.*?\n\}",
    new_fund, js_text, count=1, flags=_re.S
);
if fund_count != 1:
    raise SystemExit("V79.7 PATCH ERROR: fundamentals UI replacement failed")
write("static/app.js", js_text)

# Put the actionable market summary before the long research tools; retain every section and ID.
def reorder_dashboard_sections():
    html_text = read("templates/index.html")
    main_match = _re.search(r"(<main\b[^>]*>)(.*?)(</main>)", html_text, flags=_re.S)
    if not main_match:
        raise SystemExit("V79.7 PATCH ERROR: main shell not found")
    body = main_match.group(2)
    token_re = _re.compile(r"</?section\b[^>]*>", _re.I)
    blocks = []
    depth = 0
    block_start = None
    opening_tag = None
    for token in token_re.finditer(body):
        tag = token.group(0)
        if tag.startswith("</"):
            depth -= 1
            if depth < 0:
                raise SystemExit("V79.7 PATCH ERROR: unbalanced section tags")
            if depth == 0 and block_start is not None:
                line_start = body.rfind("\n", 0, block_start) + 1
                start = line_start if not body[line_start:block_start].strip() else block_start
                id_match = _re.search(r"\bid=[\"']([^\"']+)[\"']", opening_tag or "")
                blocks.append({
                    "id": id_match.group(1) if id_match else None,
                    "start": start, "end": token.end(),
                    "text": body[start:token.end()],
                })
                block_start = None
                opening_tag = None
        else:
            if depth == 0:
                block_start = token.start()
                opening_tag = tag
            depth += 1
    if depth != 0 or not blocks:
        raise SystemExit("V79.7 PATCH ERROR: incomplete top-level sections")
    for left, right in zip(blocks, blocks[1:]):
        if body[left["end"]:right["start"]].strip():
            raise SystemExit("V79.7 PATCH ERROR: unexpected non-section content; refusing unsafe reorder")
    priority = [
        "workbenchSection", "answerCard", "homeSection", "summaryRow",
        "finalActionSection", "topPick", "noBuyCard", "moneySection",
        "buyFocusSection", "etfFocusSection", "scalpFocusSection",
        "budgetTopSection", "resultsSection", "status", "cards",
        "qualitySection", "sectorSection", "accumulationSection",
        "surgeRadarSection", "liveSearchSection", "leaderSection",
        "autoReportSection", "portfolioCenter", "autoStrategySection",
        "strategyDashboardSection", "performanceSection", "feedbackSection",
        "promptCenterSection", "settingsSection",
    ]
    by_id = {item["id"]: item for item in blocks if item["id"]}
    ordered = [by_id[key] for key in priority if key in by_id]
    used = {item["id"] for item in ordered}
    ordered.extend(item for item in blocks if item["id"] not in used)
    reordered = body[:blocks[0]["start"]] + "\n\n".join(
        item["text"].strip("\n") for item in ordered
    ) + body[blocks[-1]["end"]:]
    html_text = html_text[:main_match.start(2)] + reordered + html_text[main_match.end(2):]
    write("templates/index.html", html_text)

reorder_dashboard_sections()

# Recalculate the jump buttons when dynamic analysis expands or contracts the page.
js_text=read("static/app.js")
if "pageJumpResizeObserver" not in js_text:
    js_text += """
const pageJumpResizeObserver = (typeof ResizeObserver !== 'undefined' && document.querySelector('main.shell'))
 ? new ResizeObserver(updatePageJumpVisibility) : null;
if(pageJumpResizeObserver)pageJumpResizeObserver.observe(document.querySelector('main.shell'));
"""
    write("static/app.js", js_text)

css_path = ROOT / "static/app.css"
css_text = read("static/app.css")
css_text += """
/* V79.7.0 dashboard-first layout and consistent section rhythm. */
main.shell{display:flex;flex-direction:column;gap:14px}
main.shell>section{margin-top:0!important;margin-bottom:0!important;min-width:0}
main.shell>section[id]{scroll-margin-top:88px}
html{scroll-padding-top:88px}
.fund-source a{color:#8fc7ff;text-decoration:none}
@media(max-width:760px){
 main.shell{gap:10px;padding:10px 10px 120px}
 main.shell>section{min-width:0}
 .page-jump{right:10px;bottom:calc(82px + env(safe-area-inset-bottom))}
 .fund-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
}
"""
write("static/app.css", css_text)

# Version/cache bump for the isolated validation service only.
for path in ("app.py","templates/index.html","static/app.js","static/sw.js","static/manifest.json","verify_v79.py"):
    try:
        value=read(path)
    except FileNotFoundError:
        continue
    value=value.replace("V79.6.0","V79.7.0").replace("V79.5.0","V79.7.0")
    value=value.replace("V78.17.0","V79.7.0").replace("v79.6.0-shell","v79.7.0-shell")
    value=value.replace("v79.5.0-shell","v79.7.0-shell")
    write(path,value)

import py_compile
py_compile.compile("public_fundamentals.py", doraise=True)
py_compile.compile("leader_engine.py", doraise=True)
print("V79.7.0 verified data provenance and dashboard-first layout applied")
