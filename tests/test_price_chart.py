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
