from datetime import datetime, timezone, timedelta
from app import _merge_holding_history

def test_history_merge_preserves_initial_basis():
    now = datetime.now(timezone.utc)
    at = (now-timedelta(minutes=2)).isoformat()
    later = (now-timedelta(minutes=1)).isoformat()
    row = dict(key='KR|TEST|1',quoteAt=at,lastObservedAt=at,native=100,stopNative=90,targetNative=110,qty=10,lastNative=100,rank=4,label='hold')
    first = _merge_holding_history([], [row])
    assert len(first)==1 and first[0]['returnPct'] is None
    update = dict(row,lastObservedAt=later,lastNative=111,hit='target',hitAt=later,native=105)
    merged = _merge_holding_history(first,[update])
    assert len(merged)==1 and merged[0]['native']==100
    assert abs(merged[0]['returnPct']-11)<1e-8
    assert merged[0]['hit']=='target'
    assert _merge_holding_history(merged,[row])==merged
    assert _merge_holding_history([], [dict(row,native=0)])==[]
