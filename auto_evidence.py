"""Automatic public-provider evidence. Missing fields never imply a safe trade."""
from datetime import datetime, timezone, timedelta
import xml.etree.ElementTree as ET

import pandas as pd
import requests
import yfinance as yf
import engine
import market_calendar
from leader_engine import finite, timestamp

_META=engine._TTLCache(90,maxsize=128)
_INTRADAY=engine._TTLCache(60,maxsize=96)
_SECTOR=engine._TTLCache(300,maxsize=24)
_HALTS=engine._TTLCache(60,maxsize=2)
# Sector ETFs are explicitly proxies, not exact industry indices.
US_SECTOR_ETFS={'Basic Materials':'XLB','Communication Services':'XLC','Consumer Cyclical':'XLY',
               'Consumer Defensive':'XLP','Energy':'XLE','Financial Services':'XLF',
               'Healthcare':'XLV','Industrials':'XLI','Real Estate':'XLRE',
               'Technology':'XLK','Utilities':'XLU'}


def same_time_volume(frame,market,now,interval_minutes=5):
    """Compare only complete bars through an identical cutoff on 20 prior sessions.
    Never extrapolate a partially completed 5-minute bar.
    """
    if frame is None or frame.empty or 'Volume' not in frame: return None
    if not 1<=interval_minutes<=30: return None
    ix=pd.DatetimeIndex(frame.index)
    if ix.tz is None or ix.has_duplicates or not ix.is_monotonic_increasing: return None
    tz=market_calendar.ET if market=='US' else market_calendar.KST
    local_now=now.astimezone(tz);local=ix.tz_convert(tz)
    start,end=market_calendar.regular_hours(market,str(local_now.date()))
    if not market_calendar.market_session(market,now)['open']: return None
    elapsed=local_now.hour*60+local_now.minute-start
    if elapsed<interval_minutes:return None
    cutoff=start+(elapsed//interval_minutes)*interval_minutes
    series=pd.to_numeric(frame.Volume,errors='coerce')
    if series.isna().any() or (series<0).any(): return None
    daily={};expected=(cutoff-start)//interval_minutes
    for day in sorted(set(local.date)):
        date_key=str(day);open_min,close_min=market_calendar.regular_hours(market,date_key)
        # Exclude holidays, shortened prior sessions and incomplete/missing intervals.
        if day.weekday()>=5 or market_calendar.is_holiday(market,date_key) or close_min<cutoff:continue
        mins=local.hour*60+local.minute
        mask=(local.date==day)&(mins>=open_min)&(mins+interval_minutes<=cutoff)
        indices=mins[mask]
        if len(indices)!=expected or list(indices)!=list(range(open_min,cutoff,interval_minutes)):continue
        daily[day]=float(series.iloc[mask].sum())
    today=local_now.date();prior=[v for d,v in daily.items() if d<today][-20:]
    if today not in daily or len(prior)<20 or sum(prior)<=0:return None
    endtime=datetime.combine(today,datetime.min.time(),tzinfo=tz)+timedelta(minutes=cutoff)
    return {'verified':True,'source':'Yahoo Finance 5m OHLCV (20 complete matched sessions)',
            'session':'regular','as_of':endtime.isoformat(),'sample_days':20,
            'current':daily[today],'historical_mean':sum(prior)/20,'interval_minutes':interval_minutes,
            'cutoff_local':endtime.strftime('%H:%M'),'note':'완료된 5분봉까지만 같은 시각과 비교. 현재 부분봉 추정 없음'}


def parse_active_halts(xml,now):
    """Positive-only official halt evidence. Absence is NOT global risk clearance."""
    root=ET.fromstring(xml);active={}
    for item in root.findall('.//item'):
        fields={child.tag.split('}')[-1].lower():str(child.text or '').strip() for child in item}
        symbol=fields.get('issuesymbol') or fields.get('symbol')
        if not symbol:continue
        resumed=fields.get('resumptiontradetime') or fields.get('resumptiontime')
        if resumed:continue
        # Feed fetch time alone cannot prove an old halt is still active.
        date=fields.get('haltdate');time=fields.get('halttime')
        if not date or not time:continue
        try:
            at=pd.Timestamp(f'{date} {time}').tz_localize(market_calendar.ET).tz_convert('UTC')
            age=(pd.Timestamp(now)-at).total_seconds()
            if not 0<=age<=3*86400:continue
        except Exception:continue
        active[symbol.upper()]={'suspended':True,'halt_time':at.isoformat(),
                                'reason':fields.get('reasoncode') or fields.get('reason','')}
    return active


def active_halts(now):
    def load():
        resp=requests.get('https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts',timeout=8,
                          headers={'User-Agent':'Mozilla/5.0 V78 research dashboard'})
        resp.raise_for_status();return parse_active_halts(resp.text,now)
    return _HALTS.get_or_set('US',load)


def sector_proxy(info,now):
    symbol=US_SECTOR_ETFS.get(info.get('sector'))
    if not symbol:return None
    def load():
        bars=yf.Ticker(symbol).history(period='1y',auto_adjust=True,timeout=8)
        if bars is None or len(bars)<200:return None
        close=bars.Close
        day=pd.Timestamp(bars.index[-1]).tz_convert(market_calendar.ET).date() if bars.index.tz else pd.Timestamp(bars.index[-1]).date()
        if not 0<=(now.astimezone(market_calendar.ET).date()-day).days<=7:return None
        return {'trend':bool(close.iloc[-1]>close.tail(50).mean()>close.tail(200).mean()),
                'symbol':symbol,'as_of':str(day),'kind':'sector_etf_proxy','source':f'https://finance.yahoo.com/quote/{symbol}/'}
    return _SECTOR.get_or_set(symbol,load,accept=lambda r:r is not None)


def collect(code,market,now=None):
    now=now or datetime.now(timezone.utc);out={'auto_sources':[],'auto_errors':[]}
    info={};symbol=None
    for candidate in engine._yahoo_symbol_candidates(code,market):
        try:
            value=_META.get_or_set(candidate,lambda: yf.Ticker(candidate).get_info(),accept=lambda r:bool(r))
            if value and value.get('currency')==('USD' if market=='US' else 'KRW') and finite(value.get('regularMarketPrice')) is not None:
                info=value;symbol=candidate;break
        except Exception as exc:out['auto_errors'].append({'source':'Yahoo metadata','error':str(exc)[:120]})
    if info:
        ts=finite(info.get('regularMarketTime'));price=finite(info.get('regularMarketPrice'))
        if ts is not None:
            out.update(quote_time=datetime.fromtimestamp(ts,timezone.utc).isoformat(),quote_session='regular',quote_price=price)
        bid,ask=finite(info.get('bid')),finite(info.get('ask'))
        if bid is not None and ask is not None and 0<bid<=ask:
            out['spread_observed_pct']=(ask-bid)/((ask+bid)/2)*100
            # bid/ask without its own timestamp is useful reference, not validated live spread.
            bt,at=finite(info.get('bidTime')),finite(info.get('askTime'))
            if bt and at and all(0<=now.timestamp()-t<=180 for t in (bt,at)):
                out['spread_pct']=out['spread_observed_pct']
        earnings=finite(info.get('earningsTimestampStart') or info.get('earningsTimestamp'))
        if earnings:
            out['earnings_at']=datetime.fromtimestamp(earnings,timezone.utc).isoformat()
            out['earnings_estimated']=info.get('isEarningsDateEstimate') is not False
        out['business_summary']=str(info.get('longBusinessSummary') or '')[:1600]
        out['sector']=info.get('sector');out['industry']=info.get('industry')
        out['financial_extras']={k:finite(info.get(k)) for k in ['totalDebt','totalCash','operatingCashflow','freeCashflow','returnOnEquity','currentRatio','debtToEquity','priceToBook','trailingPE']}
        keys={'revenue':'totalRevenue','revenue_growth':'revenueGrowth','earnings_growth':'earningsGrowth',
              'operating_margin':'operatingMargins','profit_margin':'profitMargins','trailing_pe':'trailingPE',
              'market_cap':'marketCap','net_income':'netIncomeToCommon'}
        out['summary_fundamentals']={k:finite(info.get(v)) for k,v in keys.items()}
        out['summary_fundamentals'].update(currency=info.get('currency'),source='Yahoo Finance metadata',
                                           business_summary=out['business_summary'],financial_extras=out['financial_extras'])
        out['auto_sources'].append({'name':'Yahoo quote/business/financial metadata','url':f'https://finance.yahoo.com/quote/{symbol}/','quote_time':out.get('quote_time')})
    if market=='US' and info:
        try:
            proxy=sector_proxy(info,now)
            if proxy:out.update(industry_trend=proxy['trend'],industry_proxy=proxy)
        except Exception as exc:out['auto_errors'].append({'source':'US sector ETF','error':str(exc)[:120]})
    if market_calendar.market_session(market,now)['open'] and symbol:
        try:
            def load():return yf.Ticker(symbol).history(period='1mo',interval='5m',prepost=False,auto_adjust=False,timeout=8)
            history=_INTRADAY.get_or_set(symbol,load,accept=lambda r:r is not None and not r.empty)
            matched=same_time_volume(history,market,now)
            if matched:out['matched_volume']=matched
        except Exception as exc:out['auto_errors'].append({'source':'matched intraday volume','error':str(exc)[:120]})
    if market=='US':
        try:
            halt=active_halts(now).get(code.upper())
            if halt:
                out['risk']={'verified':True,'source':'https://www.nasdaqtrader.com/rss.aspx?feed=tradehalts',
                             'as_of':now.isoformat(),'flags':{'suspended':True},'event':halt,
                             'note':'공식 정지 이벤트만 확인. 목록 부재는 위험 없음 판정이 아님'}
            out['auto_sources'].append({'name':'Nasdaq current halt feed (positive events only)','url':'https://www.nasdaqtrader.com/Trader.aspx?id=TradeHalts'})
        except Exception as exc:out['auto_errors'].append({'source':'Nasdaq halt feed','error':str(exc)[:120]})
    return out
