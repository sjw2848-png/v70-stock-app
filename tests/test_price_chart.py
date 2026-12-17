from datetime import datetime, timezone
import pandas as pd
from app import _chart_payload

def test_chart_indicators():
    df=pd.DataFrame(dict(Open=[100]*65,High=[102]*65,Low=[99]*65,Close=[101]*65,Volume=[1000]*65),index=pd.date_range('2025-01-01',periods=65))
    rows=_chart_payload(df,True,'KR',datetime.now(timezone.utc))
    assert len(rows)==65
    assert rows[3]['ma5'] is None
    assert rows[-1]['ma60']==101
    assert rows[-1]['atr14']==3
    df.iloc[-1,1]=0
    assert len(_chart_payload(df,True,'KR',datetime.now(timezone.utc)))==64

from app import _chart_levels

def test_nearest_swing_support_and_resistance():
    lows=[99,98,90,97,98,99,100,101,102]
    highs=[102,103,110,108,107,106,105,104,103]
    rows=[dict(date=f'2026-01-{i+1:02d}',low=l,high=h,close=100,open=100,volume=1) for i,(l,h) in enumerate(zip(lows,highs))]
    levels=_chart_levels(rows)
    assert levels['support']['price']==90
    assert levels['resistance']['price']==110
    assert levels['method']=='5-bar swing · latest 60 daily bars'

def test_swing_levels_unknown_when_history_insufficient():
    rows=[dict(date=f'2026-01-0{i+1}',low=99,high=101,close=100,open=100,volume=1) for i in range(4)]
    levels=_chart_levels(rows)
    assert levels['support'] is None
    assert levels['resistance'] is None
    assert levels['reason']=='insufficient_history'
