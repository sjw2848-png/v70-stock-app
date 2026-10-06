import threading
from datetime import datetime,timezone,timedelta
import pandas as pd
import pytest
from workbench import Workbench,BusyError,select_research_rows,build_runner
from auto_evidence import same_time_volume,parse_active_halts
import market_calendar as mc
import app as server

def test_job_coalescing_isolation_and_saved_result():
    gate=threading.Event();saved=[];done=threading.Event()
    def run(s,o,p):gate.wait(2);p('test',50);return {'records':[]}
    def save(owner,result):saved.append(owner);done.set()
    wb=Workbench(run,save,max_active=1)
    key,reused=wb.start('alice',{},{});assert not reused
    assert wb.start('alice',{}, {})==(key,True)
    assert wb.status(key,'bob') is None
    with pytest.raises(BusyError):wb.start('bob',{}, {})
    gate.set();assert done.wait(3)
    # save happens immediately before the ready transition; use the lock to inspect eventually.
    for _ in range(100):
        if wb.status(key,'alice')['state']=='ready':break
        threading.Event().wait(.01)
    assert wb.status(key,'alice')['state']=='ready';assert saved==['alice']
    assert wb.latest('bob') is None

def test_market_selection_prefers_conditions_over_raw_score():
    rows=[{'market':m,'score':score,'research':{'bucket':bucket}} for m in ['KR','US'] for score,bucket in [(99,'excluded'),(60,'technical_review')]]
    selected=select_research_rows(rows,1)
    assert len(selected)==2 and all(r['score']==60 for r in selected)

def test_matched_volume_requires_twenty_complete_sessions():
    now=datetime(2026,9,29,14,1,tzinfo=timezone.utc) # US 10:01
    days=[];day=now.astimezone(mc.ET).date()
    while len(days)<21:
        if day.weekday()<5 and not mc.is_holiday('US',str(day)):days.append(day)
        day-=timedelta(days=1)
    times=[]
    for day in reversed(days):
        start=pd.Timestamp(str(day)+' 09:30',tz=mc.ET)
        times.extend(pd.date_range(start,periods=6,freq='5min'))
    frame=pd.DataFrame({'Volume':100},index=pd.DatetimeIndex(times))
    matched=same_time_volume(frame,'US',now)
    assert matched['sample_days']==20 and matched['current']==600 and matched['cutoff_local']=='10:00'
    assert same_time_volume(frame.iloc[1:],'US',now) is None
    assert same_time_volume(frame.tz_localize(None),'US',now) is None
    bad=frame.copy();bad.iloc[0,0]=-1;assert same_time_volume(bad,'US',now) is None

def test_halt_positive_only_and_resumption():
    now=datetime(2026,9,29,15,tzinfo=timezone.utc)
    xml='<rss><channel><item><IssueSymbol>AAA</IssueSymbol><HaltDate>09/29/2026</HaltDate><HaltTime>10:00</HaltTime></item><item><IssueSymbol>BBB</IssueSymbol><HaltDate>09/29/2026</HaltDate><HaltTime>10:00</HaltTime><ResumptionTradeTime>10:30</ResumptionTradeTime></item></channel></rss>'
    assert list(parse_active_halts(xml,now))==['AAA']
    assert parse_active_halts('<rss/>',now)=={}

def test_api_jobs_cookie_owner_isolation(monkeypatch):
    monkeypatch.setattr(server,'APP_PIN','')
    wb=Workbench(lambda s,o,p:{'leaders':{'items':[]},'records':[]})
    monkeypatch.setattr(server,'_workbench',wb)
    a=server.app.test_client();b=server.app.test_client()
    d=a.post('/api/workbench/start',json={}).get_json();assert d['ok']
    assert a.get('/api/workbench/status/'+d['job_id']).status_code==200
    assert b.get('/api/workbench/status/'+d['job_id']).status_code==404
    assert a.post('/api/workbench/start',json={'options':{'scan_limit':100}}).status_code==400
    assert a.post('/api/workbench/start',json=[]).status_code==400
