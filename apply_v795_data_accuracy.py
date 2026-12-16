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
""", """        if not market_data.get('price_data_ready') and held_price <= 0:
            qty = 0
            if not market_data.get('daily_fresh'):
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
    "const md=item.market_data||{};if(md.status&&!md.daily_fresh)return{level:'red',text:'🔴 일봉 갱신 확인 필요 · 신규진입 보류',why:[md.reason||'최신 완료 일봉을 확인하지 못했습니다.','출처 '+(md.provider||'미확인')+' · 기준일 '+(md.last_bar_date||'-')]};if(md.status&&!md.adjustment_verified)return{level:'red',text:'🔴 수정주가 미검증 · 신규진입 보류',why:['배당·분할 등 기업행동 조정 자료가 확인되지 않았습니다.','가격 출처 '+(md.provider||'미확인')+' · '+(md.adjustment_status||'-')]};if(md.price_data_ready===false&&item.market==='US'&&md.fx_verified===false)return{level:'red',text:'🔴 환율 미검증 · 미국 종목 신규진입 보류',why:['환율 출처 '+(md.fx_source||'미확인')+' · 기준시각 '+(md.fx_as_of||'미확인')]};const g=String(item.grade||'C'),q=Number(item.qty||0),r=Number(item.rrr||0),m=Number(item.momentum||0),o=Number(item.opportunity_score||0),rank=Number(item.buyable_rank||0),sess=sessionForItem(item);")

print("V79.5.0 data-accuracy patch applied")
