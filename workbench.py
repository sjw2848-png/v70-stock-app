"""One bounded background workflow per owner/settings; injectable for offline tests."""
import hashlib
import json
import secrets
import threading
import time
from datetime import datetime, timezone


class BusyError(Exception):
    pass


class Workbench:
    def __init__(self,runner,save=None,load=None,max_active=2):
        self.runner,self.save,self.load=runner,save,load
        self.max_active=max_active;self.lock=threading.RLock();self.jobs={}

    def start(self,owner,settings,options,force=False):
        digest=hashlib.sha256(json.dumps([owner,settings,options],sort_keys=True).encode()).hexdigest()
        with self.lock:
            for job in self.jobs.values():
                if job['key']==digest and (job['state']=='running' or (not force and job['state']=='ready' and time.time()-job['updated_ts']<90)):
                    return job['id'],True
            if sum(j['state']=='running' for j in self.jobs.values())>=self.max_active:
                raise BusyError('다른 분석이 진행 중입니다. 잠시 후 다시 실행하세요.')
            key=secrets.token_hex(16)
            self.jobs[key]={'id':key,'key':digest,'owner':owner,'state':'running','phase':'준비',
                            'percent':0,'updated_ts':time.time(),'result':None,'error':None}
            finished=[k for k,j in self.jobs.items() if j['state']!='running']
            for old in finished[:-24]:self.jobs.pop(old,None)
        thread=threading.Thread(target=self._run,args=(key,settings,options),daemon=True,name='v78-workbench')
        thread.start();return key,False

    def _run(self,key,settings,options):
        def progress(phase,percent):
            with self.lock:self.jobs[key].update(phase=phase,percent=max(0,min(100,percent)),updated_ts=time.time())
        try:
            result=self.runner(settings,options,progress)
            persisted=False
            if self.save:
                try:self.save(self.jobs[key]['owner'],result);persisted=True
                except Exception:result.setdefault('warnings',[]).append('서버 이력 저장 실패. 이번 결과는 화면에서 확인 가능.')
            with self.lock:self.jobs[key].update(state='ready',phase='완료',percent=100,result=result,persisted=persisted,updated_ts=time.time())
        except Exception as exc:
            with self.lock:self.jobs[key].update(state='error',phase='분석 중단',error=str(exc)[:180],updated_ts=time.time())

    def status(self,key,owner):
        with self.lock:
            job=self.jobs.get(key)
            if not job or job['owner']!=owner:return None
            return {k:v for k,v in job.items() if k not in {'owner','key','updated_ts'}}

    def latest(self,owner):
        with self.lock:
            done=[j for j in self.jobs.values() if j['owner']==owner and j['state']=='ready']
            if done:return max(done,key=lambda j:j['updated_ts'])['result']
        if self.load:
            try:return self.load(owner)
            except Exception:return None
        return None


def select_research_rows(rows,per_market):
    priority={'technical_review':0,'breakout_wait':1,'volume_watch':2,'pullback':3,
              'trend_watch':4,'data_missing':5,'excluded':6}
    selected=[]
    for market in ('KR','US'):
        group=[r for r in rows if r['market']==market]
        group.sort(key=lambda r:(priority.get(r.get('research',{}).get('bucket'),5),-r['score']))
        selected+=group[:per_market]
    return selected


def build_runner(analyze,discover,scan,search,news,cache_callback=None):
    def runner(settings,options,progress):
        warnings=[]
        progress('한국·미국 기본 종목 분석',5)
        base=analyze(settings)
        if cache_callback:cache_callback(settings,base)
        progress('두 시장 상승 종목 탐색',30)
        radar=discover('ALL',options['min_change'],options['kr_turnover_eok']*1e8,
                       options['us_turnover_million']*1e6,30,True)
        seeds=[]
        for market in ('KR','US'):
            first=[{**r,'market':market,'sources':['V78 후보']} for r in base.get('results',[]) if r.get('ok') and r.get('category')==market]
            second=[{**r,'sources':['급등주']} for r in radar.get('items',[]) if r['market']==market]
            seen=set()
            for n in range(max(len(first),len(second))):
                for group in [first,second]:
                    if n<len(group) and group[n]['code'] not in seen:
                        seen.add(group[n]['code']);seeds.append(group[n])
        progress('시세·실적·발표일·거래량 자동 수집',45)
        leaders=scan(seeds,options['scan_limit'])
        selected=select_research_rows(leaders.get('items',[]),options['report_count'])
        lookup={(r.get('category'),r['code']):r for r in base.get('results',[]) if r.get('ok')}
        records=[]
        for idx,row in enumerate(selected):
            market,code=row['market'],row['code']
            progress(f'15관점 리포트 자료 {idx+1}/{len(selected)}',70+int(idx/max(len(selected),1)*25))
            try:
                item=lookup.get((market,code))
                if not item:item=search(code,settings,market_hint=market)['item']
                evidence=row['audit_input']['evidence'];fund=dict(evidence.get('summary_fundamentals') or {})
                fund.update(quarterly=evidence.get('fundamentals',{}),business_summary=evidence.get('business_summary'),
                            financial_extras=evidence.get('financial_extras',{}))
                issue={}
                try:issue=news(code,market)
                except Exception:issue={'error':'뉴스 조회 실패','items':[]}
                records.append({'item':{**item,'leader':row},'fund':fund,'news':issue,
                                'sources':row.get('seed_sources',[]),'meta':{}})
            except Exception as exc:warnings.append(f'{market}:{code} 리포트 실패: {str(exc)[:100]}')
        progress('시장별 후보·검증 상태 정리',98)
        return {'generated_at':datetime.now(timezone.utc).isoformat(),'base':base,'radar':radar,
                'leaders':leaders,'records':records,'warnings':warnings,
                'scope_note':leaders.get('scope_note',''),
                'partial':bool(radar.get('errors') or leaders.get('errors') or warnings or any(r.get('auto_errors') for r in leaders.get('items',[])) or not records)}
    return runner
