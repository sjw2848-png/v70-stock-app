const $=id=>document.getElementById(id);
const SETTINGS_KEY='v78.9.0-settings', SNAPSHOT_KEY='v70-shared-last-snapshot';
const HISTORY_KEY='v78.3.0-recommendation-history', RANK_KEY='v78.3.0-rank-baseline';
const LEGACY_SNAPSHOT_KEYS=['v70.13.1-last-snapshot','v70.13-last-snapshot','v70.12-last-snapshot','v70.11-last-snapshot','v70.10-last-snapshot','v70.9-last-snapshot'];
const fields=['budget','tradeBudget','longBudget','savingGoal','monthlySaving','currentSaving','riskPct','stopPct','minRrr','trustMode','mode','topN','held','appPin','accountId'];
const ACCOUNT_SECRET_KEY='v78-account-secret';
const ACCOUNT_ID_KEY='v78-account-id-v1';
let allResults=[],activeFilter='ALL',installPrompt=null,showAll=false,currentSector='ALL',serverSessions=null,currentAnalysisData=null;

// V78.16.0: fallback calendar (server /health overrides it). Includes 5/1, 7/17 제헌절, 12/31 and 2027.
const KR_HOLIDAYS=new Set(['2026-01-01','2026-02-16','2026-02-17','2026-02-18','2026-03-02','2026-05-01','2026-05-05','2026-05-25','2026-06-03','2026-07-17','2026-08-17','2026-09-24','2026-09-25','2026-10-05','2026-10-09','2026-12-25','2026-12-31','2027-01-01','2027-02-08','2027-02-09','2027-03-01','2027-05-05','2027-05-13','2027-07-19','2027-08-16','2027-09-14','2027-09-15','2027-09-16','2027-10-04','2027-10-11','2027-12-27','2027-12-31']);
const US_HOLIDAYS=new Set(['2026-01-01','2026-01-19','2026-02-16','2026-04-03','2026-05-25','2026-06-19','2026-07-03','2026-09-07','2026-11-26','2026-12-25','2027-01-01','2027-01-18','2027-02-15','2027-03-26','2027-05-31','2027-06-18','2027-07-05','2027-09-06','2027-11-25','2027-12-24']);
const US_EARLY_CLOSE=new Set(['2026-11-27','2026-12-24','2027-11-26']);
let serverSessionsAt=0;
function setServerSessions(s){if(s&&typeof s==='object'){serverSessions=s;serverSessionsAt=Date.now();window.renderTradeDecision?.()}}
function mergeServerHolidays(h){try{(h?.KR||[]).forEach(d=>KR_HOLIDAYS.add(d));(h?.US||[]).forEach(d=>US_HOLIDAYS.add(d));(h?.US_EARLY_CLOSE||[]).forEach(d=>US_EARLY_CLOSE.add(d))}catch(e){}}
function zoneNow(timeZone){const p={};new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).forEach(x=>{if(x.type!=='literal')p[x.type]=x.value});return{date:`${p.year}-${p.month}-${p.day}`,weekday:p.weekday,hour:Number(p.hour),minute:Number(p.minute),local_time:`${String(p.hour).padStart(2,'0')}:${String(p.minute).padStart(2,'0')}`}}
function normalizeMarket(market){return String(market||'KR').toUpperCase()==='US'?'US':'KR'}
function clientMarketSession(market){
 const m=normalizeMarket(market),isUS=m==='US',z=zoneNow(isUS?'America/New_York':'Asia/Seoul'),mins=z.hour*60+z.minute,weekend=z.weekday==='Sat'||z.weekday==='Sun',holiday=(isUS?US_HOLIDAYS:KR_HOLIDAYS).has(z.date),usClose=US_EARLY_CLOSE.has(z.date)?780:960;
 let state='closed',label='장 마감',open=false,extended_open=false;
 if(weekend||holiday){state='closed';label=weekend?'주말 휴장':'공휴일 휴장'}
 else if(!isUS){
  if(mins<510){state='pre_wait';label='개장 전'}
  else if(mins<540){state='preopen';label='시가 동시호가'}
  else if(mins<930){state='regular';label='정규장 거래중';open=true}
  else if(mins<940){state='post_wait';label='정규장 종료·시간외 대기'}
  else if(mins<1200){state='post';label='시간외 거래';extended_open=true}
  else{state='after';label='장 마감'}
 }else{
  if(mins<240){state='pre_wait';label='프리마켓 대기'}
  else if(mins<570){state='premarket';label='프리마켓';extended_open=true}
  else if(mins<usClose){state='regular';label=usClose<960?'정규장 거래중(조기폐장일)':'정규장 거래중';open=true}
  else if(mins<(usClose<960?1020:1200)){state='afterhours';label='애프터마켓';extended_open=true}
  else{state='after';label='장 마감'}
 }
 return{market:m,open,regular_open:open,extended_open,tradable:open||extended_open,state,label,date:z.date,local_time:z.local_time,calendar_covered:['2026','2027'].includes(z.date.slice(0,4)),policy:'regular_session_only_for_immediate_signal'}
}
function marketSession(market){const m=normalizeMarket(market);const s=serverSessions&&serverSessions[m];return s&&typeof s.open==='boolean'&&Date.now()-serverSessionsAt<60000?s:clientMarketSession(m)}
function itemMarket(x){return (x&&((x.market==='US')||(x.category==='US')))?'US':'KR'}
function sessionForItem(x){return marketSession(itemMarket(x))}
function phaseActionLabel(s){if(s.open)return'정규장 거래 가능';if(s.state==='premarket')return'프리마켓 관찰';if(s.state==='afterhours')return'애프터마켓 관찰';if(s.state==='preopen')return'동시호가 관찰';if(s.state==='post')return'시간외 관찰';return s.label}
function closedActionText(x,base='관심 후보'){const s=sessionForItem(x);if(s.open)return base;if(['premarket','preopen'].includes(s.state))return `⏰ ${s.label} · ${base}`;if(s.state==='pre_wait')return `⏳ ${s.label} · ${base}`;return `📅 ${s.label} · 다음 정규장 ${base}`}
function leaderGateStatus(x,key){const g=(x?.leader?.gates||[]).find(z=>z.key===key);return g?.status||'UNKNOWN'}
function immediateAllowed(x){return sessionForItem(x).open===true&&x?.leader?.state==='review'&&leaderGateStatus(x,'live_quote')==='PASS'&&leaderGateStatus(x,'quote_alignment')!=='FAIL'}
function sessionSummary(){const kr=marketSession('KR'),us=marketSession('US');return `🇰🇷 한국 ${kr.label} ${kr.local_time||''} · 🇺🇸 미국 ${us.label} ${us.local_time||''}`.trim()}
function marketCandidateStats(valid){
 const qualified=valid.filter(x=>x.opportunity_eligible&&!x.hard_block);
 const buy=qualified.filter(x=>Number(x.qty||0)>0);
 const queued=qualified.filter(x=>Number(x.qty||0)<=0&&x.allocation_wait);
 const near=valid.filter(x=>!x.opportunity_eligible&&x.near_buy_candidate&&!x.hard_block);
 const krStock=buy.filter(x=>itemMarket(x)==='KR'&&x.category!=='ETF'),krEtf=buy.filter(x=>x.category==='ETF'),usStock=buy.filter(x=>itemMarket(x)==='US');
 return{qualified,buy,queued,near,krStock,krEtf,usStock,krAll:[...krStock,...krEtf],usAll:usStock};
}
function renderMarketDecisionGrid(valid,data){
 const box=$('marketDecisionGrid');if(!box)return;const st=marketCandidateStats(valid),ctx=data?.market_context||{};
 const mk=(m)=>{const s=marketSession(m),flag=m==='US'?'🇺🇸':'🇰🇷',name=m==='US'?'미국':'한국',all=st.qualified.filter(x=>itemMarket(x)===m),allocated=all.filter(x=>Number(x.qty||0)>0),near=st.near.filter(x=>itemMarket(x)===m),openNow=allocated.filter(immediateAllowed).length,c=ctx[m]||{};const breadth=c.sample?`${escapeText(c.label||'')} ${Number(c.score||0).toFixed(0)}점 · 20일선 위 ${Number(c.above_ma20_pct||0).toFixed(0)}% · 5일 상승 ${Number(c.positive_5d_pct||0).toFixed(0)}%`:'시장 확산도 계산 중';return `<div class="market-decision ${s.open?'market-open':'market-closed'}"><div><b>${flag} ${name}</b><span>${escapeText(s.label)} · ${escapeText(s.local_time||'')}</span></div><strong>기준통과 ${all.length}개 · 실제배정 ${allocated.length}개${near.length?` · 근접 ${near.length}개`:''}</strong><small>${breadth}<br>${s.open?(openNow?`정규장 즉시 후보 ${openNow}개`:'정규장 중 · 배정 가능한 후보 없음'):s.extended_open?'연장거래는 관찰만 · 다음 정규장 재검증':'다음 정규장 재검증'}</small></div>`};
 box.innerHTML=mk('KR')+mk('US');
}
function fmt(n){return Number(n||0).toLocaleString('ko-KR')}
function compact(n){if(n===null||n===undefined)return'-';const v=Number(n);if(!Number.isFinite(v))return'-';return new Intl.NumberFormat('ko-KR',{notation:'compact',maximumFractionDigits:1}).format(v)}
function pct(n){if(n===null||n===undefined)return'-';const v=Number(n);return`${v>=0?'+':''}${v.toFixed(2)}%`}
function escapeText(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function dateLabel(iso){try{return new Intl.DateTimeFormat('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(new Date(iso))}catch(e){return iso||'없음'}}
function loadJson(key,fallback){try{let raw=localStorage.getItem(key);if(!raw&&key===HISTORY_KEY)raw=localStorage.getItem('v78.1.0-recommendation-history')||localStorage.getItem('v70.15.0-recommendation-history')||localStorage.getItem('v70.14.2-recommendation-history')||localStorage.getItem('v70.14.1-recommendation-history');if(!raw&&key===RANK_KEY)raw=localStorage.getItem('v78.1.0-rank-baseline')||localStorage.getItem('v70.15.0-rank-baseline')||localStorage.getItem('v70.14.2-rank-baseline')||localStorage.getItem('v70.14.1-rank-baseline');const v=JSON.parse(raw||'null');return v??fallback}catch(e){return fallback}}
function saveJson(key,value){try{localStorage.setItem(key,JSON.stringify(value))}catch(e){}}
function resultKey(x){return `${x.category||x.market||''}:${x.code||''}`}
function candidateRankList(results){const strict=sortedDefault((results||[]).filter(x=>x.category!=='ETF'&&candidateTier(x)==='buy'));const queue=sortedDefault((results||[]).filter(x=>x.category!=='ETF'&&candidateTier(x)==='queue'));const watch=sortedDefault((results||[]).filter(x=>x.category!=='ETF'&&candidateTier(x)==='watch'&&!strict.includes(x)));return [...strict,...queue,...watch].slice(0,10)}
function annotateRankChanges(data){const base=loadJson(RANK_KEY,{items:{}}),prev=base.items||{},list=candidateRankList(data.results||[]);list.forEach((x,i)=>{const rank=i+1,k=resultKey(x),old=prev[k];x.client_rank=rank;if(!old){x.rank_trend='🆕 신규 TOP10';x.top3_streak=rank<=3?1:0}else{const delta=Number(old.rank||0)-rank;x.rank_trend=delta>0?`▲ ${old.rank}→${rank}`:delta<0?`▼ ${old.rank}→${rank}`:'▬ 순위 유지';x.top3_streak=rank<=3?Number(old.top3_streak||0)+1:0}})}
function saveRankBaseline(data){const items={};candidateRankList(data.results||[]).forEach((x,i)=>{items[resultKey(x)]={rank:i+1,top3_streak:Number(x.top3_streak||0)}});saveJson(RANK_KEY,{generated_at:data.generated_at||new Date().toISOString(),items})}
function rankBadge(x){if(!x)return'';const streak=Number(x.top3_streak||0);return `${x.rank_trend||''}${streak>=2?` · 🔥 ${streak}회 연속 분석 TOP3`:''}`.trim()}
function localDayKey(iso){try{const d=new Date(iso);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`}catch(e){return String(iso||'').slice(0,10)}}
function tradingDaysElapsed(startIso,endIso,market){try{const m=normalizeMarket(market),hol=m==='US'?US_HOLIDAYS:KR_HOLIDAYS;let d=new Date(startIso),end=new Date(endIso),count=0;d=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()));const e=new Date(Date.UTC(end.getUTCFullYear(),end.getUTCMonth(),end.getUTCDate()));while(d<e&&count<370){d.setUTCDate(d.getUTCDate()+1);const wd=d.getUTCDay(),key=d.toISOString().slice(0,10);if(wd!==0&&wd!==6&&!hol.has(key))count++}return count}catch(e){return 0}}
function updateRecommendationHistory(data){const history=loadJson(HISTORY_KEY,[]),nowIso=data.generated_at||new Date().toISOString(),nowMs=new Date(nowIso).getTime();const current=new Map((data.results||[]).filter(x=>x.ok).map(x=>[resultKey(x),x]));
 history.forEach(r=>{const x=current.get(r.result_key);if(!x)return;const currency=r.currency||(r.market==='US'?'USD':'KRW');const price=Number(x.price_native||(currency==='KRW'?x.price_krw:0));const base=Number(r.recommend_price_native||(currency==='KRW'?r.recommend_price:0));if(!price||!base||String(x.currency||'KRW')!==currency)return;const ret=(price/base-1)*100;r.current_price_native=price;r.current_price_as_of=x.price_as_of||null;r.current_return=Number(ret.toFixed(2));r.last_seen_at=nowIso;r.observed_max_return=Math.max(Number(r.observed_max_return??ret),ret);r.observed_min_return=Math.min(Number(r.observed_min_return??ret),ret);const td=tradingDaysElapsed(r.created_at,nowIso,r.market||((r.result_key||'').startsWith('US:')?'US':'KR'));if(td>=1&&r.d1_return==null)r.d1_return=Number(ret.toFixed(2));if(td>=3&&r.d3_return==null)r.d3_return=Number(ret.toFixed(2));if(td>=5&&r.d5_return==null)r.d5_return=Number(ret.toFixed(2));if(td>=10&&r.d10_return==null)r.d10_return=Number(ret.toFixed(2));if(td>=20&&r.d20_return==null)r.d20_return=Number(ret.toFixed(2));if(r.target_native&&price>=Number(r.target_native))r.status='🎯 목표 관찰';else if(r.stop_native&&price<=Number(r.stop_native))r.status='🛑 손절선 관찰';else r.status='진행중'});
 const individual=sortedDefault((data.results||[]).filter(x=>x.ok&&x.category!=='ETF'&&candidateTier(x)==='buy'))[0];const etf=sortedDefault((data.results||[]).filter(x=>x.ok&&x.category==='ETF'&&candidateTier(x)==='buy'))[0];const scalp=(data.scalp_candidates||[])[0];const picks=[];if(individual)picks.push({lane:'개별주',item:individual,target:individual.target1_krw,stop:individual.stop1_krw});if(etf)picks.push({lane:'ETF',item:etf,target:etf.target1_krw,stop:etf.stop1_krw});if(scalp){const x=current.get(`${scalp.category||'KR'}:${scalp.code}`)||current.get(`KR:${scalp.code}`)||current.get(`US:${scalp.code}`);if(x)picks.push({lane:scalp.trade_class||'단기트레이딩',item:x,target:scalp.target_krw,stop:scalp.stop_krw,scalp})}
 const day=localDayKey(nowIso);picks.filter(p=>immediateAllowed(p.item)).forEach(p=>{const x=p.item,id=`${day}|${p.lane}|${resultKey(x)}`;if(history.some(r=>r.id===id))return;const quoteVerified=x.leader?.quote_price_verified===true;const referenceNative=quoteVerified?Number(x.leader.quote_price):Number(x.price_native||0);history.unshift({id,lane:p.lane,result_key:resultKey(x),market:normalizeMarket(x.market||x.category),code:x.code,name:x.name,created_at:nowIso,recommend_price:Number(x.price_krw||0),recommend_price_native:referenceNative,currency:x.currency||'KRW',price_as_of:quoteVerified?(x.leader.quote_time||nowIso):(x.price_as_of||null),price_source:quoteVerified?'검증된 정규장 호가':(x.price_source||'미확인'),price_basis:quoteVerified?'verified_live_quote':(x.price_basis||'daily_bar'),quote_timestamp_verified:quoteVerified,suggested_entry:Number(p.scalp?.entry_krw||x.entry_krw||0),target:Number(p.target||0),stop:Number(p.stop||0),target_native:(Number(x.price_native||0)>0&&Number(x.price_krw||0)>0)?Number(x.price_native)*Number(p.target||x.target1_krw||x.price_krw)/Number(x.price_krw):null,stop_native:(Number(x.price_native||0)>0&&Number(x.price_krw||0)>0)?Number(x.price_native)*Number(p.stop||x.stop1_krw||x.price_krw)/Number(x.price_krw):null,opportunity_score:Number(x.opportunity_score||0),estimated_win_rate:Number(x.estimated_win_rate||50),validation_score:Number(x.backtest?.validation_score||0),reliability_factor:Number(x.backtest?.reliability_factor||0.5),market_regime:x.market_regime||'UNKNOWN',data_quality:Number(x.data_quality?.score||x.data_quality_score||0),tech:p.scalp?.tech||x.tech||'',current_return:0,observed_max_return:0,observed_min_return:0,d1_return:null,d3_return:null,d5_return:null,d10_return:null,d20_return:null,status:'진행중'})});
 const cutoff=Date.now()-120*864e5;const kept=history.filter(r=>new Date(r.created_at).getTime()>=cutoff).slice(0,200);saveJson(HISTORY_KEY,kept)}
function perfCell(v){if(v===null||v===undefined)return'-';const n=Number(v);return `${n>=0?'+':''}${n.toFixed(1)}%`}
function renderPerformance(){const box=$('performanceCards'),sum=$('performanceSummary'),history=loadJson(HISTORY_KEY,[]);box.innerHTML='';if(!history.length){sum.textContent='아직 누적된 추천 기록이 없습니다. 오늘 추천부터 이 기기에 자동 저장됩니다.';return}const d3=history.filter(x=>x.d3_return!==null&&x.d3_return!==undefined);if(d3.length){const plus=d3.filter(x=>Number(x.d3_return)>0).length,avg=d3.reduce((a,x)=>a+Number(x.d3_return||0),0)/d3.length;sum.innerHTML=`D+3 관찰 <b>${d3.length}건</b> · 플러스 비율 <b>${Math.round(plus/d3.length*100)}%</b> · 평균 <b>${perfCell(avg)}</b> <span>※ 과거 관찰값, 미래 승률 아님</span>`}else sum.textContent=`추천 기록 ${history.length}건 · D+3 데이터가 쌓이는 중입니다.`;history.slice(0,10).forEach(r=>{const d=document.createElement('div');d.className='performance-item';d.innerHTML=`<div class="perf-head"><span>${escapeText(r.lane)}</span><b>${escapeText(r.name)}</b><em>${escapeText(r.status||'진행중')}</em></div><small>${dateLabel(r.created_at)} · 추천가 ${Number(r.recommend_price_native||(r.currency==='KRW'||!r.currency?r.recommend_price:0)||0).toLocaleString(r.currency==='USD'?'en-US':'ko-KR',{maximumFractionDigits:r.currency==='USD'?2:0})} ${r.currency||'KRW'} · 기준일 ${escapeText(r.price_as_of||'미확인')} · 실시간시각 ${r.quote_timestamp_verified?'검증':'미검증'}</small><div class="perf-grid"><span>D+1<b>${perfCell(r.d1_return)}</b></span><span>D+3<b>${perfCell(r.d3_return)}</b></span><span>D+5<b>${perfCell(r.d5_return)}</b></span><span>D+10<b>${perfCell(r.d10_return)}</b></span><span>D+20<b>${perfCell(r.d20_return)}</b></span><span>현재<b>${perfCell(r.current_return)}</b></span></div><div class="perf-range">관찰 최고 ${perfCell(r.observed_max_return)} · 관찰 최저 ${perfCell(r.observed_min_return)}</div>`;box.appendChild(d)})}
function feedbackStats(rows){
 const done=rows.filter(r=>r.d5_return!==null&&r.d5_return!==undefined);if(!done.length)return null;
 const wins=done.filter(r=>Number(r.d5_return)>0).length,avg=done.reduce((a,r)=>a+Number(r.d5_return||0),0)/done.length;
 const brier=done.reduce((a,r)=>{const p=Math.max(0,Math.min(1,Number(r.estimated_win_rate||50)/100)),y=Number(r.d5_return)>0?1:0;return a+(p-y)*(p-y)},0)/done.length;
 const group=(key)=>{const m={};done.forEach(r=>{const k=String(r[key]||'UNKNOWN');(m[k]??=[]).push(Number(r.d5_return||0))});return Object.entries(m).map(([k,v])=>({k,n:v.length,avg:v.reduce((a,b)=>a+b,0)/v.length,win:v.filter(x=>x>0).length/v.length*100})).sort((a,b)=>b.n-a.n)};
 return{n:done.length,win:wins/done.length*100,avg,brier,byTech:group('tech'),byRegime:group('market_regime'),byLane:group('lane')};
}
function renderFeedback(){const box=$('feedbackEngine'),history=loadJson(HISTORY_KEY,[]),st=feedbackStats(history);if(!box)return;if(!st){box.innerHTML='<div class="quality-empty">D+5 완료 기록이 쌓이면 전략·시장국면별 자동 피드백을 표시합니다.</div>';return}const fmtGroup=(title,arr)=>`<div class="feedback-group"><b>${title}</b>${arr.slice(0,5).map(x=>`<span>${escapeText(x.k)} · ${x.n}건 · 승 ${x.win.toFixed(0)}% · 평균 ${perfCell(x.avg)}</span>`).join('')}</div>`;let calibration=st.brier<=.20?'양호':st.brier<=.25?'보통':'주의';const done=history.filter(r=>r.d5_return!==null&&r.d5_return!==undefined),recent=done.slice(0,20),base=done.slice(20);let drift='표본부족',driftClass='';if(recent.length>=10&&base.length>=10){const rw=recent.filter(r=>Number(r.d5_return)>0).length/recent.length*100,bw=base.filter(r=>Number(r.d5_return)>0).length/base.length*100,delta=rw-bw;drift=delta<=-15?'위험':delta<=-8?'주의':'정상';driftClass=` · 최근-기준 ${delta>=0?'+':''}${delta.toFixed(0)}%p`;}box.innerHTML=`<div class="feedback-kpis"><span>모델 드리프트<b>${drift}${driftClass}</b></span><span>D+5 표본<b>${st.n}건</b></span><span>실현 플러스 비율<b>${st.win.toFixed(0)}%</b></span><span>평균수익<b>${perfCell(st.avg)}</b></span><span>확률오차(Brier)<b>${st.brier.toFixed(3)} · ${calibration}</b></span></div>${fmtGroup('전략별',st.byTech)}${fmtGroup('시장국면별',st.byRegime)}${fmtGroup('추천유형별',st.byLane)}<p class="quality-note">Brier는 0에 가까울수록 저장 당시 추정확률과 실제 D+5 방향이 잘 맞았다는 뜻입니다. 표본 20건 미만은 결론보다 관찰용으로 보세요.</p>`}
function saveSettings(){const d={};fields.forEach(k=>d[k]=$(k).value);localStorage.setItem(SETTINGS_KEY,JSON.stringify(d));try{const id=String($('accountId')?.value||'').trim().toLowerCase();if(id)localStorage.setItem(ACCOUNT_ID_KEY,id)}catch(e){}}
function saveAccountSecret(){try{sessionStorage.setItem(ACCOUNT_SECRET_KEY,String($('accountPassword')?.value||''))}catch(e){}}
function loadSettings(){try{let raw=localStorage.getItem(SETTINGS_KEY);if(!raw){raw=localStorage.getItem('v78.6.3-settings')||localStorage.getItem('v78.6.2-settings')||localStorage.getItem('v78.6.1-settings')||localStorage.getItem('v78.6.0-settings')||localStorage.getItem('v78.3.0-settings')||localStorage.getItem('v78.1.0-settings')||localStorage.getItem('v70.14.2-settings')||localStorage.getItem('v70.14.1-settings');if(raw){const old=JSON.parse(raw||'{}');delete old.accountPassword;localStorage.setItem(SETTINGS_KEY,JSON.stringify(old));raw=JSON.stringify(old)}}const d=JSON.parse(raw||'{}');fields.forEach(k=>{if(d[k]!==undefined)$(k).value=d[k]});if($('accountId')&&!String($('accountId').value||'').trim())$('accountId').value=localStorage.getItem(ACCOUNT_ID_KEY)||'';const pw=sessionStorage.getItem(ACCOUNT_SECRET_KEY)||'';if($('accountPassword'))$('accountPassword').value=pw;for(const k of ['v78.6.3-settings','v78.6.2-settings','v78.6.1-settings','v78.6.0-settings','v78.5.0-settings']){try{const od=JSON.parse(localStorage.getItem(k)||'null');if(od&&od.accountPassword!==undefined){delete od.accountPassword;localStorage.setItem(k,JSON.stringify(od))}}catch(_){}}}catch(e){}}
fields.forEach(k=>$(k).addEventListener('change',saveSettings));
function settingsPayload(){return{budget:Number($('budget').value||0),trade_budget:Number($('tradeBudget').value||0),long_budget:Number($('longBudget').value||0),saving_goal_krw:Number($('savingGoal').value||1000000),monthly_saving_krw:Number($('monthlySaving').value||100000),current_saving_krw:Number($('currentSaving').value||0),risk_pct:Number($('riskPct').value||0),stop_pct:Number($('stopPct').value||0),min_rrr:Number($('minRrr').value||1.5),trust_mode:$('trustMode').value,mode:$('mode').value,top_n:Number($('topN').value||60),held:$('held').value.trim()}}
function updateMoneyNote(){const budget=Number($('budget').value||0),trade=Number($('tradeBudget').value||0),risk=Number($('riskPct').value||0);$('moneyNote').textContent=`현재 설정: 전체 ${fmt(budget)}원 · 종목당 ${fmt(trade)}원 · 최대 허용손실 ${fmt(budget*risk/100)}원`}
function beginnerVerdict(item){
 if(!item||!item.ok)return{level:'red',text:'🔴 데이터 확인 필요',why:['데이터를 정상적으로 받지 못했습니다.']};
 if(item.hard_block)return{level:'red',text:'🔴 안전장치: 신규매수 금지',why:(item.risk_flags&&item.risk_flags.length?item.risk_flags:['데이터 신뢰도 또는 극저유동성 기준 미충족'])};
 const g=String(item.grade||'C'),q=Number(item.qty||0),r=Number(item.rrr||0),m=Number(item.momentum||0),o=Number(item.opportunity_score||0),rank=Number(item.buyable_rank||0),sess=sessionForItem(item);
 const leaderVerified=item.leader?.state==='review';
 const leaderLabel=item.leader?.research?.label||item.leader?.label||'주도주 검증 대기';
 const wait=Number(item.entry_krw||0)<Number(item.price_krw||0)*.995;
 if(item.opportunity_eligible&&q>0){
  const rankText=rank?` · 후보 ${rank}위`:'';
  const adaptive=item.adaptive_candidate?' · 강세장 적응형':'';
  if(!leaderVerified){return{level:'green',text:`🟢 매수 검토 후보${rankText}${adaptive} · 검증대기`,why:[`기본 엔진 조건 통과 · 수익기회 ${o.toFixed(0)}점 · 손익비 1:${r.toFixed(2)}`,`주도주 검증: ${leaderLabel}`,'공식 위험·실시간 호가 등 미확인 항목이 남아 있으면 즉시매수 신호로 올리지 않습니다.']};}
  if(!sess.open){const action=sess.state==='pre'?'⏰ 장전 관심 후보':'📅 다음 장 관심 후보';return{level:'green',text:`${action}${rankText}${adaptive}`,why:[`${sess.label} — 지금 즉시 매수 신호로 보지 마세요.`,`수익기회 ${o.toFixed(0)}점 · ${g}급 · 손익비 1:${r.toFixed(2)}`,item.candidate_reason||`다음 정규장에 거래량·갭을 다시 확인한 뒤 ${reportNative(item,item.entry_krw)} 부근 판단`]};}
  if(item.adaptive_candidate)return{level:'green',text:`🟢 강세장 분할 후보${rankText}`,why:[item.candidate_reason||`시장 확산도 ${Number(item.market_breadth_score||0).toFixed(0)}점`,`손익비 1:${r.toFixed(2)} · 모멘텀 ${m.toFixed(0)}점`,`${q}주 이내 소액 분할 · 과열 시 추격 금지`]};
  if(wait)return{level:'green',text:`🟢 이 가격 오면 매수 후보${rankText}`,why:[`수익기회 ${o.toFixed(0)}점 · ${g}급`,`손익비 1:${r.toFixed(2)} · 모멘텀 ${m.toFixed(0)}점`,`${reportNative(item,item.entry_krw)} 부근에서 ${q}주 이내 분할`]};
  return{level:'green',text:`🔥 매수 가능 후보${rankText}`,why:[`수익기회 ${o.toFixed(0)}점 · ${g}급`,`손익비 1:${r.toFixed(2)} · 모멘텀 ${m.toFixed(0)}점`,`예산·허용손실 기준 ${q}주 이내`]};
 }
 if(item.opportunity_eligible&&item.allocation_wait)return{level:'yellow',text:'🟡 기준통과 · 계좌 위험한도 순번대기',why:[item.candidate_reason||`수익기회 ${o.toFixed(0)}점`,'종목 자체 기준은 통과했지만 현재 동시 신규진입 위험한도가 찼습니다.','기존 후보 종료·수량 감소 뒤 다시 배정합니다.']};
 if(item.near_buy_candidate)return{level:'yellow',text:sess.open?'🟡 강세장 진입 근접':closedActionText(item,'진입 근접'),why:[item.candidate_reason||`수익기회 ${o.toFixed(0)}점`,`시장 확산도 ${Number(item.market_breadth_score||0).toFixed(0)}점 · ${item.market_breadth_label||''}`,'한 단계 추가 확인 시 분할 후보로 승격될 수 있습니다.']};
 if(o>=62&&q>0)return{level:'yellow',text:sess.open?'🟡 공격형은 분할 관찰':closedActionText(item,'공격형 관찰'),why:[`수익기회 ${o.toFixed(0)}점`,`손익비 1:${r.toFixed(2)} · 모멘텀 ${m.toFixed(0)}점`,sess.open?'신호 한 가지 더 확인 후 소액 진입 검토':'다음 정규장 시초 갭·거래량 재확인']};
 if(o>=52)return{level:'yellow',text:sess.open?'🟡 관찰 후보':closedActionText(item,'관찰 후보'),why:[`수익기회 ${o.toFixed(0)}점 · 아직 진입조건 부족`,`손익비 1:${r.toFixed(2)} · 모멘텀 ${m.toFixed(0)}점`,'가격이나 거래량이 좋아지면 순위가 올라갑니다.']};
 return{level:'red',text:'🔴 현재는 후순위',why:[`수익기회 ${o.toFixed(0)}점`,`손익비 1:${r.toFixed(2)} · 모멘텀 ${m.toFixed(0)}점`,'지금은 더 강한 후보가 우선입니다.']};
}
function scoreItem(x){return Number(x.opportunity_score||0)*10+Number(x.rrr||0)*5+Number(x.momentum||0)+(x.opportunity_eligible?1000:0)-(x.hard_block?2000:0)}
function sortedDefault(items){return[...items].sort((a,b)=>scoreItem(b)-scoreItem(a))}
function sessionSorted(items){return sortedDefault(items).sort((a,b)=>Number(immediateAllowed(b))-Number(immediateAllowed(a))||scoreItem(b)-scoreItem(a))}
function candidateTier(x){
 if(!x||!x.ok||x.hard_block)return'blocked';
 // V78.16: a full LEADER review is an execution-verification tier, not a prerequisite
 // for showing a model-qualified candidate.  Immediate execution remains strict.
 if(x.opportunity_eligible&&Number(x.qty||0)>0)return'buy';
 if(x.opportunity_eligible&&x.allocation_wait)return'queue';
 if(x.near_buy_candidate)return'watch';
 if(Number(x.opportunity_score||0)>=55&&Number(x.rrr||0)>=1&&Number(x.qty_capacity||0)>0)return'watch';
 return'other';
}
function applyLeaderPackToAnalysis(pack){
 const rows=pack?.items||[];if(!rows.length||!allResults.length)return 0;
 const map=new Map(rows.map(r=>[`${r.market}:${String(r.code).toUpperCase()}`,r]));let n=0;
 allResults.forEach(x=>{const m=itemMarket(x),k=`${m}:${String(x.code||'').toUpperCase()}`,r=map.get(k);if(r){x.leader=r;n++}});
 if(currentAnalysisData){currentAnalysisData.results=allResults;overallDecision(currentAnalysisData);renderFinalAction(currentAnalysisData);renderTopPick();renderBuyFocus();renderEtfFocus();renderBudgetTop();renderCards();window.renderTradeDecision?.()}
 return n;
}
window.V78ApplyLeaderPack=applyLeaderPackToAnalysis;

function marketFocusData(market){
 const m=normalizeMarket(market),valid=allResults.filter(x=>x&&x.ok&&x.category!=='ETF'&&itemMarket(x)===m&&!x.hard_block);
 const buys=[],queues=[],watches=[];
 for(const x of valid){const tier=candidateTier(x);if(tier==='buy')buys.push(x);else if(tier==='queue')queues.push(x);else if(tier==='watch')watches.push(x)}
 const orderedBuy=sessionSorted(buys),orderedQueue=sessionSorted(queues),orderedWatch=sessionSorted(watches);
 const analyzedKeys=new Set([...orderedBuy,...orderedQueue,...orderedWatch].map(reportSourceKey));
 const surgeSeen=new Set(),surges=[];
 for(const x of [...surgeAutoRows,...surgeNearRows]){
  if(itemMarket(x)!==m)continue;const k=reportSourceKey(x);if(!k||surgeSeen.has(k)||analyzedKeys.has(k))continue;surgeSeen.add(k);surges.push(x)
 }
 surges.sort((a,b)=>Number(b.change_pct||0)-Number(a.change_pct||0)||Number(b.turnover_krw||b.turnover_native||0)-Number(a.turnover_krw||a.turnover_native||0));
 return{market:m,buys:orderedBuy,queues:orderedQueue,watches:orderedWatch,surges:surges.slice(0,3)};
}
function marketCandidateMini(x,index,tier){
 const d=document.createElement('div'),isBuy=tier==='buy',isQueue=tier==='queue',ss=sessionForItem(x),live=isBuy&&immediateAllowed(x),v=beginnerVerdict(x);
 d.className=`buy-market-item ${isBuy?'market-item-buy':isQueue?'market-item-queue':'market-item-watch'}`;
 const badge=live?'🔥':isBuy?'🟢':isQueue?'⏳':'🟡',status=live?'완전검증':isBuy?'매수검토':isQueue?'기준통과·배정대기':'관찰추천';
 d.innerHTML=`<div class="buy-market-item-head"><span>${badge} ${index+1}</span><b>${escapeText(x.name)}</b><em>${Number(x.opportunity_score||0).toFixed(0)}점</em></div><strong>${escapeText(status)} · ${escapeText(x.tech||'-')}</strong><div class="buy-market-item-kpi"><span>진입<b>${escapeText(reportNative(x,x.entry_krw))}</b></span><span>손익비<b>1:${Number(x.rrr||0).toFixed(2)}</b></span><span>${isBuy?'수량':'모멘텀'}<b>${isBuy?Number(x.qty||0)+'주':Number(x.momentum||0).toFixed(0)+'점'}</b></span></div><small>${escapeText(ss.label)} · ${escapeText(x.candidate_reason||v.text||x.buy_time||'-')}</small>`;
 return d;
}
function marketSurgeMini(x,index){
 const d=document.createElement('div'),m=itemMarket(x),ch=Number(x.change_pct||0),near=!!x.reference_only;
 d.className='buy-market-item market-item-surge';
 d.innerHTML=`<div class="buy-market-item-head"><span>🚀 ${index+1}</span><b>${escapeText(x.name||x.code)}</b><em>${pct(ch)}</em></div><strong>${near?'근접 급등 관찰':'급등 레이더 · 재분석 필요'}</strong><div class="buy-market-item-kpi"><span>현재가<b>${x.price?(m==='US'?'$'+Number(x.price).toLocaleString('en-US',{maximumFractionDigits:2}):fmt(x.price)+'원'):'-'}</b></span><span>거래량<b>${x.volume?compact(x.volume):'-'}</b></span><span>시장<b>${m==='US'?'US':'KR'}</b></span></div><small>급등 자체는 매수신호가 아닙니다. V78 전체 조건을 다시 확인하세요.</small><button type="button" class="ghost small market-surge-analyze">이 종목 분석</button>`;
 d.querySelector('.market-surge-analyze').onclick=()=>{$('liveSearchInput').value=x.code||x.name;$('liveSearchMarket').value=m;(window.StockScreens?.openSection('liveSearchSection')||$('liveSearchSection').scrollIntoView({behavior:'smooth'}));liveSearch()};
 return d;
}
function renderMarketFocusPanel(market){
 const m=normalizeMarket(market),data=marketFocusData(m),ss=marketSession(m),buyBox=$(`buyFocusCards${m}`),watchBox=$(`buyWatchCards${m}`),surgeBox=$(`buySurgeCards${m}`),summary=$(`buyFocusHeadline${m}`),session=$(`buyMarketSession${m}`),count=$(`buyMarketCount${m}`);
 if(!buyBox||!watchBox||!surgeBox)return data;
 buyBox.innerHTML='';watchBox.innerHTML='';surgeBox.innerHTML='';
 if(session)session.textContent=`${ss.label} · ${ss.local_time||''}`;
 const buyRows=[...data.buys,...data.queues].slice(0,3),watchRows=data.watches.slice(0,3),surgeRows=data.surges.slice(0,3),live=data.buys.filter(immediateAllowed).length;
 if(count)count.textContent=`매수 ${data.buys.length} · 관찰 ${data.watches.length} · 급등 ${data.surges.length}`;
 if(summary){summary.className=`buy-market-summary ${live?'market-summary-live':data.buys.length||data.queues.length?'market-summary-buy':watchRows.length?'market-summary-watch':''}`;summary.innerHTML=live?`🔥 <b>완전검증 즉시후보 ${live}개</b> · 모델 매수검토 ${data.buys.length}개`:data.buys.length?`🟢 <b>모델 매수검토 ${data.buys.length}개</b> · 완전검증/시세 상태를 추가 확인`:data.queues.length?`⏳ <b>종목 기준통과 ${data.queues.length}개</b> · 계좌 위험한도 배정 대기`:watchRows.length?`👀 <b>관찰추천 ${data.watches.length}개</b> · 추가 조건 충족 시 매수검토로 승격`:`현재 분석 결과에서 우선 매수·관찰 후보가 없습니다.`}
 if(buyRows.length)buyRows.forEach((x,i)=>buyBox.appendChild(marketCandidateMini(x,i,candidateTier(x))));else buyBox.innerHTML='<div class="buy-market-empty">현재 매수 검토 후보 없음</div>';
 if(watchRows.length)watchRows.forEach((x,i)=>watchBox.appendChild(marketCandidateMini(x,i,'watch')));else watchBox.innerHTML='<div class="buy-market-empty">현재 관찰추천 후보 없음</div>';
 if(surgeRows.length)surgeRows.forEach((x,i)=>surgeBox.appendChild(marketSurgeMini(x,i)));else surgeBox.innerHTML='<div class="buy-market-empty">급등 레이더 검색 후 표시</div>';
 return data;
}
function renderBuyFocus(){
 const headline=$('buyFocusHeadline'),kr=renderMarketFocusPanel('KR'),us=renderMarketFocusPanel('US');
 if(!headline)return;
 const live=kr.buys.filter(immediateAllowed).length+us.buys.filter(immediateAllowed).length,totalBuy=kr.buys.length+us.buys.length,totalWatch=kr.watches.length+us.watches.length,totalSurge=kr.surges.length+us.surges.length;
 headline.className=`buy-focus-headline ${live?'focus-buy':totalBuy?'focus-watch':totalWatch?'focus-watch':'focus-none'}`;
 headline.innerHTML=live?`🔥 <b>완전검증 즉시후보 ${live}개</b> · KR/US를 아래에서 따로 확인하세요.`:totalBuy?`🟢 <b>시장별 모델 매수검토 ${totalBuy}개</b> · 한국/미국을 분리해 검증 상태를 확인하세요.`:totalWatch?`👀 <b>관찰추천 ${totalWatch}개</b> · 급등 레이더 ${totalSurge}개와 함께 시장별로 재검증하세요.`:`현재 분석 결과에서 매수·관찰 후보가 없습니다.${totalSurge?` 급등 레이더 ${totalSurge}개는 별도 재분석할 수 있습니다.`:''}`;
}
function renderEtfFocus(){
 const box=$('etfFocusCards'),headline=$('etfFocusHeadline');box.innerHTML='';const buys=sessionSorted(allResults.filter(x=>x.category==='ETF'&&candidateTier(x)==='buy')),queues=sessionSorted(allResults.filter(x=>x.category==='ETF'&&candidateTier(x)==='queue')),watches=sessionSorted(allResults.filter(x=>x.category==='ETF'&&candidateTier(x)==='watch'));const items=[...buys,...queues,...watches].slice(0,3);
 if(!items.length){headline.className='etf-focus-headline';headline.textContent='현재 기준에서 우선 표시할 ETF 후보가 없습니다.';return}
 const openBuys=buys.filter(immediateAllowed);headline.innerHTML=openBuys.length?`🛡️ ETF 기준통과 ${buys.length+queues.length}개 · 정규장 배정 ${openBuys.length}개 · 1순위 <b>${escapeText(openBuys[0].name)}</b>`:buys.length?`🟢 ETF 모델 기준통과 ${buys.length+queues.length}개 · 완전검증 대기`:queues.length?`🟡 ETF 기준통과 ${queues.length}개 · 계좌 위험한도 배정 대기`:`🟡 ETF 즉시 매수 0개 · 조건에 가까운 ETF를 표시합니다.`;
 items.forEach((x,i)=>{const tier=candidateTier(x),isBuy=tier==='buy',d=document.createElement('div'),v=beginnerVerdict(x),ss=sessionForItem(x);d.className=`etf-focus-item ${isBuy?'etf-buy':'etf-watch'}`;d.innerHTML=`<div><b>${i+1}. ${escapeText(x.name)}</b><span>${Number(x.opportunity_score||0).toFixed(0)}점</span></div><strong>${escapeText(v.text)}</strong><small>${escapeText(ss.label)} · 진입 ${fmt(x.entry_krw)}원 · 손익비 1:${Number(x.rrr||0).toFixed(2)} · ${escapeText(x.candidate_reason||x.buy_time||'-')}</small>`;box.appendChild(d)})
}
function renderScalpFocus(data){
 const box=$('scalpCards'),items=data.scalp_candidates||[];box.innerHTML='';if(!items.length){box.innerHTML='<div class="quality-empty">현재는 단기 거래량·모멘텀 조건을 함께 통과한 자동선별 후보가 없습니다.</div>';return}
 items.forEach((x,i)=>{const d=document.createElement('div'),ss=marketSession(x.market||x.category||'KR'),cls=x.trade_class||'단기 모멘텀',action=ss.open?`⚡ ${cls} 자동선별`:`📅 다음 장 ${cls} 관찰`;d.className='scalp-item';d.innerHTML=`<div class="scalp-head"><span>${action} ${i+1}순위</span><b>${escapeText(x.name)}</b><em>${escapeText(x.risk_level)}</em></div><div class="scalp-score">${escapeText(ss.label)} · 단기 활력 ${Number(x.score||0).toFixed(0)}점 · ${escapeText(x.sector||'')}</div><div class="scalp-grid"><span>진입 참고<b>${fmt(x.entry_krw)}원</b></span><span>짧은 목표<b>${fmt(x.target_krw)}원 (+${Number(x.target_pct||0).toFixed(1)}%)</b></span><span>손절 기준<b>${fmt(x.stop_krw)}원 (-${Number(x.stop_pct||0).toFixed(1)}%)</b></span><span>최대 소액수량<b>${x.qty}주</b></span></div><div class="scalp-trigger">${ss.open?'🕒':'🚫'} ${ss.open?escapeText(x.buy_time||'-'):'현재 주문 신호 아님 · 다음 정규장 재확인'}<br>✅ ${escapeText(x.trigger||'')}</div><div class="scalp-risks">${(x.risk_reasons||[]).map(r=>`<span>• ${escapeText(r)}</span>`).join('')}</div><small>${escapeText(x.note||'')} · <b>직접 검색과 자동선별은 서로 독립입니다.</b></small>`;box.appendChild(d)})
}
function renderFinalAction(data){
 const grid=$('finalActionGrid'),risk=$('finalActionRisk');grid.innerHTML='';
 const valid=allResults.filter(x=>x.ok),st=marketCandidateStats(valid);
 const krStockBuy=sessionSorted(st.krStock),krStockWatch=sessionSorted(valid.filter(x=>itemMarket(x)==='KR'&&x.category!=='ETF'&&['queue','watch'].includes(candidateTier(x))));
 const krEtfBuy=sessionSorted(st.krEtf),krEtfWatch=sessionSorted(valid.filter(x=>x.category==='ETF'&&['queue','watch'].includes(candidateTier(x))));
 const usBuy=sessionSorted(st.usStock),usWatch=sessionSorted(valid.filter(x=>itemMarket(x)==='US'&&['queue','watch'].includes(candidateTier(x))));
 const near=sessionSorted(valid.filter(x=>['queue','watch'].includes(candidateTier(x))))[0];
 const lanes=[
  {title:'🇰🇷 한국 개별주',x:krStockBuy[0]||krStockWatch[0],isBuy:!!krStockBuy[0]},
  {title:'🇰🇷 한국 ETF',x:krEtfBuy[0]||krEtfWatch[0],isBuy:!!krEtfBuy[0]},
  {title:'🇺🇸 미국 종목',x:usBuy[0]||usWatch[0],isBuy:!!usBuy[0]},
  {title:'👀 진입 임박',x:near,isBuy:false}
 ];
 lanes.forEach((l,i)=>{const d=document.createElement('div');d.className=`final-action-item final-${i}`;if(!l.x){d.innerHTML=`<div class="final-action-title">${l.title}</div><b>현재 후보 없음</b><small>해당 시장·유형에서 조건을 충족하면 표시합니다.</small>`;grid.appendChild(d);return}
  const x=l.x,rb=rankBadge(x),sess=sessionForItem(x),live=l.isBuy&&immediateAllowed(x),status=live?'✅ 완전검증·정규장':l.isBuy?(sess.open?'⏳ 모델통과·완전검증 대기':`⏳ ${phaseActionLabel(sess)}`):'🟡 관찰';
  d.innerHTML=`<div class="final-action-title">${l.title}<span>${escapeText(status)}</span></div><b>${escapeText(x.name)}</b><strong>기회 ${Number(x.opportunity_score||0).toFixed(0)}점 · ${live&&x.qty>0?x.qty+'주':'대기'}</strong>${rb?`<div class="rank-move">${escapeText(rb)}</div>`:''}<div class="final-action-prices"><span>진입 ${fmt(x.entry_krw)}원</span><span>목표 ${fmt(x.target1_krw)}원</span><span>손절 ${fmt(x.stop1_krw)}원</span></div><small>${sess.open?'🕒 '+escapeText(x.buy_time||'-'):'🚫 현재 즉시주문 신호 아님 · '+escapeText(sess.label)} · ${escapeText(x.tech||'')}</small><div class="final-risk-mini">${sess.market==='US'?'🇺🇸 미국':'🇰🇷 한국'} ${escapeText(sess.label)} ${escapeText(sess.local_time||'')} · 예상손실 ${fmt(x.planned_risk_krw)}원 / 허용 ${fmt(x.max_loss_krw)}원</div>`;grid.appendChild(d)});
 const kc=data?.market_context?.KR||{},uc=data?.market_context?.US||{};risk.innerHTML=`🧮 <b>시장별 독립 판정:</b> ${escapeText(sessionSummary())}<br><b>시장 확산도:</b> 🇰🇷 ${escapeText(kc.label||'-')} ${kc.score??'-'}점 · 🇺🇸 ${escapeText(uc.label||'-')} ${uc.score??'-'}점<br><b>강세장 적응:</b> 지수만 오르면 완화하지 않고 20일선·5일 상승종목 비율이 함께 확인될 때만 소액 분할 후보를 추가합니다.<br><b>위험기반 수량:</b> 전체 투자금의 ${Number($('riskPct').value||0).toFixed(1)}% 허용손실과 종목당 ${fmt($('tradeBudget').value)}원 예산 중 더 작은 수량을 사용합니다.`
}

function overallDecision(data){
 const card=$('answerCard');card.className='answer-card card';const valid=allResults.filter(x=>x.ok),st=marketCandidateStats(valid),kr=marketSession('KR'),us=marketSession('US');
 const openKR=st.krAll.filter(immediateAllowed),openUS=st.usAll.filter(immediateAllowed),open=[...openKR,...openUS];
 const noRegular=!kr.open&&!us.open,pre=['pre_wait','preopen','premarket'].some(x=>kr.state===x||us.state===x),closeWait=kr.state==='post_wait'||us.state==='post_wait',bothClosed=kr.state==='closed'&&us.state==='closed',offHoursLabel=closeWait?'종가 확정 대기':pre?'개장 전·장 마감':bothClosed?'휴장':'장 마감';
 renderMarketDecisionGrid(valid,data);
 if(open.length){const best=sortedDefault(open)[0],m=itemMarket(best)==='US'?'미국':'한국';card.classList.add('answer-yes');$('answerWord').textContent='YES';$('answerTitle').textContent=`${m} 정규장에 배정 가능한 매수 후보가 있습니다`;$('answerText').textContent=`${best.name}이 현재 기준을 통과했습니다. ${best.adaptive_candidate?'강세장 확산도를 함께 반영한 소액 분할 후보입니다.':'기본 엄격 기준을 통과한 후보입니다.'} 진입가·손절·수량을 확인하세요.`;$('answerMini').textContent=`${sessionSummary()} · 기준통과 ${st.qualified.length}개 / 실제배정 ${st.buy.length}개`;return{state:'YES',best}}
 if(st.qualified.length){card.classList.add('answer-wait');$('answerWord').textContent='WAIT';$('answerTitle').textContent=noRegular?`${offHoursLabel} · 기준통과 ${st.qualified.length}개${closeWait?' · 종가 확정 후 관찰':' · 다음 거래일 관찰'}`:`종목 기준통과 ${st.qualified.length}개 · 즉시 배정은 대기`;$('answerText').textContent=noRegular?(closeWait?'정규장 종료 직후 공식 종가 확정 대기 구간입니다. 종가 자료가 확정된 뒤에만 다음 거래일 관찰목록을 편성합니다.':'현재는 정규장 외 시간입니다. 확정 종가와 추세를 다음 거래일 관찰목록으로 편성하고, 개장 후 시초가 갭·거래량·실시간 호가·위험검증을 다시 통과하기 전에는 매수하지 않습니다.'):st.queued.length?'종목 조건은 통과했지만 계좌 동시 위험한도로 일부가 순번 대기입니다. 후보가 없는 것이 아니라 자금·손실한도 때문에 신규 수량을 제한한 상태입니다.':'정규장 외 시장의 후보는 다음 거래일 관찰로 분리합니다. 열린 시장의 후보도 주도주·공식위험·실시간호가 검증이 끝나야 매수 검토합니다.';$('answerMini').textContent=`${sessionSummary()} · 실제배정 ${st.buy.length}개 · 위험한도 대기 ${st.queued.length}개`;return{state:'WAIT',best:null}}
 if(st.near.length){card.classList.add('answer-wait');$('answerWord').textContent='WAIT';const best=sortedDefault(st.near)[0];$('answerTitle').textContent=noRegular?`${offHoursLabel} · 추세 관찰 후보 ${st.near.length}개`:`강세장/추세 기준에 가까운 진입 후보 ${st.near.length}개`;$('answerText').textContent=noRegular?(closeWait?'종가 확정 전이므로 관찰목록 저장을 기다립니다. 공식 종가 확인 후 추세와 거래량을 다시 평가합니다.':`${best?.name||''} 등은 종가 기준 추세 관찰 대상입니다. 다음 거래일에 시초가·거래량·실시간 호가를 다시 확인합니다.`):`${best?.name||''} 등은 시장 확산과 추세는 확인됐지만 손익비·모멘텀 중 한 단계가 부족합니다. 강세장이라고 무조건 매수로 만들지 않고 ‘진입 근접’으로 분리했습니다.`;$('answerMini').textContent=`${sessionSummary()} · 진입근접 ${st.near.length}개`;return{state:'WAIT',best:null}}
 card.classList.add('answer-no');$('answerWord').textContent='NO';$('answerTitle').textContent=noRegular?(closeWait?'종가 확정 대기 · 관찰 후보 편성 전':`${offHoursLabel} · 종가 기준 신규 매수 후보 없음`):'현재 기준을 통과하거나 근접한 매수 후보가 없습니다';$('answerText').textContent=noRegular?(closeWait?'정규장 종료 직후 공식 종가 자료를 기다리고 있습니다. 종가가 확정되면 다음 거래일 관찰목록을 새로 평가합니다.':'현재 확정 종가 기준으로 관찰 조건을 통과한 종목이 없습니다. 다음 거래일 최신분석에서 다시 탐색합니다.'):`${kr.open?'한국 정규장은 열려 있으나':'한국 '+kr.label+' ·'} ${us.open?'미국 정규장은 열려 있으나':'미국 '+us.label+' ·'} 시장 강세만으로 억지 후보를 만들지 않습니다. 데이터 품질·과열·손익비 기준은 유지합니다.`;$('answerMini').textContent=`${sessionSummary()} · 분석 ${valid.length}개`;return{state:'NO',best:null}
}

function signalClass(el,state){el.classList.remove('good','warn','bad');el.classList.add(state)}
function renderJudgeSix(tpl,item){
 const budget=tpl.querySelector('.j-budget'),rr=tpl.querySelector('.j-rrr'),mo=tpl.querySelector('.j-mom'),vo=tpl.querySelector('.j-vol'),tr=tpl.querySelector('.j-trend'),cf=tpl.querySelector('.j-conf');
 budget.textContent=item.qty>0?`${item.qty}주 가능`:'진입 보류';signalClass(budget,item.qty>=4?'good':item.qty>0?'warn':'bad');
 rr.textContent=`1:${Number(item.rrr||0).toFixed(2)}`;signalClass(rr,item.rrr>=1.5?'good':item.rrr>=1?'warn':'bad');
 mo.textContent=`${Number(item.momentum||0).toFixed(0)}점`;signalClass(mo,item.momentum>=70?'good':item.momentum>=50?'warn':'bad');
 vo.textContent=`${Number(item.rvol||0).toFixed(2)}배`;signalClass(vo,item.rvol>=1.5?'good':item.rvol>=1?'warn':'bad');
 const trend=(item.price_krw>=item.ma20_krw&&item.macd_bull)?'상승 우위':(item.price_krw>=item.ma20_krw?'20일선 위':'추세 약화');tr.textContent=trend;signalClass(tr,trend==='상승 우위'?'good':trend==='20일선 위'?'warn':'bad');
 cf.textContent=`${Number(item.opportunity_score||0).toFixed(0)}점`;signalClass(cf,item.opportunity_score>=72?'good':item.opportunity_score>=52?'warn':'bad');
}
function priceRoleColor(role){return ({entry:'#67e8f9',target:'#fb7185',stop:'#93c5fd',neutral:'#a8bad0'})[role]||'#a8bad0'}
function priceRoleStyle(role){return 'color:'+priceRoleColor(role)+';background:#14243a;border-radius:4px;padding:2px 4px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere'}
function pnlColor(value){return value==null||value===''||!Number.isFinite(Number(value))||Number(value)===0?'#a8bad0':Number(value)>0?'#fb7185':'#93c5fd'}
function renderPriceMap(tpl,item){
 [['.pm-s1',item.pivot_s1_krw,'neutral'],['.pm-pp',item.pivot_pp_krw,'entry'],['.pm-r1',item.pivot_r1_krw,'neutral'],['.pm-t1',item.target1_krw,'target'],['.pm-t2',item.target2_krw,'target'],['.pm-t3',item.target3_krw,'target'],['.pm-x1',item.stop1_krw,'stop'],['.pm-x2',item.stop2_krw,'stop'],['.pm-x3',item.stop3_krw,'stop']].forEach(([sel,v,role])=>{const el=tpl.querySelector(sel);if(el){el.textContent=v!=null&&Number.isFinite(Number(v))&&Number(v)>0?reportNative(item,v):'미확인';el.style.cssText=priceRoleStyle(role)}});
}
function renderBudgetTop(){
 function renderMarket(market){
  const code=market==='KR'?'KR':'US',prefix='budgetTop'+code;
  const strict=sortedDefault(allResults.filter(x=>x.category!=='ETF'&&itemMarket(x)===market&&candidateTier(x)==='buy'));
  const queue=sortedDefault(allResults.filter(x=>x.category!=='ETF'&&itemMarket(x)===market&&candidateTier(x)==='queue'));
  const watch=sortedDefault(allResults.filter(x=>x.category!=='ETF'&&itemMarket(x)===market&&candidateTier(x)==='watch'&&!strict.includes(x)));
  const candidates=[...strict,...queue,...watch].slice(0,10),empty=$(prefix+'Empty'),table=$(prefix+'Table'),body=$(prefix+'Body'),mobile=$(prefix+'Mobile'),count=$(prefix+'Count');
  body.innerHTML='';mobile.innerHTML='';
  if(count)count.textContent=`총 ${candidates.length}개 · 매수검토 ${strict.length} · 대기 ${queue.length+watch.length}`;
  if(!candidates.length){empty.style.display='block';table.hidden=true;empty.textContent=market==='KR'?'국내 기준을 통과한 추천 후보가 없습니다.':'해외 기준을 통과한 추천 후보가 없습니다.';return}
  empty.style.display='none';table.hidden=false;
  candidates.forEach((x,i)=>{const v=beginnerVerdict(x),tier=candidateTier(x),isBuy=tier==='buy',tr=document.createElement('tr'),status=isBuy?(immediateAllowed(x)?'🔥 완전검증 매수 후보':(sessionForItem(x).open?'🟢 매수검토·검증대기':'📅 다음 장 재검증')):(tier==='queue'?'⏳ 기준통과·위험한도 대기':'🟡 진입대기');
   tr.className=isBuy?'budget-row-buy':'budget-row-watch';
   tr.innerHTML=`<td><b>${i+1}위</b><small class="rank-status ${isBuy?'rank-buy':'rank-watch'}">${status}</small>${rankBadge(x)?`<small class="rank-move">${escapeText(rankBadge(x))}</small>`:''}</td><td><b>${escapeText(x.name)}</b><small>${escapeText(x.code)} · ${escapeText(x.sector||'')}</small></td><td><b>${Number(x.opportunity_score||0).toFixed(0)}점</b><small>${escapeText(x.opportunity_label||'')}</small></td><td>${escapeText(isBuy?v.text.replace(/^[^ ]+ /,''):(tier==='queue'?'종목 기준 통과 · 계좌 배정 대기':'조건 근접 · 대기'))}</td><td>${escapeText(x.tech||'')}</td><td>${reportNative(x,x.entry_krw)}</td><td><b>${isBuy?x.qty:'-' }${isBuy?'주':''}</b><small>${isBuy?fmt(x.invested_krw)+'원':'매수 전'}</small></td><td class="plus">${isBuy?'+'+fmt(x.expected_profit_krw)+'원':'-'}</td><td class="minus">${isBuy?fmt(x.expected_loss_krw)+'원':'-'}</td><td>${escapeText(x.buy_time||'-')}</td>`;
   body.appendChild(tr);
   const d=document.createElement('div');d.className=`budget-mini ${isBuy?'budget-mini-buy':'budget-mini-watch'}`;
   d.innerHTML=`<div><b>${isBuy?'🔥':'🟡'} ${i+1}. ${escapeText(x.name)}</b><span>${status} · 기회 ${Number(x.opportunity_score||0).toFixed(0)}점</span></div><div class="budget-mini-grid"><span>진입 <b>${reportNative(x,x.entry_krw)}</b></span><span>${isBuy?'수량':'손익비'} <b>${isBuy?x.qty+'주':'1:'+Number(x.rrr||0).toFixed(2)}</b></span><span>모멘텀 <b>${Number(x.momentum||0).toFixed(0)}점</b></span><span>전략 <b>${escapeText(x.tech||'-')}</b></span></div>${rankBadge(x)?`<div class="rank-move">${escapeText(rankBadge(x))}</div>`:''}<small>🕒 ${escapeText(x.buy_time||'-')} · ${escapeText(x.sector||'')}</small>`;
   mobile.appendChild(d);
  });
 }
 renderMarket('KR');renderMarket('US');
}
function chartLink(i){return i.market==='US'?`https://finance.yahoo.com/quote/${encodeURIComponent(i.code)}`:`https://finance.naver.com/item/main.naver?code=${encodeURIComponent(i.code)}`}
// Shared execution status; discovery and holding signals remain separate.
function unifiedDecision(item){
 if(!item?.ok||item.hard_block||!item.leader||typeof leaderDecision!=='function')return {rank:7,label:'분석 보류 · 검증 필요',color:'#64748b'};
 return leaderDecision(item.leader);
}
function applyDecisionDesign(card,item){
 const d=unifiedDecision(item);
 card.style.borderLeft='5px solid '+d.color;
 const badge=document.createElement('div');
 badge.textContent=d.label;
 badge.style.cssText='color:'+d.color+';background:#14243a;border-radius:6px;padding:6px 10px;font-weight:700;margin:6px 0;overflow-wrap:anywhere;'+(d.rank<=2?'box-shadow:0 0 8px '+d.color+'33;':'');
 card.prepend(badge);
}
function priceChartMarkup(data,item){
 const rows=(data.rows||[]).slice(-60);if(!rows.length)return '가격 자료 없음';
 const last=rows[rows.length-1],fx= item?.market==='US'&&Number(item.price_krw)>0&&Number(item.price_native)>0?Number(item.price_krw)/Number(item.price_native):(item?.market==='US'?null:1);
 const native=(v)=>{const n=Number(v);return Number.isFinite(n)&&n>0&&fx>0?n/fx:null};
 const refs=[['진입 참고',native(item?.entry_krw??item?.pivot_pp_krw),'#67e8f9'],['목표 참고',native(item?.target1_krw),'#fb7185'],['손절 참고',native(item?.stop1_krw),'#93c5fd']];
 const tech=[['지지 후보',data.levels?.support?.price,'#67e8f9'],['저항 후보',data.levels?.resistance?.price,'#fbbf24']];
 const candidates=[...tech,...refs].filter(z=>z[1]&&Math.abs(z[1]/last.close-1)<=.15);
 const lo=Math.min(...rows.map(r=>r.low),...candidates.map(z=>z[1])),hi=Math.max(...rows.map(r=>r.high),...candidates.map(z=>z[1])),maxVol=Math.max(1,...rows.map(r=>r.volume)),span=hi-lo||hi*.01||1;
 const x=i=>32+i*284/Math.max(1,rows.length-1),y=v=>12+130*(hi-v)/span;
 const candles=rows.map((r,i)=>{const c=r.close>=r.open?'#b91c1c':'#2563eb',p=x(i);return '<line x1="'+p+'" x2="'+p+'" y1="'+y(r.high)+'" y2="'+y(r.low)+'" stroke="'+c+'"/><rect x="'+(p-1.7)+'" y="'+Math.min(y(r.open),y(r.close))+'" width="3.4" height="'+Math.max(1,Math.abs(y(r.open)-y(r.close)))+'" fill="'+c+'"/><rect x="'+(p-1.7)+'" y="'+(190-35*r.volume/maxVol)+'" width="3.4" height="'+35*r.volume/maxVol+'" fill="'+c+'" opacity=".6"/>'}).join('');
 const mas=[['ma5','#0e7490'],['ma20','#a16207'],['ma60','#7c3aed']].map(([k,c])=>'<polyline fill="none" stroke="'+c+'" stroke-width="1.2" points="'+rows.map((r,i)=>r[k]==null?'':x(i)+','+y(r[k])).filter(Boolean).join(' ')+'"/>').join('');
 const lines=candidates.map(([label,v,c])=>'<line x1="32" x2="316" y1="'+y(v)+'" y2="'+y(v)+'" stroke="'+c+'" stroke-width="1.3" stroke-dasharray="5 3"/><text x="316" y="'+Math.max(10,y(v)-3)+'" text-anchor="end" font-size="9" fill="'+c+'">'+label+' '+escapeText(fmt(v))+'</text>').join('');
 const legends=[...tech,...refs].map(([label,v,c])=>'<span style="color:'+c+';font-weight:700">'+label+': '+(v?escapeText(fmt(v)):'미확인')+'</span>').join(' · ');
 return '<div class="price-chart-panel"><b>일봉 · '+escapeText(data.currency)+' · '+(data.adjusted?'수정주가':'수정주가 미확인')+'</b><div>최근 봉 '+escapeText(last.date)+' / 기대 거래일 '+escapeText(data.expected_session||'미확인')+' · 실시간 체결 미검증</div><svg class="price-chart-svg" viewBox="0 0 330 210" width="100%" role="img" aria-label="일봉 캔들 이동평균 거래량 및 기술적 가격 기준">'+candles+mas+lines+'<text x="32" y="205" font-size="9">'+escapeText(rows[0].date)+'</text><text x="316" y="205" text-anchor="end" font-size="9">'+escapeText(last.date)+'</text></svg><small>청록 MA5 · 황색 MA20 · 보라 MA60 · 하단 거래량</small><div>'+legends+'</div><small>지지·저항은 최근 60봉의 5봉 스윙 후보. 진입·목표·손절은 기존 분석 결과 참고값이며 매매 신호가 아님.</small><div>종가 '+fmt(last.close)+' / ATR14 '+(last.atr14==null?'미확인':fmt(last.atr14))+'</div><small>기존 가격 공급자·캐시 자료 · 당일 봉 미완성 가능 · 조회 '+escapeText(dateLabel(data.generated_at))+'</small></div>';
}
function attachPriceChart(card,item){
 const market=item.market==='ETF'?'KR':item.market;if(!['KR','US'].includes(market)||!item.code)return;
 const panel=document.createElement('details'),summary=document.createElement('summary'),body=document.createElement('div'),button=document.createElement('button');
 summary.textContent='주가 차트 · 지지/저항 · 매매 기준선';button.type='button';button.textContent='차트 조회 / 갱신';panel.append(summary,button,body);card.append(panel);
 let busy=false;async function load(){if(busy)return;busy=true;button.disabled=true;body.textContent='가격 자료 조회 중';try{const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();if(pin)headers['X-App-Pin']=pin;const r=await fetch('/api/price-chart',{method:'POST',headers,body:JSON.stringify({code:item.code,market})}),d=await r.json();if(!r.ok||!d.ok)throw Error('가격 자료 수신 실패');body.innerHTML=priceChartMarkup(d,item)}catch(e){body.textContent='차트 자료 확인 실패 · 다시 조회하세요'}finally{busy=false;button.disabled=false}}
 button.addEventListener('click',load);panel.addEventListener('toggle',()=>{if(panel.open&&!body.textContent)load()});
}
function renderCard(item){const tpl=$('stockTemplate').content.cloneNode(true),card=tpl.querySelector('.stock-card');applyDecisionDesign(card,item);attachPriceChart(card,item);const tier=candidateTier(item);if(tier==='buy'){card.classList.add('buy-candidate-card');if(Number(item.buyable_rank||0)===1)card.classList.add('buy-candidate-top')}else if(tier==='watch'){card.classList.add('watch-candidate-card')}card.dataset.category=item.category||'';card.dataset.grade=item.grade||'C';card.dataset.held=item.held_price_krw?'1':'0';card.dataset.buy=beginnerVerdict(item).level==='green'?'1':'0';card.dataset.long=item.long_quality_candidate?'1':'0';card.dataset.search=`${item.name||''} ${item.code||''} ${item.sector||''} ${(item.theme_tags||[]).join(' ')}`.toLowerCase();card.dataset.sector=item.sector||'기타';tpl.querySelector('.name').textContent=item.name||item.code;const gr=tpl.querySelector('.grade');gr.textContent=`${item.grade||'C'}급`;gr.classList.add(`grade-${item.grade||'C'}`);tpl.querySelector('.meta').textContent=`${item.analysis_origin==='user_search'?'🔎 직접검색 · ':''}${item.code} · ${item.category||item.market} · ${item.sector_major||''} > ${item.sector||''}`;tpl.querySelector('.sector-role').textContent=item.sector_role||'';tpl.querySelector('.theme-tags').textContent=(item.theme_tags||[]).map(x=>`#${x}`).join(' ');const ob=tpl.querySelector('.opportunity-badge');if(ob){const rank=item.buyable_rank?` · 매수 ${item.buyable_rank}위`:'';ob.textContent=`🏆 ${Number(item.opportunity_score||0).toFixed(0)}점${rank}`;ob.classList.add(item.opportunity_eligible?'opp-hot':(Number(item.opportunity_score||0)>=62?'opp-warm':'opp-cool'));}tpl.querySelector('.decision').textContent=(item.buyable_rank?`🏆 매수 가능 ${item.buyable_rank}위 · ${item.decision||''}`:(item.decision||''))+(rankBadge(item)?` · ${rankBadge(item)}`:'');const qb=tpl.querySelector('.quality-badge');if(item.long_quality_candidate){qb.hidden=false;qb.textContent=item.long_quality_label||'💎 장기 우량 후보'}const rf=tpl.querySelector('.risk-flags');if(item.risk_flags&&item.risk_flags.length){rf.hidden=false;rf.innerHTML='<b>⚠️ 체크할 위험</b>'+item.risk_flags.map(x=>`<span>${escapeText(x)}</span>`).join('')}const bv=beginnerVerdict(item);const ba=tpl.querySelector('.beginner-action');ba.textContent=bv.text;ba.classList.add(`verdict-${bv.level}`);tpl.querySelector('.beginner-why').innerHTML=bv.why.slice(0,3).map(x=>`<div>• ${escapeText(x)}</div>`).join('');if(!item.ok){card.classList.add('error-card');tpl.querySelector('.price-row').innerHTML='';tpl.querySelector('.signal-row').innerHTML='';tpl.querySelector('.pnl-row').innerHTML='';tpl.querySelector('.reason').textContent=item.error||'데이터 수신 실패';return tpl}renderJudgeSix(tpl,item);renderPriceMap(tpl,item);tpl.querySelector('.price').textContent=`${reportNative(item,item.price_krw)}`;tpl.querySelector('.entry').textContent=`${reportNative(item,item.entry_krw)}`;tpl.querySelector('.target').textContent=`${reportNative(item,item.target1_krw)}`;tpl.querySelector('.stop').textContent=`${reportNative(item,item.stop1_krw)}`;for(const [sel,color] of [['.entry','#67e8f9'],['.target','#fb7185'],['.stop','#93c5fd']]){const el=tpl.querySelector(sel);el.style.color=color;el.style.background='#f1f5f9';el.style.borderRadius='4px';}tpl.querySelector('.momentum').textContent=`모멘텀 ${item.momentum}점`;tpl.querySelector('.rrr').textContent=`손익비 1:${item.rrr}`;tpl.querySelector('.tech').textContent=item.tech;tpl.querySelector('.qty').textContent=item.qty>0?`${item.qty}주 · ${fmt(item.invested_krw)}원`:'진입 보류';tpl.querySelector('.profit').textContent=item.qty>0?`1차 기대손익 +${fmt(item.expected_profit_krw)}원`:'';tpl.querySelector('.loss').textContent=item.qty>0?`1차 제한손실 ${fmt(item.expected_loss_krw)}원`:'';const rsm=tpl.querySelector('.risk-size-main'),rsd=tpl.querySelector('.risk-size-detail');if(rsm){rsm.textContent=item.qty>0?`${item.qty}주 · 예상손실 ${fmt(item.planned_risk_krw)}원`:`최대 가능 ${item.qty_capacity||0}주`;rsd.textContent=`${item.sizing_limiter||'위험기반'} · 예산한도 ${item.qty_budget_limit??'-'}주 / 손실한도 ${item.qty_risk_limit??'-'}주 · 허용손실 ${fmt(item.max_loss_krw)}원`;}tpl.querySelector('.buy-time').textContent=`${item.buy_time||'-'} · ${item.time_zone_note||''}`;tpl.querySelector('.buy-rule').textContent=item.buy_rule||'';tpl.querySelector('.sell-plan').textContent=item.sell_plan||'';tpl.querySelector('.time-stop').textContent=item.time_stop||'';const sp=item.split_plan||{};tpl.querySelector('.split-buy').textContent=(sp.buy_tranches||[]).length?(sp.buy_tranches||[]).map(x=>`${x.label} ${x.qty}주@${fmt(x.price_krw)}원`).join(' / '):(sp.summary||'현재 분할매수 없음');tpl.querySelector('.split-sell').textContent=(sp.sell_tranches||[]).length?(sp.sell_tranches||[]).map(x=>`${x.label} ${x.qty}주${x.price_krw?`@${fmt(x.price_krw)}원`:''}`).join(' / '):'현재 분할매도 없음';const fp=item.flow_proxy||{};tpl.querySelector('.flow-label').textContent=fp.label||'수급 프록시 없음';tpl.querySelector('.flow-reason').textContent=(fp.reason||'')+(fp.note?` · ${fp.note}`:'');const bt=item.backtest||{};tpl.querySelector('.backtest-label').textContent=bt.label||'백테스트 없음';tpl.querySelector('.backtest-detail').textContent=bt.trades?`유사신호 ${bt.trades}회 · 비용후 승률 ${bt.net_success_rate??bt.success_rate}% · 비용후 평균 ${pct(bt.net_avg_return_5d??bt.avg_return_5d)} · PF ${bt.net_profit_factor??bt.profit_factor??'-'} · WF ${bt.walk_forward_folds??0}폴드/${bt.oos_trades??0}건/${bt.oos_net_success_rate??'-'}% · Brier ${bt.wf_brier??'-'} · 보정오차 ${bt.wf_calibration_gap_pct??'-'}% · MC강건성 ${bt.robustness_score??'-'}점 · ${bt.walk_forward_label||''} · 신뢰계수 ${bt.reliability_factor??'-'} · 검증 ${bt.validation_score??0}점`:(bt.note||'과거 유사신호 없음');tpl.querySelector('.volume').textContent=compact(item.volume);tpl.querySelector('.avg-volume').textContent=compact(item.avg_volume20);tpl.querySelector('.rvol-quick').textContent=`${item.rvol||0}배`;tpl.querySelector('.trading-value').textContent=`${compact(item.trading_value_krw)}원`;
const al=tpl.querySelector('.attention-label'),as=tpl.querySelector('.attention-score'),ar=tpl.querySelector('.attention-reasons');al.textContent=item.attention_label||'⚪ 관심 보통';as.textContent=`관심점수 ${item.attention_score??0}점`;ar.textContent=(item.attention_reasons||[]).join(' · ')||'거래량·거래대금 특이 신호 없음';
tpl.querySelector('.outlook-label').textContent=`${item.outlook_label||'-'} (${item.outlook_score??'-'}점)`;tpl.querySelector('.outlook-summary').textContent=item.outlook_summary||'';const lp=item.long_term||{};tpl.querySelector('.long-action').textContent=`${lp.action||'-'} (${lp.score??'-'}점)`;tpl.querySelector('.long-plan').textContent=lp.qty>0?`장기예산 ${fmt(lp.budget_krw)}원 · 총 ${lp.qty}주 · `+(lp.tranches||[]).map(x=>`${x.label} ${x.qty}주@${fmt(x.price_krw)}원`).join(' / '):'현재 기준 장기 신규매수 수량 0주';
const hb=tpl.querySelector('.held-box');if(item.held_action){hb.hidden=false;tpl.querySelector('.held-action').textContent=item.held_action.action;tpl.querySelector('.held-pnl').textContent=`평단 ${fmt(item.held_price_krw)}원 · ${item.held_qty||0}주 · 손익 ${pct(item.held_action.pnl_pct)} (${fmt(item.held_action.pnl_krw)}원)`;tpl.querySelector('.held-reason').textContent=item.held_action.reason+(item.held_action.add_qty?` · 추가매수 최대 ${item.held_action.add_qty}주 검토`:'');tpl.querySelector('.loss-stage').textContent=`현재 단계: ${item.held_action.loss_stage||'-'}${item.held_action.trend_broken?' · 추세 약화/이탈':''}`;tpl.querySelector('.recovery-steps').innerHTML=(item.held_action.recovery_steps||[]).map((x,i)=>`<div>${i+1}. ${escapeText(x)}</div>`).join('');tpl.querySelector('.avg-recovery').textContent=item.held_action.pnl_pct<0?`현재가에서 평단 회복까지 약 +${Number(item.held_action.avg_recovery_pct||0).toFixed(1)}% 필요 · 본전 집착보다 손실 한도와 추세를 우선하세요.`:''}
const ibtn=tpl.querySelector('.issue-btn'),ibody=tpl.querySelector('.issue-body');ibtn.dataset.code=item.code;ibtn.dataset.market=item.market;ibtn.addEventListener('click',()=>loadIssues(ibtn,ibody));
const fbtn=tpl.querySelector('.fund-btn'),fbody=tpl.querySelector('.fund-body');fbtn.dataset.code=item.code;fbtn.dataset.market=item.market;fbtn.addEventListener('click',()=>loadFundamentals(fbtn,fbody));const rows=[['분석 구분',item.analysis_origin_label||'자동 스캐너'],['기준가격 출처',item.price_source||'일봉 수집경로 미확인'],['가격 기준일',item.price_as_of||'미확인'],['가격 유형',item.quote_timestamp_verified?'실시간 시각 검증':'일봉 참고가격 · 실시간 검증 아님'],['최근 20일',pct(item.recent20_pct)],['시장 국면',item.market_regime||'-'],['시장 확산도',`${item.market_breadth_label||'-'} ${item.market_breadth_score??'-'}점`],['전일 종가',`${fmt(item.prev_close_krw)}원`],['오늘 등락',pct(item.current_day_pct)],['전일 등락',pct(item.prev_day_pct)],['보정 추정승률',`${item.estimated_win_rate}% (90% ${item.estimated_win_rate_90pct_range?.[0]??'-'}~${item.estimated_win_rate_90pct_range?.[1]??'-'}%)`],['Kelly 상한',`${item.kelly_pct}%`],['ATR',`${item.atr_pct}%`],['오늘 거래량',compact(item.volume)],['20일 평균 거래량',compact(item.avg_volume20)],['거래대금',`${compact(item.trading_value_krw)}원`],['RVOL',`${item.rvol}배`],['RSI',item.rsi??'-'],['시초 갭',pct(item.gap_pct)],['최근 5일',pct(item.recent5_pct)],['5일선',`${fmt(item.ma5_krw)}원`],['20일선',`${reportNative(item,item.ma20_krw)}`],['5일 거래량가중 기준가(근사)',`${fmt(item.vwap_proxy_krw)}원`],['MACD / 볼린저',`${item.macd_bull?'상승':'약세'} / ${item.bb_break?'상단돌파':'일반'}`],['수급 프록시',`${item.flow_proxy?.label||'-'} (${item.flow_proxy?.score??'-'}점)`],['피봇 S1 / PP / R1',`${fmt(item.pivot_s1_krw)} / ${fmt(item.pivot_pp_krw)} / ${fmt(item.pivot_r1_krw)}원`],['3단계 목표',`${fmt(item.target1_krw)} / ${fmt(item.target2_krw)} / ${fmt(item.target3_krw)}원`],['3단계 손절',`${fmt(item.stop1_krw)} / ${fmt(item.stop2_krw)} / ${fmt(item.stop3_krw)}원`],['유사신호 백테스트',item.backtest?.trades?`${item.backtest.trades}회 / 비용후 승률 ${item.backtest.net_success_rate??item.backtest.success_rate}% / 비용후 평균 ${pct(item.backtest.net_avg_return_5d??item.backtest.avg_return_5d)} / PF ${item.backtest.net_profit_factor??'-'} / MDD ${pct(item.backtest.max_drawdown_pct)} / 비용가정 ${item.backtest.cost_assumption_pct??'-'}% / WF ${item.backtest.walk_forward_folds??0}폴드·${item.backtest.oos_trades??0}건·${item.backtest.oos_net_success_rate??'-'}%·${item.backtest.walk_forward_label||''} / Brier ${item.backtest.wf_brier??'-'} / 보정오차 ${item.backtest.wf_calibration_gap_pct??'-'}% / MC95%DD ${item.backtest.monte_carlo_p95_drawdown_pct??'-'}% / 강건성 ${item.backtest.robustness_score??'-'} / 신뢰 ${item.backtest.reliability_factor??'-'} / 검증 ${item.backtest.validation_score??0}점`:'데이터 부족'],['시간외','미지원 — 임의값 생성 안 함']];if(item.held_price_krw)rows.unshift(['보유 평단 / 손익',`${fmt(item.held_price_krw)}원 / ${pct(item.held_pnl_pct)}`]);tpl.querySelector('.detail-grid').innerHTML=rows.map(([a,b])=>`<div>${escapeText(a)}<b>${escapeText(b)}</b></div>`).join('');tpl.querySelector('.reason').innerHTML=`<b>전략 판단:</b> ${escapeText(item.strategy_reason)} · 패턴점수 ${escapeText(item.strategy_confidence)}%<br><span class="reason-note">${escapeText(item.data_note)}</span>`;tpl.querySelector('.links').innerHTML=`<a target="_blank" rel="noopener" href="${chartLink(item)}">외부 차트 열기 ↗</a>`;return tpl}
function sortResults(items){const m=$('sortBy').value,copy=[...items];if(m==='momentum')copy.sort((a,b)=>Number(b.momentum||0)-Number(a.momentum||0));else if(m==='rrr')copy.sort((a,b)=>Number(b.rrr||0)-Number(a.rrr||0));else if(m==='name')copy.sort((a,b)=>String(a.name||'').localeCompare(String(b.name||''),'ko'));else return sortedDefault(copy);return copy}
function renderCards(){
 const root=$('cards');root.innerHTML='';const items=sortResults(allResults);
 const groups=[{key:'KR',label:'🇰🇷 국내 주식 추천',rows:items.filter(x=>x.category!=='ETF'&&itemMarket(x)==='KR')},{key:'US',label:'🇺🇸 해외 주식 추천',rows:items.filter(x=>x.category!=='ETF'&&itemMarket(x)==='US')},{key:'ETF',label:'🧺 ETF 참고 후보',rows:items.filter(x=>x.category==='ETF')}];
 groups.forEach(group=>{if(!group.rows.length)return;const section=document.createElement('section');section.className='market-result-group';section.dataset.marketGroup=group.key;const heading=document.createElement('h3');heading.className='market-heading';heading.textContent=group.label;const grid=document.createElement('div');grid.className='cards market-result-cards';group.rows.forEach((x,i)=>{const node=renderCard(x),card=node.querySelector('.stock-card');card.dataset.rank=String(i+1);grid.appendChild(node)});section.append(heading,grid);root.appendChild(section)});
 applyFilter();
}
function applyFilter(){
 const q=$('search').value.trim().toLowerCase(),shownByMarket=new Map();
 document.querySelectorAll('#cards .stock-card').forEach(card=>{const qok=!q||card.dataset.search.includes(q);let fok=true;if(activeFilter==='KR')fok=card.dataset.category==='KR';else if(activeFilter==='US')fok=card.dataset.category==='US';else if(activeFilter==='ETF')fok=card.dataset.category==='ETF';else if(activeFilter==='HELD')fok=card.dataset.held==='1';else if(activeFilter==='BUY')fok=card.dataset.buy==='1';else if(activeFilter==='LONG')fok=card.dataset.long==='1';const sok=currentSector==='ALL'||card.dataset.sector===currentSector,base=qok&&fok&&sok,group=card.closest('.market-result-group')?.dataset.marketGroup||'ALL',rank=shownByMarket.get(group)||0,limitOk=showAll||q||activeFilter!=='ALL'||rank<3;card.style.display=base&&limitOk?'block':'none';if(base)shownByMarket.set(group,rank+1)});
 document.querySelectorAll('#cards .market-result-group').forEach(group=>{group.hidden=!Array.from(group.querySelectorAll('.stock-card')).some(card=>card.style.display!=='none')});
 $('toggleAllBtn').textContent=showAll?'TOP 3만 보기':'전체 보기';
}
$('search').addEventListener('input',applyFilter);$('sectorFilter').addEventListener('change',()=>{currentSector=$('sectorFilter').value;showAll=true;applyFilter()});
$('sortBy').addEventListener('change',renderCards);$('toggleAllBtn').addEventListener('click',()=>{showAll=!showAll;applyFilter()});document.querySelectorAll('.chip').forEach(btn=>btn.addEventListener('click',()=>{document.querySelectorAll('.chip').forEach(x=>x.classList.remove('active'));btn.classList.add('active');activeFilter=btn.dataset.filter;applyFilter()}));
function renderTopPick(){const qualified=sortedDefault(allResults.filter(x=>x.ok&&x.category!=='ETF'&&candidateTier(x)==='buy')),immediate=qualified.filter(immediateAllowed),best=immediate[0]||qualified[0];if(!best){$('topPick').hidden=true;$('noBuyCard').hidden=false;const yellow=allResults.filter(x=>x.ok&&beginnerVerdict(x).level==='yellow').length;$('noBuyReason').textContent=yellow?`기본 매수검토 후보는 0개입니다. 조건에 가까운 대기 후보 ${yellow}개를 아래에서 비교하세요.`:'현재 기준을 통과한 매수검토 후보가 없습니다. 아래 실전 우선순위에서 관심후보를 확인하세요.';return}$('noBuyCard').hidden=true;$('topPick').hidden=false;const v=beginnerVerdict(best);$('topPick').className='verdict-card card verdict-card-green';$('topPickAction').textContent=immediateAllowed(best)?v.text:`${v.text} · 즉시주문 아님`;$('topPickName').textContent=`${best.name} (${best.code})`;$('topPickReason').textContent=`${best.tech} · ${best.grade}급 · 모멘텀 ${best.momentum}점 · 손익비 1:${best.rrr}`;$('topPickReasons').innerHTML=v.why.map(x=>`<div>✓ ${escapeText(x)}</div>`).join('');$('topPickEntry').textContent=`${fmt(best.entry_krw)}원`;$('topPickTarget').textContent=`${fmt(best.target1_krw)}원`;$('topPickStop').textContent=`${fmt(best.stop1_krw)}원`;$('topPickQty').textContent=best.qty>0?`${best.qty}주`:'0주';$('topPickBuyTime').textContent=`${best.buy_time||'-'} · ${best.time_zone_note||''}`;$('topPickSellPlan').textContent=best.sell_plan||'-';$('topPickRiskNote').textContent=`🧮 ${best.sizing_limiter||'위험기반 수량'} · 예상 제한손실 ${fmt(best.planned_risk_krw)}원 / 1회 허용 ${fmt(best.max_loss_krw)}원`}
function renderQuality(){const items=[...allResults.filter(x=>x.ok&&x.long_quality_candidate)].sort((a,b)=>Number(b.long_term?.score||0)-Number(a.long_term?.score||0)||Number(b.opportunity_score||0)-Number(a.opportunity_score||0)).slice(0,6),box=$('qualityCards'),empty=$('qualityEmpty');box.innerHTML='';if(!items.length){empty.style.display='block';empty.textContent='현재 기준을 통과한 장기 우량 후보가 없습니다.';return}empty.style.display='none';items.forEach((x,i)=>{const d=document.createElement('div');d.className='quality-mini';const lp=x.long_term||{};d.innerHTML=`<div><b>${i+1}. ${escapeText(x.name)}</b><span>${escapeText(x.long_quality_label||'💎 장기 우량 후보')}</span></div><strong>${lp.score||'-'}점 · ${lp.qty||0}주</strong><small>${escapeText(x.long_quality_reason||'')} · 장기예산 ${fmt(lp.budget_krw||0)}원</small>`;box.appendChild(d)})}
function renderAccumulation(data){const box=$('accumulationCards');if(!box)return;const items=data.accumulation_candidates||[];if(!items.length){box.innerHTML='<div class="quality-empty">현재 장기 적립 기준을 통과한 후보가 없습니다. 현금 적립을 유지하고 다음 분석에서 다시 확인하세요.</div>';return}const first=items[0],sc=(first.scenarios||[]).map(z=>`${z.annual_pct}% 가정 ${z.months}개월`).join(' · ');let head=`<div class="performance-summary"><b>포트폴리오 목표 ${fmt(first.goal_krw)}원</b> · 현재 원금 ${fmt(first.current_principal_krw)}원 · 남은 목표 ${fmt(first.remaining_goal_krw)}원 · 월 총 적립 ${fmt(items.reduce((a,x)=>a+Number(x.monthly_krw||0),0))}원 · 0% 가정 ${first.base_months}개월<br><small>${sc} · 수익률 가정은 예측이 아닌 민감도 비교입니다.</small></div>`;box.innerHTML=head+items.map((x,i)=>{const cs=x.candidate_scenarios||[],base=cs.find(z=>z.annual_pct===0),mid=cs.find(z=>z.annual_pct===8),bad=cs.find(z=>z.annual_pct===-10);return `<div class="quality-mini"><div><b>${i+1}. ${escapeText(x.name)} · ${escapeText(x.accumulation_grade||'')}</b><span>${escapeText(x.accumulation_grade_label||'')} · 포트폴리오 ${Number(x.portfolio_weight_pct||0).toFixed(1)}% · ${escapeText(x.sector||'')}</span></div><strong>${escapeText(x.start_label||'')} · 권장 재평가 ${escapeText(x.recommended_horizon||'-')}</strong><small>적립 적합도 ${Number(x.score||0).toFixed(0)}점 · 시작 적합도 ${Number(x.start_score||0).toFixed(0)}점 · 월 배정 ${fmt(x.monthly_krw)}원<br>${escapeText(x.cadence)} · 현재가 ${fmt(x.price_krw)}원 · 월 정수주 ${x.whole_qty_per_month}주${x.whole_qty_per_month===0?` (약 ${x.carry_months_for_one_share}개월 배정액을 모아 1주 가능)`:''}<br><b>왜 모으기?</b> ${escapeText(x.reason)}<br><button type="button" class="secondary" data-add-accum="${escapeText(x.code)}" data-add-name="${escapeText(x.name)}" data-add-cat="${escapeText(x.category||'AUTO')}" data-add-h="${x.review_months||24}">🌱 내 모으기에 담기</button><br><b>선택해서 적립할 경우 시나리오(${x.review_months||'-'}개월):</b> 원금 ${fmt(base?.principal_krw||0)}원 · 연 -10% 가정 ${bad?`${bad.profit_krw>=0?'+':''}${fmt(bad.profit_krw)}원`:'-'} · 연 +8% 가정 ${mid?`${mid.profit_krw>=0?'+':''}${fmt(mid.profit_krw)}원`:'-'}<br>${escapeText(x.note)}</small></div>`}).join('');box.querySelectorAll('[data-add-accum]').forEach(b=>b.onclick=()=>{const i=$('portfolioQuery');i.value=b.dataset.addAccum;i.dataset.selectedName=b.dataset.addName;i.dataset.selectedCode=b.dataset.addAccum;$('portfolioMarket').value=b.dataset.addCat==='US'?'US':(b.dataset.addCat==='ETF'?'ETF':'KR');const h=Number(b.dataset.addH||24);$('portfolioHorizon').value=h<=12?'12':h<=24?'24':h<=36?'36':'60';(window.StockScreens?.openSection('portfolioCenter')||$('portfolioCenter').scrollIntoView({behavior:'smooth'}));$('portfolioStatus').textContent=`${b.dataset.addName}을(를) 모으기 입력칸에 담았습니다. 하루 금액을 정하고 저장하세요.`})}

function strategyBucket(r){const t=String(r.lane||'');if(t.includes('단타'))return'단기';if(t.includes('ETF'))return'ETF';return'테마/개별'}
function renderStrategyDashboard(){const box=$('strategyDashboard');if(!box)return;const done=loadJson(HISTORY_KEY,[]).filter(r=>r.d5_return!==null&&r.d5_return!==undefined);if(!done.length){box.innerHTML='<div class="quality-empty">D+5 완료 기록이 아직 없습니다. 기록이 쌓이면 단기·테마/개별·ETF를 같은 기준으로 비교합니다.</div>';return}const groups={};done.forEach(r=>{const k=strategyBucket(r);(groups[k]??=[]).push(r)});box.innerHTML='<div class="feedback-kpis">'+Object.entries(groups).map(([k,a])=>{const rets=a.map(x=>Number(x.d5_return||0)),wins=rets.filter(v=>v>0).length,avg=rets.reduce((p,v)=>p+v,0)/rets.length;let eq=1,peak=1,mdd=0;rets.forEach(v=>{eq*=1+v/100;peak=Math.max(peak,eq);mdd=Math.min(mdd,(eq/peak-1)*100)});return `<span>${escapeText(k)}<b>${a.length}건 · 플러스 ${(wins/a.length*100).toFixed(0)}% · 평균 ${perfCell(avg)} · MDD ${mdd.toFixed(1)}%</b></span>`}).join('')+'</div><p class="quality-note">전략 간 비교는 동일한 D+5 관찰 기준입니다. 거래비용·세금의 실제 계좌 체결값과는 차이가 있을 수 있습니다.</p>'}
function renderAutoStrategy(data){const box=$('autoStrategy');if(!box)return;const state=String(data.market?.state||data.market?.kr_state||''),top=(data.sector_analysis?.top_sectors||[])[0],buys=Number(data.summary?.individual_buyable_count||0);let mode='선별매수',text='A급/조건통과 후보 우선 · 테마는 보조 · 적립은 계획대로';if(state.includes('급락')){mode='방어/현금 우선';text='단기 신규진입 중단 우선 · 강제 매수 금지 · 장기 우량 후보만 월 적립액을 4회로 시간분산'}else if(state.includes('약세')||state.includes('하락')){mode='보수적 선별';text='테마 상대강도 상위만 소액 관찰 · 일반 후보 수량 축소 · 적립은 분할'}else if(state.includes('강세')||state.includes('상승')){mode='기회 확대';text='조건통과 단기·강세테마 우선 · 추격매수는 금지 · 계좌 위험한도 유지'}if(!buys&&!state.includes('급락'))text+=' · 즉시매수 0개면 B급/강세테마를 관찰하되 기준 미달 종목을 강제 승격하지 않음';box.innerHTML=`<b>${escapeText(mode)}</b> · ${escapeText(state||'시장상태 확인중')}<br>${escapeText(text)}${top?`<br>🔥 분석군 상대강세 1위: ${escapeText(top.sector||top.name||'-')} (${Number(top.score||0).toFixed(0)}점)`:''}`}

function renderSectorDashboard(data){
 const sa=data.sector_analysis||{},top=sa.top_sectors||[],box=$('sectorTop'),pickBox=$('sectorPickCards'),longBox=$('sectorLong'),holdBox=$('sectorHoldings'),warnBox=$('sectorWarnings');
 box.innerHTML=top.length?top.slice(0,5).map((x,i)=>`<div class="sector-rank"><div><b>${i+1}. ${escapeText(x.sector)}</b><span>${escapeText(x.label)} · ${x.score}점</span></div><small>5일 ${pct(x.avg_5d)} · 20일 ${pct(x.avg_20d)} · 60일 ${pct(x.avg_60d)} · 흐름 ${escapeText(x.rotation||'표본부족')} · RVOL ${x.avg_rvol}배 · 20일선 상단 ${x.breadth_pct}% · 매수후보 ${x.buy_count}개</small></div>`).join(''):'<div class="quality-empty">섹터 데이터가 부족합니다.</div>';
 pickBox.innerHTML=top.length?top.slice(0,5).map((sec,i)=>{const picks=sec.picks||[];return `<div class="sector-pick-group"><div class="sector-pick-head"><b>${i+1}. ${escapeText(sec.sector)}</b><span>${sec.score}점 · ${escapeText(sec.label)}</span></div>${picks.length?picks.map(p=>`<div class="sector-pick-item ${p.opportunity_eligible?'sector-pick-buy':''}"><span>${escapeText(p.role)}</span><b>${escapeText(p.name)}</b><em>${p.opportunity_eligible?'🔥 매수후보':'관찰'}</em><small>${escapeText(p.reason||'')} · 진입 ${fmt(p.entry_krw)}원 · ${escapeText(p.buy_time||'-')}</small></div>`).join(''):'<small>개별주 후보 부족</small>'}</div>`}).join(''):'<div class="quality-empty">섹터 추천 종목이 없습니다.</div>';
 const longMap={};allResults.filter(x=>x.ok&&x.long_quality_candidate).forEach(x=>{const s=x.sector||'기타';(longMap[s]||(longMap[s]=[])).push(x.name)});const longs=Object.entries(longMap).sort((a,b)=>b[1].length-a[1].length).slice(0,5);longBox.innerHTML=longs.length?longs.map(([s,n])=>`<div><b>${escapeText(s)}</b><span>${escapeText(n.slice(0,3).join(' · '))}</span></div>`).join(''):'현재 장기 우량 후보 없음';
 const alloc=sa.holding_allocation||[];holdBox.innerHTML=alloc.length?alloc.map(x=>`<div><b>${escapeText(x.sector)}</b><span>${x.weight_pct}% · ${fmt(x.value_krw)}원</span></div>`).join(''):'보유주 평단·수량 입력 시 표시';warnBox.innerHTML=(sa.concentration_warnings||[]).map(x=>`<div>${escapeText(x)}</div>`).join('');$('sectorNote').textContent='※ '+(sa.note||'현재 분석군 내부 상대 비교입니다.');
 const sf=$('sectorFilter'),prev=currentSector;sf.innerHTML='<option value="ALL">전체 섹터</option>'+[...new Set(allResults.filter(x=>x.ok).map(x=>x.sector||'기타'))].sort((a,b)=>a.localeCompare(b,'ko')).map(s=>`<option value="${escapeText(s)}">${escapeText(s)}</option>`).join('');if([...sf.options].some(o=>o.value===prev)){sf.value=prev}else{currentSector='ALL'}
}
function renderData(data,{restored=false}={}){currentAnalysisData=data;if(!restored)setServerSessions(data.sessions);allResults=data.results||[];$('marketState').textContent=data.market?.state||'데이터 없음';const kc=data.market_context?.KR;$('marketGuide').textContent=(data.market?.guide||'')+(kc?` · 시장확산 ${kc.label} ${kc.score}점`:'' );$('kospi').textContent=pct(data.market?.kospi_chg);$('kosdaq').textContent=pct(data.market?.kosdaq_chg);$('fx').textContent=fmt(data.summary?.usdkrw);$('recommended').textContent=`${data.summary?.individual_buyable_count??data.summary?.recommended??'-'} / ${data.summary?.individual_qualified_count??'-'}`;$('etfBuyCount').textContent=`${data.summary?.etf_buyable_count??'-'} / ${data.summary?.etf_qualified_count??'-'}`;$('scalpCount').textContent=data.summary?.scalp_count??'-';$('sCount').textContent=data.summary?.s_count??'-';$('aCount').textContent=data.summary?.a_count??'-';$('longQualityCount').textContent=data.summary?.long_quality_count??'-';$('totalCount').textContent=data.summary?.valid??'-';$('updatedAt').textContent=`마지막 분석: ${dateLabel(data.generated_at)}${restored?' · 저장된 결과':''} · 기준통과 ${data.summary?.qualified_buy_count??0} / 배정 ${data.summary?.buyable_count??0} / 근접 ${data.summary?.near_buy_count??0}`;overallDecision(data);renderFinalAction(data);renderTopPick();renderBuyFocus();renderEtfFocus();renderScalpFocus(data);renderBudgetTop();renderPerformance();renderFeedback();renderStrategyDashboard();renderAutoStrategy(data);renderQuality();renderAccumulation(data);renderSectorDashboard(data);renderCards();window.renderTradeDecision?.()}
function saveSnapshot(data){try{localStorage.setItem(SNAPSHOT_KEY,JSON.stringify(data))}catch(e){}}
function restoreSnapshot(){for(const key of [SNAPSHOT_KEY,...LEGACY_SNAPSHOT_KEYS]){try{const d=JSON.parse(localStorage.getItem(key)||'null');if(d&&Array.isArray(d.results)&&d.results.length){renderData(d,{restored:true});$('status').textContent='저장된 마지막 결과를 먼저 표시했습니다. 최신 분석을 자동으로 갱신합니다.';return true}}catch(e){}}return false}
function showInitialLoading(){if(allResults.length)return;$('buyFocusHeadline').textContent='⏳ 개별주 후보를 빠르게 분석 중입니다.';$('etfFocusHeadline').textContent='⏳ ETF 후보를 분석 중입니다.';$('scalpCards').innerHTML='<div class="quality-empty">⏳ 단기 트레이딩 자동선별 조건을 계산 중입니다.</div>';['KR','US'].forEach(m=>{const e=$('budgetTop'+m+'Empty'),table=$('budgetTop'+m+'Table'),body=$('budgetTop'+m+'Body'),mobile=$('budgetTop'+m+'Mobile');if(e){e.style.display='block';e.textContent=m==='KR'?'⏳ 국내 실전 우선순위를 계산 중입니다.':'⏳ 해외 실전 우선순위를 계산 중입니다.';}if(table)table.hidden=true;if(body)body.innerHTML='';if(mobile)mobile.innerHTML='';});$('sectorTop').innerHTML='<div class="quality-empty">⏳ 강한 섹터·테마를 분석 중입니다.</div>';$('sectorPickCards').innerHTML='<div class="quality-empty">⏳ 섹터별 대장 후보를 선별 중입니다.</div>';}
function showInitialError(msg){if(allResults.length)return;const t='분석 오류: '+msg;$('buyFocusHeadline').textContent=t;$('etfFocusHeadline').textContent=t;$('scalpCards').innerHTML='<div class="quality-empty">'+escapeText(t)+'</div>';['KR','US'].forEach(m=>{const e=$('budgetTop'+m+'Empty'),table=$('budgetTop'+m+'Table'),body=$('budgetTop'+m+'Body'),mobile=$('budgetTop'+m+'Mobile');if(e){e.style.display='block';e.textContent=t;}if(table)table.hidden=true;if(body)body.innerHTML='';if(mobile)mobile.innerHTML='';});$('sectorTop').innerHTML='<div class="quality-empty">'+escapeText(t)+'</div>';$('sectorPickCards').innerHTML='<div class="quality-empty">'+escapeText(t)+'</div>';}

async function loadIssues(btn,body){
 if(btn.disabled)return;btn.disabled=true;const original=btn.textContent;btn.textContent='조회 중…';body.textContent='최근 공개 이슈를 불러오는 중입니다.';
 try{const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();if(pin)headers['X-App-Pin']=pin;const res=await fetch('/api/issues',{method:'POST',headers,body:JSON.stringify({code:btn.dataset.code,market:btn.dataset.market})});const out=await res.json();if(!res.ok||!out.ok)throw new Error(out.error||'이슈 조회 실패');const d=out.data||{},items=d.items||[];if(!items.length){body.textContent=d.error||'최근 이슈 데이터가 없습니다.';}else{body.innerHTML=`<div class="issue-summary"><b>${escapeText(d.news_label||'최근 이슈')}</b> · 뉴스 ${d.count}건 · 긍정 ${d.positive_count||0} / 위험 ${d.risk_count||0}</div>`+items.map(x=>`<div class="issue-item">${x.link?`<a href="${escapeText(x.link)}" target="_blank" rel="noopener">${escapeText(x.title)}</a>`:`<b>${escapeText(x.title)}</b>`}<small>${escapeText(x.quality_label||'')} · ${escapeText(x.publisher||'')}</small></div>`).join('')+`<small>${escapeText(d.note||'')}</small>`;}btn.textContent=out.cache_hit?'이슈 새로보기':'이슈 다시보기';}
 catch(e){body.textContent=`이슈 조회 오류: ${e.message}`;btn.textContent=original;}finally{btn.disabled=false}
}

async function loadFundamentals(btn,body){
 if(btn.disabled)return;btn.disabled=true;const original=btn.textContent;btn.textContent='조회 중…';body.textContent='실적 데이터를 불러오는 중입니다.';
 try{const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();if(pin)headers['X-App-Pin']=pin;const res=await fetch('/api/fundamentals',{method:'POST',headers,body:JSON.stringify({code:btn.dataset.code,market:btn.dataset.market})});const out=await res.json();if(!res.ok||!out.ok)throw new Error(out.error||'실적 조회 실패');const d=out.data||{};const officialQuarterly=d.source==='SEC EDGAR CompanyFacts'&&d.verified===true&&d.same_quarter_verified===true&&d.basis==='quarterly_yoy';const sourceGrade=officialQuarterly?'공식 공시자료 · SEC EDGAR':'보조/참고자료 · '+String(d.source||'Yahoo Finance');const quarterlyGrade=officialQuarterly?'분기 성장 비교 가능':'분기 성장 비교 보류 · 동일 분기 공시자료 확인 필요';const money=v=>v===null||v===undefined?'-':compact(v);const ratio=v=>v===null||v===undefined?'-':`${(Number(v)*100).toFixed(1)}%`;const raw=v=>v===null||v===undefined?'-':Number(v).toFixed(1);body.innerHTML=`<div class="fund-grid"><div>매출<b>${escapeText(money(d.revenue))}</b></div><div>매출 성장률<b>${escapeText(ratio(d.revenue_growth))}</b></div><div>순이익<b>${escapeText(money(d.net_income))}</b></div><div>이익 성장률<b>${escapeText(ratio(d.earnings_growth))}</b></div><div>영업이익률<b>${escapeText(ratio(d.operating_margin))}</b></div><div>PER<b>${escapeText(raw(d.trailing_pe))}</b></div><div>시가총액<b>${escapeText(money(d.market_cap))}</b></div><div>52주 변화<b>${escapeText(ratio(d.fifty_two_week_change))}</b></div></div><div class="fund-source-grade"><b>${escapeText(sourceGrade)}</b><span>${escapeText(quarterlyGrade)}</span></div><div class="fund-quality ${d.quality_confirmed?'confirmed':'not-confirmed'}">${escapeText(d.quality_label||'')}</div>${d.earnings_risk?`<div class="earnings-risk">${escapeText(d.earnings_risk)}</div>`:''}<small>${escapeText(d.error||'Yahoo Finance 기반 · 제공되지 않는 항목은 - 로 표시')}</small>`;btn.textContent=out.cache_hit?'실적 새로보기':'실적 다시보기';}
 catch(e){body.textContent=`실적 조회 오류: ${e.message}`;btn.textContent=original;}finally{btn.disabled=false}
}

// V78.4.3 — selectable stock/ETF autocomplete + canonical metadata
function installSymbolPicker(inputId,boxId,marketId,onPick){
 const input=$(inputId),box=$(boxId),market=$(marketId);if(!input||!box)return;let timer=0,seq=0;
 const hide=()=>{box.hidden=true;box.innerHTML=''};
 const clearMeta=()=>{['selectedCode','selectedName','selectedType','selectedExchange','selectedSector','selectedSectorMajor','selectedSourceSector'].forEach(k=>delete input.dataset[k])};
 const run=()=>{const q=input.value.trim();if(q.length<1){hide();return}const mine=++seq;clearTimeout(timer);box.innerHTML='<div class="symbol-no-result">KRX·네이버·Yahoo 교차 검색 중…</div>';box.hidden=false;timer=setTimeout(async()=>{
  try{const h={},pin=$('appPin').value.trim();if(pin)h['X-App-Pin']=pin;const r=await fetch(`/api/symbols?q=${encodeURIComponent(q)}&market=${encodeURIComponent(market?.value||'AUTO')}`,{headers:h,cache:'no-store'}),d=await r.json();if(mine!==seq)return;if(!r.ok||!d.ok)throw new Error(d.error||'검색 실패');const items=d.items||[];box.innerHTML=items.length?items.map((x,i)=>`<button type="button" class="symbol-suggestion" data-si="${i}"><b>${escapeText(x.name)}</b><span>${escapeText(x.code)} · ${escapeText(x.type||'주식')}</span><small>${escapeText(x.market==='US'?'미국':'국내')} ${escapeText(x.exchange||'')}${x.sector?` · <span class="symbol-sector">🏷 ${escapeText(x.sector)}</span>`:''}</small></button>`).join(''):'<div class="symbol-no-result">검색 원본에서 일치 종목을 확인하지 못했습니다. 국내 종목은 6자리 코드로도 검색해 보세요.</div>';box.hidden=false;box.querySelectorAll('[data-si]').forEach(b=>b.onclick=()=>{const x=items[Number(b.dataset.si)];input.value=x.code;if(market)market.value=(x.type==='ETF'&&x.market==='KR'?'ETF':x.market);input.dataset.selectedName=x.name;input.dataset.selectedCode=x.code;input.dataset.selectedType=x.type||'';input.dataset.selectedExchange=x.exchange||'';input.dataset.selectedSector=x.sector||'';input.dataset.selectedSectorMajor=x.sector_major||'';input.dataset.selectedSourceSector=x.source_sector||'';hide();if(onPick)onPick(x)});
  }catch(e){if(mine===seq){box.innerHTML=`<div class="symbol-no-result">종목 검색 오류: ${escapeText(e.message)} · 잠시 후 다시 시도하거나 6자리 종목코드를 입력하세요.</div>`;box.hidden=false}}
 },140)};
 input.addEventListener('input',()=>{clearMeta();run()});input.addEventListener('focus',run);if(market)market.addEventListener('change',run);document.addEventListener('click',e=>{if(!box.contains(e.target)&&e.target!==input)hide()});
}
installSymbolPicker('liveSearchInput','liveSearchSuggestions','liveSearchMarket',x=>{$('liveSearchStatus').textContent=`선택: ${x.name} (${x.code}) · ${x.type}`});
installSymbolPicker('portfolioQuery','portfolioSuggestions','portfolioMarket',x=>{$('portfolioStatus').textContent=`선택: ${x.name} (${x.code}) · ${x.type} · 이제 보유주/관심종목으로 저장할 수 있습니다.`});


// V78.10.0: daily surge-stock radar feeding the automatic report engine.
const SURGE_MANUAL_KEY='v78.9.0-surge-manual';
let surgeAutoRows=[];
let surgeNearRows=[],surgeDiagnostics=[];
function surgeManualLoad(){const x=loadJson(SURGE_MANUAL_KEY,[]);return Array.isArray(x)?x:[]}
function surgeManualSave(rows){saveJson(SURGE_MANUAL_KEY,(rows||[]).slice(0,30))}
function surgeTurnoverLabel(v){const n=Number(v||0);if(!n)return'-';const eok=n/100000000;return eok>=10000?`${(eok/10000).toFixed(1)}조`:`${eok.toFixed(eok>=100?0:1)}억`}
function renderSurgeRadar(){
 const box=$('surgeList');if(!box)return;const manual=surgeManualLoad().map(x=>({...x,manual:true}));const seen=new Set(),rows=[];
 for(const x of [...manual,...surgeAutoRows,...surgeNearRows]){const k=reportSourceKey(x);if(!k||seen.has(k))continue;seen.add(k);rows.push(x)}
 if(!rows.length){box.innerHTML='<div class="surge-empty">아직 표시할 종목이 없습니다. ‘오늘 급등주 검색’을 누르거나 종목을 직접 넣으세요.</div>';return}
 box.innerHTML=rows.map((x,i)=>{const ch=Number(x.change_pct||0),heat=x.reference_only?'설정 미달·근접 관찰':ch>=10?'급등':ch>=5?'강세':'직접추가';return `<div class="surge-item ${x.manual?'manual':''}" style="border-left:5px solid #64748b"><div style="color:#cbd5e1;background:#14243a;padding:5px 8px;border-radius:6px;font-weight:700">분석 보류 · 탐색 결과, 개별 검증 필요</div><div class="surge-head"><div><b>${escapeText(x.name||x.code)}</b><small>${escapeText(x.code||'')} · ${escapeText(x.exchange||'직접 추가')} · ${escapeText(heat)}</small></div><span class="surge-change">${x.manual&&ch===0?'직접':pct(ch)}</span></div><div class="surge-kpis"><span>현재가<b>${x.price?(itemMarket(x)==='US'?'$'+fmt(x.price):fmt(x.price)+'원'):'-'}</b></span><span>거래량<b>${x.volume?compact(x.volume):'-'}</b></span><span>거래대금<b>${itemMarket(x)==='US'?'$'+compact(x.turnover_native):surgeTurnoverLabel(x.turnover_krw)}</b></span></div><div class="surge-actions"><button type="button" class="primary" data-surge-analyze="${i}">이 종목 분석</button><button type="button" class="secondary" data-surge-prompt="${i}">15개 질문에 넣기</button>${x.manual?`<button type="button" class="ghost" data-surge-remove="${escapeText(x.code||x.name)}">삭제</button>`:''}</div></div>`}).join('');
 box.querySelectorAll('[data-surge-analyze]').forEach(b=>b.onclick=()=>{const x=rows[Number(b.dataset.surgeAnalyze)];$('liveSearchInput').value=x.code||x.name;$('liveSearchMarket').value=itemMarket(x);(window.StockScreens?.openSection('liveSearchSection')||$('liveSearchSection').scrollIntoView({behavior:'smooth'}));liveSearch()});
 box.querySelectorAll('[data-surge-prompt]').forEach(b=>b.onclick=()=>{const x=rows[Number(b.dataset.surgePrompt)];$('promptCompany').value=x.name||x.code;renderPromptCenter();(window.StockScreens?.openSection('promptCenterSection')||$('promptCenterSection').scrollIntoView({behavior:'smooth'}))});
 box.querySelectorAll('[data-surge-remove]').forEach(b=>b.onclick=()=>{const k=String(b.dataset.surgeRemove||'').toUpperCase();surgeManualSave(surgeManualLoad().filter(x=>String(x.code||x.name||'').toUpperCase()!==k));renderSurgeRadar();renderBuyFocus()});
}
async function loadSurgeRadar(){
 const btn=$('surgeRefreshBtn');if(!btn)return;btn.disabled=true;btn.textContent='검색 중…';$('surgeStatus').textContent='한국·미국 탐색 목록을 확인 중입니다.';
 try{const q=new URLSearchParams({market:$('surgeMarket').value,min_change:$('surgeMinChange').value||'2',min_turnover_eok:$('surgeMinTurnover').value||'10',min_us_turnover_million:$('surgeUsTurnover').value||'10',common_only:$('surgeCommonOnly').checked?'1':'0',limit:'30'});const r=await fetch(`/api/surge-stocks?${q}`,{headers:baseHeaders(),cache:'no-store'}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'급등주 검색 실패');surgeAutoRows=Array.isArray(d.items)?d.items:[];surgeNearRows=d.near_items||[];surgeDiagnostics=d.errors||[];setServerSessions(d.sessions);renderSurgeRadar();renderBuyFocus();$('surgeStatus').textContent=`🚀 ${surgeAutoRows.length}개 표시 · 기준 +${Number(d.filters?.min_change_pct||0).toFixed(1)}% 이상 · 거래대금 ${Number(d.filters?.min_turnover_eok||0).toFixed(0)}억 이상 · ${dateLabel(d.generated_at)}${d.cache_hit?' · 최근 조회 재사용':''}${d.errors?.length?' · 일부 원본 오류: '+d.errors.map(x=>x.source+': '+String(x.error).slice(0,100)).join(' / '):''} · 제공사 보고 거래대금 ${surgeAutoRows.filter(x=>x.turnover_reported===true).length}개 / 가격×거래량 추정 ${surgeAutoRows.filter(x=>x.turnover_reported!==true).length}개 · 근접 관찰 ${d.near_items?.length||0}개`;if(allResults.some(x=>x.ok))setTimeout(()=>generateAutoReport({skipEnsure:true}),80)}
 catch(e){surgeAutoRows=[];surgeNearRows=[];renderSurgeRadar();renderBuyFocus();$('surgeStatus').textContent=`자동 검색 오류: ${e.message} · 직접 추가 기능은 계속 사용할 수 있습니다.`}
 finally{btn.disabled=false;btn.textContent='오늘 급등주 검색'}
}
async function addManualSurge(){
 const input=$('surgeManualInput'),q=input.value.trim();if(!q)return;$('surgeStatus').textContent=`${q} 종목 확인 중…`;let rec={code:q,name:q,market:/^[A-Za-z][A-Za-z.-]*$/.test(q)?'US':'KR',exchange:'직접 추가',change_pct:0,price:0,volume:0,turnover_krw:0};
 try{const r=await fetch(`/api/symbols?q=${encodeURIComponent(q)}&market=AUTO`,{headers:baseHeaders(),cache:'no-store'}),d=await r.json();if(r.ok&&d.ok&&Array.isArray(d.items)&&d.items.length){const x=d.items[0];rec={...rec,code:x.code||q,name:x.name||q,market:x.market==='US'?'US':'KR',exchange:x.exchange||'직접 추가'}}}catch(e){}
 const rows=surgeManualLoad().filter(x=>String(x.code||x.name).toUpperCase()!==String(rec.code||rec.name).toUpperCase());rows.unshift(rec);surgeManualSave(rows);input.value='';renderSurgeRadar();renderBuyFocus();$('surgeStatus').textContent=`✅ ${rec.name} (${rec.code}) 직접 추가 완료 · ‘이 종목 분석’으로 바로 확인할 수 있습니다.`
}
$('surgeRefreshBtn')?.addEventListener('click',loadSurgeRadar);$('surgeManualAddBtn')?.addEventListener('click',addManualSurge);$('surgeManualInput')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addManualSurge()}});$('surgeManualClearBtn')?.addEventListener('click',()=>{surgeManualSave([]);renderSurgeRadar();renderBuyFocus();$('surgeStatus').textContent='직접 추가 목록을 비웠습니다.'});
renderSurgeRadar();if(!window.V709_CONFIG?.workflow)setTimeout(loadSurgeRadar,700);

// V78.10.0: original 15-prompt library retained as a manual reference; auto report uses the same viewpoints.
const STOCK_PROMPTS=[
 ['사업 이해하기',c=>`${c}이 어떤 사업으로 돈을 버는지 사업별 매출 비중과 핵심 수익원을 설명해줘.`],
 ['최근 실적 분석',c=>`${c}의 최근 실적을 정리하고 전년 대비 개선된 점과 아쉬운 점을 분석해줘.`],
 ['재무제표 점검',c=>`${c}의 재무제표에서 부채, 현금흐름, 이익률 등 주의할 위험신호를 체크리스트로 정리해줘.`],
 ['경쟁사와 비교',c=>`${c}와 [비교기업]을 성장률, 수익성, 밸류에이션, 시장점유율 기준으로 비교해줘.`],
 ['지금 주가 분석',c=>`${c}의 PER, PBR, EV/EBITDA 등을 과거 평균과 경쟁사와 비교해 현재 밸류에이션 수준을 분석해줘.`],
 ['성장 이유 찾기',c=>`${c}의 향후 3~5년 성장동력을 찾아주고, 각 요인이 실제 실적으로 이어질 조건을 알려줘.`],
 ['투자 리스크 점검',c=>`${c}에 투자하지 말아야 할 이유를 실적, 경쟁, 산업, 규제, 밸류에이션 관점에서 최대한 강하게 분석해줘.`],
 ['시나리오 분석',c=>`${c}의 향후 실적을 낙관·기준·비관 3가지 시나리오로 나눠주고, 각 시나리오가 성립할 조건을 알려줘.`],
 ['투자 비중 계산',c=>`내 투자자산은 ${fmt(Number($('budget')?.value||0))}원이고 ${c}에 ${fmt(Number($('tradeBudget')?.value||0))}원 투자하려 해. 한 종목 집중 시 위험과 손실 영향을 계산해줘.`],
 ['분할매수 계획',c=>`${c}에 총 ${fmt(Number($('tradeBudget')?.value||0))}원을 투자한다고 가정할 때, 가격 기준과 기간 기준으로 나눠 접근하는 방법을 각각 정리해줘.`],
 ['실적 발표 분석',c=>`${c}의 최신 실적 발표 내용을 바탕으로 매출, 이익, 가이던스에서 시장 기대와 달라진 점을 정리해줘.`],
 ['뉴스 영향 분석',c=>`[뉴스 내용]을 바탕으로 ${c}의 매출, 이익, 기업가치에 미치는 실제 영향과 단순한 시장 소음을 구분해줘.`],
 ['투자 논리 점검',c=>`내가 ${c}을 산 이유는 [내 투자논리]. 최근 실적과 사업 변화를 기준으로 투자 논리가 유지·강화·훼손됐는지 점검해줘.`],
 ['매도 기준 설정',c=>`${c}을 보유 중이야. 투자논리가 훼손됐다고 판단할 수 있는 조건을 실적, 사업, 재무, 경쟁력 기준으로 정리해줘.`],
 ['투자 복기하기',c=>`${c}을 [매수가]원에 매수해서 [매도가]원에 매도했어. 결과보다 의사결정 과정을 분석해 잘한 점, 아쉬운 점, 다음에 반복할 원칙 3가지를 정리해줘.`]
];
function promptCompany(){return String($('promptCompany')?.value||'').trim()||'[기업명]'}
function renderPromptCenter(){const box=$('promptGrid');if(!box)return;const c=promptCompany();box.innerHTML=STOCK_PROMPTS.map((p,i)=>`<article class="prompt-card"><h3><span class="prompt-num">${i+1}</span>${escapeText(p[0])}</h3><p>${escapeText(p[1](c))}</p><button type="button" class="secondary" data-prompt-copy="${i}">복사</button></article>`).join('');box.querySelectorAll('[data-prompt-copy]').forEach(b=>b.onclick=async()=>{const i=Number(b.dataset.promptCopy),txt=STOCK_PROMPTS[i][1](promptCompany());try{await navigator.clipboard.writeText(txt);$('promptStatus').textContent=`✅ ${i+1}. ${STOCK_PROMPTS[i][0]} 프롬프트를 복사했습니다.`}catch(e){$('promptStatus').textContent='클립보드 권한이 없어 자동 복사하지 못했습니다.'}})}
$('promptCompany')?.addEventListener('input',()=>{renderPromptCenter();$('promptStatus').textContent='15개 관점 반영 완료 · Enter/생성 버튼으로 분석';$('directCompanyReport').innerHTML=''});$('promptUseSearchBtn')?.addEventListener('click',()=>{const live=$('liveSearchInput').value.trim(),selected=$('liveSearchInput').dataset.selectedName||'';$('promptCompany').value=selected||live||'';renderPromptCenter();$('promptStatus').textContent=live||selected?'실시간 검색창의 종목을 반영했습니다.':'실시간 검색창이 비어 있습니다.'});$('promptCopyAllBtn')?.addEventListener('click',async()=>{const c=promptCompany(),txt=STOCK_PROMPTS.map((p,i)=>`${i+1}. ${p[0]}\n${p[1](c)}`).join('\n\n');try{await navigator.clipboard.writeText(txt);$('promptStatus').textContent='✅ 15개 프롬프트 전체를 복사했습니다.'}catch(e){$('promptStatus').textContent='클립보드 권한이 없어 전체 복사하지 못했습니다.'}});renderPromptCenter();


// V78.10.0: automatic multi-source report. The 15 prompt ideas are converted into data-backed sections.
const AUTO_REPORT_KEY='v78.15.0-auto-report';
let autoReportBusy=false;
function clampReport(v,min=0,max=100){return Math.max(min,Math.min(max,Number(v||0)))}
function reportPctRatio(v){if(v===null||v===undefined||!Number.isFinite(Number(v)))return'확인 불가';return `${(Number(v)*100).toFixed(1)}%`}
function reportNative(item,krw){const n=Number(krw);if(!Number.isFinite(n)||n<=0)return '확인 불가';if(itemMarket(item)==='US'){const fx=Number(item.price_krw)/Number(item.price_native);if(!Number.isFinite(fx)||fx<=0)return '환산 불가';return '$'+(n/fx).toLocaleString('en-US',{maximumFractionDigits:2})+' · 약 '+fmt(n)+'원'}return fmt(n)+'원'}
function reportEvidenceMarkup(l){if(!l?.gates)return '<p class="quality-note">주도주 검증 데이터를 가져오지 못했습니다. 신규매수 판단 보류.</p>';return `<details class="leader-gates"><summary>${escapeText(l.profile?.name)} ${l.score}점 · 근거확보 ${l.coverage_points}/100 · ${escapeText(typeof leaderDecision==='function'?leaderDecision(l).label:l.label)}</summary>${l.gates.map(g=>`<p class="gate-${g.status.toLowerCase()}"><b>${escapeText(g.key)} · ${g.status}</b> ${escapeText(g.reason)}</p>`).join('')}</details>`}
function reportMoney(v,currency='KRW'){const n=Number(v);if(!Number.isFinite(n)||!n)return'확인 불가';return String(currency||'').toUpperCase()==='USD'?`$${compact(n)}`:`${compact(n)}원`}
function reportCandidatePool(limit){return [...reportCandidatePoolSingle(limit,'KR'),...reportCandidatePoolSingle(limit,'US')]}
function reportSourcesHtml(sources){return [...new Set(sources||[])].map(x=>`<span class="report-badge ${x==='급등주'?'surge':x==='V78 후보'?'recommend':'watch'}">${escapeText(x)}</span>`).join('')}
function reportSourceKey(x){return itemMarket(x)+':'+String(x?.code||x?.name||'').toUpperCase()}
function addReportCandidate(map,candidate,source,meta={}){
 const key=reportSourceKey(candidate);if(!key)return;const old=map.get(key)||{item:null,query:candidate.code||candidate.name,market_hint:itemMarket(candidate),sources:[],meta:{}};
 if(candidate.ok)old.item=candidate;old.query=candidate.code||old.query;old.market_hint=candidate.category==='ETF'?'ETF':itemMarket(candidate);if(!old.sources.includes(source))old.sources.push(source);old.meta={...old.meta,...meta};map.set(key,old)
}
// Watchlist rows: use today's full analysis when the name is in it; otherwise re-analyse. The saved
// row snapshot (r.last) can be days old and is slimmed on the server, so it is never reported as-is.
function watchReportCandidate(r){const code=String(r.code||r.query||'').toUpperCase(),fresh=allResults.find(x=>x.ok&&String(x.code||'').toUpperCase()===code);return fresh||{code:r.code||r.query,name:r.name||r.query,market:r.market==='US'||(r.market==='AUTO'&&!/^\d{4}[0-9A-Z]{2}$/.test(code))?'US':'KR',category:r.market==='ETF'?'ETF':(r.market==='US'||(r.market==='AUTO'&&!/^\d{4}[0-9A-Z]{2}$/.test(code))?'US':'KR')}}
function reportCandidatePoolSingle(limit,market){
 const map=new Map(),order=[],wantSurge=$('reportIncludeSurge')?.checked!==false,wantRec=$('reportIncludeRecommend')?.checked!==false,wantWatch=$('reportIncludeWatch')?.checked!==false;
 const put=(candidate,source,meta={})=>{const key=reportSourceKey(candidate);if(!key)return false;const existed=map.has(key);addReportCandidate(map,candidate,source,meta);if(!existed)order.push(key);return !existed};
 const recs=wantRec?candidateRankList(allResults.filter(x=>itemMarket(x)===market)).slice(0,8):[];
 const surges=wantSurge?[...surgeAutoRows].filter(x=>itemMarket(x)===market).sort((a,b)=>Number(b.change_pct||0)-Number(a.change_pct||0)||Number(b.turnover_krw||0)-Number(a.turnover_krw||0)).slice(0,10):[];
 const watches=(wantWatch&&typeof accountConnected!=='undefined'&&accountConnected===true&&typeof portfolioRows!=='undefined')?(portfolioRows||[]).filter(x=>x.type==='watch'&&itemMarket(watchReportCandidate(x))===market).slice(0,6):[];
 let ri=0,si=0,wi=0,guard=0;
 // Source mix: recommendation → surge → recommendation → surge → watch, then repeat.
 const pattern=['rec','surge','rec','surge','watch'];
 while(order.length<limit&&guard<60){guard++;const kind=pattern[(guard-1)%pattern.length];let added=false;
  if(kind==='rec'&&ri<recs.length){const x=recs[ri++];added=put(x,'V78 후보',{rank:Number(x.client_rank||x.buyable_rank||0)})}
  else if(kind==='surge'&&si<surges.length){const x=surges[si++],existing=allResults.find(r=>String(r.code)===String(x.code));added=put(existing||x,'급등주',{surge_change_pct:Number(x.change_pct||0),surge_turnover_krw:Number(x.turnover_krw||0),surge_exchange:x.exchange||''})}
  else if(kind==='watch'&&wi<watches.length){const r=watches[wi++];added=put(watchReportCandidate(r),'관심주',{watch_name:r.name||'',watch_added_at:r.added_at||''})}
  if(!added&&ri>=recs.length&&si>=surges.length&&wi>=watches.length)break;
 }
 // Merge remaining duplicate source labels into already-selected names even if the list is full.
 surges.forEach(x=>{const k=reportSourceKey(x);if(map.has(k)){const existing=allResults.find(r=>String(r.code)===String(x.code));addReportCandidate(map,existing||x,'급등주',{surge_change_pct:Number(x.change_pct||0),surge_turnover_krw:Number(x.turnover_krw||0),surge_exchange:x.exchange||''})}});
 watches.forEach(r=>{const x=watchReportCandidate(r),k=reportSourceKey(x);if(map.has(k))addReportCandidate(map,x,'관심주',{watch_name:r.name||'',watch_added_at:r.added_at||''})});
 return order.slice(0,limit).map(k=>map.get(k)).filter(Boolean)
}
async function ensureSurgeRowsForReport(){
 if($('reportIncludeSurge')?.checked===false)return;
 const selected=$('surgeMarket')?.value||'ALL',expected=selected==='ALL'?['KR','US']:[selected==='US'?'US':'KR'];if(expected.every(m=>surgeAutoRows.some(x=>itemMarket(x)===m)))return;
 const q=new URLSearchParams({market:$('surgeMarket')?.value||'ALL',min_change:$('surgeMinChange')?.value||'2',min_turnover_eok:$('surgeMinTurnover')?.value||'10',min_us_turnover_million:$('surgeUsTurnover')?.value||'10',common_only:$('surgeCommonOnly')?.checked?'1':'0',limit:'20'});
 try{const r=await fetch(`/api/surge-stocks?${q}`,{headers:baseHeaders(),cache:'no-store'}),d=await r.json();if(r.ok&&d.ok){surgeAutoRows=Array.isArray(d.items)?d.items:[];renderSurgeRadar()}}catch(e){}
}
async function ensureMainAnalysisForReport(){
 if(allResults.some(x=>x.ok))return true;
 saveSettings();const r=await fetch('/api/analyze',{method:'POST',headers:baseHeaders(),body:JSON.stringify(settingsPayload())}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'추천주 분석 실패');setServerSessions(d.sessions);annotateRankChanges(d);updateRecommendationHistory(d);renderData(d);saveSnapshot(d);saveRankBaseline(d);return true
}
async function reportAnalyzeCandidate(rec){
 if(rec.item?.ok)return rec.item;
 const payload={...settingsPayload(),query:rec.query,market_hint:rec.market_hint||'AUTO',search_avg_price:0,search_held_qty:0};
 const r=await fetch('/api/search',{method:'POST',headers:baseHeaders(),body:JSON.stringify(payload)}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||`${rec.query} 분석 실패`);return d.item
}
async function reportExtra(endpoint,item){
 try{const r=await fetch(endpoint,{method:'POST',headers:baseHeaders(),body:JSON.stringify({code:item.code,market:itemMarket(item)})}),d=await r.json();return r.ok&&d.ok?(d.data||{}):{}}catch(e){return{}}
}
function reportScore(item,fund,news){
 const op=clampReport(item.opportunity_score),mom=clampReport(item.momentum),rr=clampReport(Number(item.rrr||0)/2.5*100),fs=(fund?.outlook_score!==null&&fund?.outlook_score!==undefined&&Number.isFinite(Number(fund.outlook_score)))?clampReport(fund.outlook_score):0,ns=(news?.items?.length?clampReport(50+Number(news?.news_score||0)*6):0),dq=clampReport(item.data_quality?.score||0);
 let score=op*.42+mom*.16+rr*.12+fs*.14+ns*.10+dq*.06;score-=Math.min(12,(item.risk_flags||[]).length*2);if(Number(item.rsi||0)>=80)score-=6;if(Number(item.current_day_pct||0)>=15)score-=5;if(item.entry_krw&&item.price_krw>item.entry_krw*1.05)score-=5;if(item.hard_block)score=Math.min(score,42);return Math.round(clampReport(score))
}
function reportVerdict(item,score){
 const sess=sessionForItem(item),leader=item.leader;
 const d=typeof leaderDecision==='function'?leaderDecision(item.hard_block?{...leader,state:'excluded'}:leader||{}):{rank:7,label:'분석 보류',color:'#64748b'};
 const rank=!sess.open||sess.calendar_covered===false?7:d.rank;
 const label=rank===d.rank?d.label:'분석 보류 · 다음 정규장 재검증';
 return {rank,label,color:rank===d.rank?d.color:'#64748b',cls:rank<=2?'report-priority':rank>=6?'report-hold':'report-conditional',action:rank<=2?'주문 전 시세 및 위험 재확인':'신규 진입 판단 보류'};
}
function reportProsCons(item,fund,news){
 const pros=[],cons=[];const push=(a,x)=>{if(x&&!a.includes(x))a.push(x)};
 if(Number(item.opportunity_score||0)>=70)push(pros,`기회점수 ${Number(item.opportunity_score).toFixed(0)}점`);if(Number(item.momentum||0)>=70)push(pros,`모멘텀 ${Number(item.momentum).toFixed(0)}점`);if(Number(item.rvol||0)>=1.5)push(pros,`상대거래량 ${Number(item.rvol).toFixed(2)}배${item.rvol_method==='linear_pace_estimate'?' (시간비례 추정)':''}`);if(Number(item.rrr||0)>=1.5)push(pros,`손익비 1:${Number(item.rrr).toFixed(2)}`);if(Number(item.relative_strength_5d||0)>1)push(pros,`시장 대비 5일 상대강도 +${Number(item.relative_strength_5d).toFixed(1)}%p`);if(Number(fund?.outlook_score||0)>=70)push(pros,fund.outlook_label||'실적 흐름 긍정');if(Number(news?.news_score||0)>0)push(pros,news.news_label||'최근 뉴스 긍정');if(Number(item.flow_proxy?.score||0)>=60)push(pros,item.flow_proxy?.label);
 (item.risk_flags||[]).forEach(x=>push(cons,x));if(Number(item.rsi||0)>=75)push(cons,`RSI ${Number(item.rsi).toFixed(0)} · 단기 과열 주의`);if(Number(item.current_day_pct||0)>=10)push(cons,`당일 ${pct(item.current_day_pct)} 상승 · 추격매수 위험`);if(item.entry_krw&&item.price_krw>item.entry_krw*1.04)push(cons,'현재가가 진입 참고가보다 4% 이상 높음');if(Number(news?.risk_count||0)>0)push(cons,`${news.risk_count}건의 위험 키워드 뉴스`);if(fund?.outlook_score!==null&&fund?.outlook_score!==undefined&&Number.isFinite(Number(fund.outlook_score))&&Number(fund.outlook_score)<50)push(cons,fund.outlook_label||'실적 확인 필요');if(item.hard_block)push(cons,'하드 리스크 차단 조건 발생');
 if(!pros.length)pros.push('현재 자동 데이터에서 강한 우위 근거가 충분하지 않음');if(!cons.length)cons.push('명확한 치명 위험은 포착되지 않았으나 시장·뉴스 변화는 계속 확인 필요');return{pros:pros.slice(0,4),cons:cons.slice(0,4)}
}
function report15Sections(item,fund,news,meta){
 const tags=(item.theme_tags||[]).join(' · ')||item.theme||'자동 분류 정보 부족',head=(news.items||[])[0]?.title,sp=item.split_plan||{},buys=(sp.buy_tranches||[]).map(x=>`${x.label} ${x.qty}주 @ ${fmt(x.price_krw)}원`).join(' / '),sells=(sp.sell_tranches||[]).map(x=>`${x.label} ${x.qty}주${x.price_krw?` @ ${fmt(x.price_krw)}원`:''}`).join(' / ');
 const perf=[fund.revenue_growth!=null?`매출성장 ${reportPctRatio(fund.revenue_growth)}`:'매출성장 확인 불가',fund.earnings_growth!=null?`이익성장 ${reportPctRatio(fund.earnings_growth)}`:'이익성장 확인 불가',fund.operating_margin!=null?`영업이익률 ${reportPctRatio(fund.operating_margin)}`:'영업이익률 확인 불가'].join(' · ');
 return [
  ['사업 이해',fund.business_summary||`${item.sector_major||'기타'} > ${item.sector||'기타'} · 핵심 테마 ${tags}`],
  ['최근 실적',perf+(fund.quarterly?.period_end?` · 분기 ${fund.quarterly.period_end.slice(0,10)} · 매출 YoY ${reportPctRatio(fund.quarterly.revenue_yoy)} · EPS YoY ${reportPctRatio(fund.quarterly.eps_yoy)}`:'')],
  ['재무제표 점검',`PER ${fund.trailing_pe!=null?Number(fund.trailing_pe).toFixed(1):'확인 불가'} · 시총 ${reportMoney(fund.market_cap,fund.currency)} · 부채 ${reportMoney(fund.financial_extras?.totalDebt,fund.currency)} · 영업현금흐름 ${reportMoney(fund.financial_extras?.operatingCashflow,fund.currency)}`],
  ['경쟁사와 비교',`${item.sector_role||'동일 섹터 자동 상대평가'} · 5일 시장대비 상대강도 ${pct(item.relative_strength_5d||0)}. 경쟁사 개별 재무 수치는 자동 비교 범위 밖`],
  ['지금 주가',`현재 ${reportNative(item,item.price_krw)} · MA20 ${reportNative(item,item.ma20_krw)} · RSI ${item.rsi??'-'} · 진입 참고 ${reportNative(item,item.entry_krw)}`],
  ['성장 이유',`${(item.outlook_points||[]).slice(0,2).join(' · ')||item.outlook_summary||'기술적 성장 근거 제한'}${head?` · 최근 이슈: ${head}`:''}`],
  ['투자 리스크',`${(item.risk_flags||[]).slice(0,3).join(' · ')||'치명적 자동 위험 플래그 없음'}${news.risk_count?` · 뉴스 위험 ${news.risk_count}건`:''}`],
  ['시나리오',`낙관: ${reportNative(item,item.target2_krw)} / 기준: ${reportNative(item,item.target1_krw)} / 비관·무효화: ${reportNative(item,item.stop1_krw)} 이탈`],
  ['투자 비중',`종목당 예산 ${fmt(Number($('tradeBudget')?.value||0))}원 · 계산수량 ${item.qty||0}주 · 계획투입 ${fmt(item.invested_krw)}원 · 허용손실 ${fmt(item.max_loss_krw)}원`],
  ['분할매수',buys||sp.summary||'현재 계산상 신규 분할매수 없음'],
  ['실적 발표',`${item.leader?.audit_input?.evidence?.earnings_at||'발표일 미확인'} · ${item.leader?.audit_input?.evidence?.earnings_estimated?'예정일 추정 · 확정 아님':'발표 상태는 검증 근거 확인'}`],
  ['뉴스 영향',`${news.news_label||'최근 뉴스 데이터 없음'}${head?` · 대표 제목: ${head}`:''}`],
  ['투자 논리 점검',`유지 조건: ${item.buy_rule||'진입 조건 확인'} · 훼손 조건: 손절선 이탈, 추세 약화, 실적/뉴스 악화`],
  ['매도 기준',`${item.sell_plan||'1차 목표/추세 기준 분할매도'} · 시간 기준 ${item.time_stop||'별도 시간손절 확인'}`],
  ['투자 복기',`매수 후 앱의 D+1·D+3·D+5·D+10·D+20 추천 성적표로 실제 결과를 자동 복기. ${sells?`현재 분할매도 계획: ${sells}`:''}`]
 ]
}
function renderAutoReportPack(pack){
 const list=$('autoReportList'),sum=$('autoReportSummary');if(!list||!sum)return;const rows=[...(pack?.rows||[])].sort((a,b)=>{const ma=itemMarket(a.item),mb=itemMarket(b.item);return ma===mb?b.score-a.score:(marketSession(ma).open?-1:marketSession(mb).open?1:ma==='KR'?-1:1)});if(!rows.length){sum.innerHTML='';list.innerHTML='<div class="quality-empty">표시할 자동 리포트가 없습니다. 급등주/V78 후보/관심주 포함 설정을 확인하세요.</div>';return}
 rows.forEach(r=>{r.verdict=pack.restored?{rank:7,label:'분석 보류 · 저장된 참고 리포트',color:'#64748b',cls:'report-hold',action:'현재 시세·위험 재검증 필요'}:reportVerdict(r.item,r.score)});
 const pri=rows.filter(x=>x.verdict?.cls==='report-priority').length,cond=rows.filter(x=>x.verdict?.cls==='report-conditional').length,hold=rows.filter(x=>x.verdict?.cls==='report-hold').length,top=rows[0];sum.innerHTML=`<div><span>리포트 종목</span><b>${rows.length}개</b></div><div><span>종합 1위</span><b>${escapeText(top.item?.name||top.item?.code||'-')} · ${top.score}점</b></div><div><span>우선 검토</span><b>${pri}개</b></div><div><span>조건부/관찰</span><b>${cond}개</b></div><div><span>매수 보류</span><b>${hold}개</b></div>`;
 list.innerHTML=rows.map((r,idx)=>{const x=r.item,f=r.fund||{},n=r.news||{},pc=r.pc||{pros:[],cons:[]},sections=r.sections||[];const m=itemMarket(x),header=idx===0||itemMarket(rows[idx-1].item)!==m?`<h3 class="market-heading">${m==='KR'?'🇰🇷 한국':'🇺🇸 미국'} · ${escapeText(marketSession(m).label)} · ${marketSession(m).open?'현재장 관찰':'참고용'}</h3>`:'';return `${header}<article class="auto-report-card ${r.verdict.cls}" style="border-left:5px solid ${r.verdict.color};overflow-wrap:anywhere;${r.verdict.rank<=2?`box-shadow:0 0 8px ${r.verdict.color}33`:``}"><div class="report-head"><div><h3>${idx+1}. ${escapeText(x.name||x.code)}<small>${escapeText(x.code)} · ${escapeText(x.sector||'기타')} · ${escapeText(sessionForItem(x).label)}</small></h3><div class="report-badges">${reportSourcesHtml(r.sources)}</div></div><div class="report-verdict"><strong style="color:${r.verdict.color};background:#14243a;padding:4px 8px;border-radius:6px">${escapeText(r.verdict.label)}</strong><span>검토 ${r.score}점</span></div></div><div class="report-one-line">${escapeText(r.oneLine)}</div><div class="report-kpis"><div><span>현재가</span><b>${reportNative(x,x.price_krw)}</b></div><div><span>기회점수</span><b>${Number(x.opportunity_score||0).toFixed(0)}점</b></div><div><span>모멘텀</span><b>${Number(x.momentum||0).toFixed(0)}점</b></div><div><span>RVOL (추정 여부 확인)</span><b>${Number(x.rvol||0).toFixed(2)}배</b></div><div><span>손익비</span><b>1:${Number(x.rrr||0).toFixed(2)}</b></div><div><span>당일</span><b>${pct(x.current_day_pct||r.meta?.surge_change_pct||0)}</b></div></div><div class="report-reasons"><div class="pros"><b>✅ 매수 검토 근거</b>${pc.pros.map(v=>`<span>• ${escapeText(v)}</span>`).join('')}</div><div class="cons"><b>⚠️ 보류/위험 근거</b>${pc.cons.map(v=>`<span>• ${escapeText(v)}</span>`).join('')}</div></div><div class="report-plan"><div><span>진입 참고</span><b style="color:#67e8f9;background:#14243a">${reportNative(x,x.entry_krw)}</b></div><div><span>1차 목표</span><b style="color:#fb7185;background:#14243a">${reportNative(x,x.target1_krw)}</b></div><div><span>손절/무효화</span><b style="color:#93c5fd;background:#14243a">${reportNative(x,x.stop1_krw)}</b></div><div><span>수량</span><b>${r.verdict.cls==='report-priority'&&x.qty>0?x.qty+'주':'대기'}</b></div><div><span>행동</span><b>${escapeText(r.verdict.action)}</b></div></div>${reportEvidenceMarkup(x.leader)}<details class="report-detail"><summary style="border-left:4px solid ${r.verdict.color};padding-left:8px">15개 관점 상세 리포트 펼치기</summary><div class="report-15">${sections.map((z,i)=>`<div><b>${i+1}. ${escapeText(z[0])}</b><p>${escapeText(z[1])}</p></div>`).join('')}</div><div class="report-news"><b>📰 자동 수집 최근 이슈</b>${(n.items||[]).slice(0,3).map(v=>`<span>• ${escapeText(v.title)} · ${escapeText(v.quality_label||'')}</span>`).join('')||'<span>최근 뉴스 제목 데이터 없음</span>'}</div><div class="report-source-note">가격: 국내 FDR(네이버)·미국 Yahoo 일봉 · 급등 탐색: 한국 Naver/미국 Yahoo · 실적: Yahoo Finance · 뉴스: 국내 네이버/미국 Yahoo. 자동 리포트는 확인 가능한 데이터만 사용하며 없는 값은 추정하지 않습니다.</div></details></article>`}).join('');list.querySelectorAll('.auto-report-card').forEach((card,i)=>attachPriceChart(card,rows[i]?.item||{}));
}
function restoreAutoReport(){const p=loadJson(AUTO_REPORT_KEY,null);if(p&&Array.isArray(p.rows)&&p.rows.length){p.rows.forEach(r=>{r.verdict={label:'저장된 참고 리포트',cls:'report-conditional',action:'현재 시세·위험 재검증 필요'}});renderAutoReportPack({...p,restored:true});$('autoReportStatus').textContent=`저장된 자동 리포트 ${p.rows.length}개 표시 · ${dateLabel(p.generated_at)} · 최신 분석 후 자동 갱신됩니다.`;return true}return false}
let autoReportQueued=null;
async function reportBuildRow(rec){
 const item={...await reportAnalyzeCandidate(rec)};const [fund,news,leader]=await Promise.all([reportExtra('/api/fundamentals',item),reportExtra('/api/issues',item),reportExtra('/api/leader-item',item)]);item.leader=leader.gates?leader:null;const score=reportScore(item,fund,news),verdict=reportVerdict(item,score),pc=reportProsCons(item,fund,news),sections=report15Sections(item,fund,news,rec.meta);let oneLine=`${verdict.label} · ${verdict.action}.`;if(rec.sources.includes('급등주'))oneLine+=` 당일 급등 후보이므로 현재가 추격보다 ${reportNative(item,item.entry_krw)} 부근 재확인이 우선입니다.`;if(item.hard_block)oneLine+=' 하드 리스크 조건이 있어 신규 진입을 우선 보류합니다.';return{item,fund,news,score,verdict,pc,sections,sources:rec.sources,meta:rec.meta,oneLine}
}
async function generateAutoReport(opts={}){
 // A request that arrives while a report is being built is not dropped; it re-runs once afterwards
 // (e.g. surge radar finishing during the post-analysis report).
 if(autoReportBusy){autoReportQueued={...(autoReportQueued||{}),...opts,skipEnsure:true};return null}autoReportBusy=true;const btn=$('autoReportBtn');if(btn){btn.disabled=true;btn.textContent='리포트 생성 중…'};$('autoReportStatus').textContent='급등주·추천주·관심주를 모으고 실적·뉴스까지 자동 확인 중입니다. 종목 수에 따라 잠시 걸릴 수 있습니다.';
 try{if(!opts.skipEnsure&&$('reportIncludeRecommend')?.checked!==false)await ensureMainAnalysisForReport();await ensureSurgeRowsForReport();const limit=Math.max(4,Math.min(8,Number($('reportCount')?.value||6))),pool=reportCandidatePool(limit);if(!pool.length)throw new Error('리포트 후보가 없습니다. 포함 항목을 확인하세요.');
  // Two candidates at a time: roughly halves wall time without overloading the 1-worker server.
  const rows=[],failed=[];let next=0,done=0;const worker=async()=>{while(next<pool.length){const rec=pool[next++];try{rows.push(await reportBuildRow(rec))}catch(e){failed.push(rec.query);console.warn('auto report item failed',rec.query,e)}done++;$('autoReportStatus').textContent=`자동 리포트 ${done}/${pool.length} 완료 · 실적·뉴스 교차확인 중…`}};
  await Promise.all([worker(),worker()]);
  if(!rows.length)throw new Error(`후보 ${pool.length}개 분석이 모두 실패했습니다${failed.length?` (${failed.slice(0,3).join(', ')})`:''}.`);
  rows.sort((a,b)=>b.score-a.score);const pack={generated_at:new Date().toISOString(),rows};saveJson(AUTO_REPORT_KEY,pack);renderAutoReportPack(pack);$('autoReportStatus').textContent=`✅ 자동 리포트 ${rows.length}개 생성 완료 · 급등주/V78 후보/관심주를 중복 제거해 종합했습니다${failed.length?` · 분석 실패 ${failed.length}개 제외`:''} · ${dateLabel(pack.generated_at)}`;return pack
 }catch(e){$('autoReportStatus').textContent=`자동 리포트 오류: ${e.message}`;return null}finally{autoReportBusy=false;if(btn){btn.disabled=false;btn.textContent='오늘 리포트 자동 생성'}if(autoReportQueued){const q=autoReportQueued;autoReportQueued=null;setTimeout(()=>generateAutoReport(q),150)}}
}
$('autoReportBtn')?.addEventListener('click',()=>generateAutoReport());['reportIncludeSurge','reportIncludeRecommend','reportIncludeWatch','reportCount'].forEach(id=>$(id)?.addEventListener('change',()=>generateAutoReport({skipEnsure:allResults.some(x=>x.ok)})));
if(!restoreAutoReport())$('autoReportList').innerHTML='<div class="quality-empty">최신 분석 후 자동 리포트가 생성됩니다.</div>';

async function liveSearch(){
 const q=$('liveSearchInput').value.trim();if(!q){$('liveSearchStatus').textContent='종목명 또는 종목코드를 입력하세요.';return}
 saveSettings();updateMoneyNote();const btn=$('liveSearchBtn');btn.disabled=true;btn.textContent='분석 중…';$('liveSearchStatus').textContent=`${q} 데이터를 불러오는 중입니다.`;$('liveSearchResult').innerHTML='';
 try{const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();if(pin)headers['X-App-Pin']=pin;const payload={...settingsPayload(),query:q,market_hint:$('liveSearchMarket').value,search_avg_price:Number($('liveSearchAvgPrice').value||0),search_held_qty:Number($('liveSearchHeldQty').value||0)};const res=await fetch('/api/search',{method:'POST',headers,body:JSON.stringify(payload)});const data=await res.json();if(!res.ok||!data.ok)throw new Error(data.error||'검색 분석 실패');setServerSessions(data.sessions);const node=renderCard(data.item);$('liveSearchResult').appendChild(node);const v=beginnerVerdict(data.item);$('liveSearchStatus').textContent=`🔎 직접 검색 분석 · ${data.item.name} (${data.item.code}) · 기회 ${Number(data.item.opportunity_score||0).toFixed(0)}점 · ${v.text} · 자동 단타분류 아님 · ${data.elapsed_sec}초`;}
 catch(e){$('liveSearchStatus').textContent=`검색 오류: ${e.message}`}
 finally{btn.disabled=false;btn.textContent='이 종목 분석'}
}
$('liveSearchBtn').addEventListener('click',liveSearch);$('liveSearchInput').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();liveSearch()}});$('clearHoldingSearch').addEventListener('click',()=>{$('liveSearchAvgPrice').value='';$('liveSearchHeldQty').value='';$('liveSearchAvgPrice').focus()});$('liveSearchMarket').addEventListener('change',()=>{const m=$('liveSearchMarket').value;$('avgPriceUnit').textContent=m==='US'?'미국 $':m==='KR'?'국내 원':'국내 원 / 미국 $';$('liveSearchAvgPrice').placeholder=m==='US'?'예: 120.50 ($)':'선택 입력'});
document.querySelectorAll('[data-trade]').forEach(btn=>btn.addEventListener('click',()=>{$('tradeBudget').value=btn.dataset.trade;saveSettings();updateMoneyNote()}));
['budget','tradeBudget','riskPct'].forEach(id=>$(id).addEventListener('input',()=>{saveSettings();updateMoneyNote()}));
async function analyze(opts={}){saveSettings();const autoReport=opts?.autoReport!==false,btn=$('analyzeBtn');btn.disabled=true;btn.textContent='분석 중…';showInitialLoading();$('status').textContent=allResults.length?'저장 결과를 보여주는 동안 최신 시장·종목을 갱신 중입니다.':'빠른 스마트 분석 중입니다. 처음에는 10~30초 정도 걸릴 수 있습니다.';let data=null;try{const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();if(pin)headers['X-App-Pin']=pin;const res=await fetch('/api/analyze',{method:'POST',headers,body:JSON.stringify(settingsPayload())});data=await res.json();if(!res.ok||!data.ok)throw new Error(data.error||'분석 실패');setServerSessions(data.sessions);annotateRankChanges(data);updateRecommendationHistory(data);renderData(data);saveSnapshot(data);saveRankBaseline(data);setTimeout(()=>window.V78Leader?.refresh(),200);$('status').textContent=`분석 완료 · 정상 ${data.summary.valid}/${data.summary.total}개 · 분석군 ${data.summary.universe_size??data.summary.total}개 · 기준통과 ${data.summary.qualified_buy_count??0} / 실제배정 ${data.summary.buyable_count??0} / 근접 ${data.summary.near_buy_count??0} · ${data.summary.universe_policy||''} · ${data.summary.elapsed_sec}초${data.cache_hit?' · 캐시 사용':''}`;if(autoReport)setTimeout(()=>generateAutoReport({skipEnsure:true}),120);return data}catch(e){showInitialError(e.message);$('status').textContent=`최신 분석 오류: ${e.message}${allResults.length?' · 저장된 결과를 유지합니다.':''}`;return null}finally{btn.disabled=false;btn.textContent='최신 분석'}}
$('verifyStorageBtn')?.addEventListener('click',()=>verifyPersistentStorage(false));
$('analyzeBtn').addEventListener('click',()=>window.V78Workflow?window.V78Workflow.run({force:true}):analyze());$('clearHistoryBtn').addEventListener('click',()=>{localStorage.removeItem(HISTORY_KEY);renderPerformance();renderFeedback();$('status').textContent='추천 사후 성적표 기록을 삭제했습니다.'});$('clearSavedBtn').addEventListener('click',()=>{localStorage.removeItem(SNAPSHOT_KEY);allResults=[];$('cards').innerHTML='';$('topPick').hidden=true;$('noBuyCard').hidden=true;$('status').textContent='저장 결과를 삭제했습니다.'});
async function verifyPersistentStorage(silent=false){
 try{
  const r=await fetch('/api/storage/verify',{method:'POST',headers:baseHeaders(),credentials:'include',cache:'no-store'}),d=await r.json();
  if(d.storage)updateStorageDiagnostics(d.storage);
  if(!r.ok||!d.ok)throw new Error(d.probe?.error||d.probe?.reason||'DB 검증 실패');
  if($('storageDiagnostics'))$('storageDiagnostics').innerHTML+=`<br><small>✅ DB 실제 쓰기→읽기 검증 완료 · ${fmtSyncTime(d.probe?.checked_at)}</small>`;
  if(!silent&&$('portfolioStatus'))$('portfolioStatus').textContent='✅ PostgreSQL 영구저장 실제 검증 완료 · 이후 보유종목은 자동 저장됩니다.';
  return true;
 }catch(e){if(!silent&&$('portfolioStatus'))$('portfolioStatus').textContent=`⚠️ DB 영구저장 검증 실패: ${e.message}`;return false}
}
async function checkConnection(){try{const r=await fetch('/health',{cache:'no-store',credentials:'include'}),d=await r.json();if(!r.ok||!d.ok)throw new Error();setServerSessions(d.sessions);mergeServerHolidays(d.holidays);if(d.storage){updateStorageDiagnostics(d.storage);if(d.storage.durability==='database')setTimeout(()=>verifyPersistentStorage(true),250)}$('onlineState').textContent=`온라인 · ${d.version}`;$('onlineDot').classList.add('ok');$('connectionText').textContent=d.pin_required?'온라인 접속 · PIN 보호 사용 중':'온라인 접속 가능 · 홈 화면 추가 지원'}catch(e){$('onlineState').textContent='서버 연결 안 됨';$('onlineDot').classList.add('bad');updateStorageDiagnostics({durability:'ephemeral-or-unknown',last_error:'서버 상태 확인 실패'})}
}
$('shareBtn').addEventListener('click',async()=>{const d={title:'V82.0.0 매수·매도 및 다음 거래일 관찰판',text:'매수·매도 판단 + 종가 기반 다음 거래일 관찰목록 + 위험기반 수량' ,url:location.href};try{if(navigator.share)await navigator.share(d);else{await navigator.clipboard.writeText(location.href);$('status').textContent='주소를 복사했습니다.'}}catch(e){}});window.addEventListener('beforeinstallprompt',e=>{e.preventDefault();installPrompt=e;$('installBtn').classList.remove('hidden')});$('installBtn').addEventListener('click',async()=>{if(!installPrompt)return;installPrompt.prompt();await installPrompt.userChoice;installPrompt=null;$('installBtn').classList.add('hidden')});document.querySelectorAll('.bottom-nav button').forEach(btn=>btn.addEventListener('click',()=>{if(btn.dataset.action==='held'){portfolioMode='held';renderPortfolio();if(accountConnected)portfolioCloudLoad(false,{force:true});(window.StockScreens?.openSection('portfolioCenter')||$('portfolioCenter')?.scrollIntoView({behavior:'smooth'}));return}const el=$(btn.dataset.scroll);if(el&&!window.StockScreens?.openSection(btn.dataset.scroll))el.scrollIntoView({behavior:'smooth',block:'start'})}));
loadSettings();updateMoneyNote();const restored=restoreSnapshot();checkConnection();setTimeout(()=>window.V78Workflow?window.V78Workflow.run():analyze(),restored?1200:450);if('serviceWorker'in navigator){navigator.serviceWorker.register('/static/sw.js',{updateViaCache:'none'}).then(reg=>reg.update()).catch(()=>{});navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!sessionStorage.getItem('v82-reloaded')){sessionStorage.setItem('v82-reloaded','1');location.reload()}})}

// V78.3 — persistent holdings + watchlist center
const PORTFOLIO_KEY_BASE='v78-portfolio-account-v1'; // stable across app upgrades: never version this key again
const LEGACY_PORTFOLIO_BASES=['v78.6.3-portfolio','v78.6.2-portfolio','v78.6.1-portfolio','v78.6.0-portfolio','v78.5.0-portfolio','v78.4.3-portfolio','v78.4.2-portfolio','v78.4.1-portfolio','v78.4.0-portfolio','v78.3.0-portfolio'];
const LEGACY_PORTFOLIO_KEYS=['v78.6.2-portfolio','v78.6.1-portfolio','v78.6.0-portfolio','v78.5.0-portfolio','v78.4.3-portfolio','v78.4.2-portfolio','v78.4.1-portfolio','v78.4.0-portfolio','v78.3.0-portfolio'];
let portfolioRows=[];
let portfolioSyncTimer=null;
let portfolioMode='held';
let accountConnected=false;
let lastSyncMeta={serverCount:null,localCount:0,updatedAt:null,persistent:null,state:'locked',message:'계정 연결 대기'};
let lastAccountErrorCode='',lastStorageStatus=null;
function currentAccountId(){return String($('accountId')?.value||'').trim().toLowerCase()}
function accountLocalKey(){const id=currentAccountId();return id?`${PORTFOLIO_KEY_BASE}:${id}`:`${PORTFOLIO_KEY_BASE}:locked`}
function pendingKey(){const id=currentAccountId();return id?`${PORTFOLIO_KEY_BASE}:pending:${id}`:`${PORTFOLIO_KEY_BASE}:pending:locked`}
function lastSyncKey(){const id=currentAccountId();return id?`${PORTFOLIO_KEY_BASE}:lastsync:${id}`:`${PORTFOLIO_KEY_BASE}:lastsync:locked`}
function portfolioLoad(){return portfolioRows}
function baseHeaders(){const h={'Content-Type':'application/json'},pin=$('appPin')?.value.trim();if(pin)h['X-App-Pin']=pin;return h}
function portfolioHeaders(){const h=baseHeaders(),id=currentAccountId(),pw=String($('accountPassword')?.value||'');if(id)h['X-Account-ID']=id;if(pw)h['X-Account-Password']=pw;return h}
function setAccountStatus(text,ok=false){if($('accountStatus')){$('accountStatus').textContent=text;$('accountStatus').dataset.ok=ok?'1':'0'}}
function setPending(v){try{if(v)localStorage.setItem(pendingKey(),'1');else localStorage.removeItem(pendingKey())}catch(e){}}
function isPending(){try{return localStorage.getItem(pendingKey())==='1'}catch(e){return false}}
function fmtSyncTime(v){if(!v)return'-';try{return new Date(v).toLocaleString('ko-KR',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})}catch(e){return String(v)}}
function updateStorageDiagnostics(storage){
 lastStorageStatus=storage||lastStorageStatus;const el=$('storageDiagnostics');if(!el)return;const st=lastStorageStatus||{};
 if(st.durability==='database'){el.dataset.state='ok';el.innerHTML=`💾 <b>PostgreSQL 영구저장 연결됨</b> · ${st.database_source||'DATABASE_URL'} · 전용 ${st.database_namespace||'stock_app_state'} 테이블 · 계정/보유종목 자동저장`;}
 else if(st.durability==='persistent-disk'){el.dataset.state='ok';el.innerHTML='💾 <b>Persistent Disk 감지</b> · 계정/보유종목 파일을 영구 디스크에 저장합니다.'}
 else{el.dataset.state='warn';el.innerHTML='⚠️ <b>PostgreSQL 미연결</b> · 서버 파일 임시저장만 사용 중입니다. 주식 전용 PostgreSQL을 연결하고 DATABASE_URL을 설정해야 계정·보유종목·분석 이력이 서버에 영구 저장됩니다. 배포 전 보유/관심종목 백업을 권장합니다.'}
 if(st.last_error){el.dataset.state='warn';el.innerHTML+=`<br><small>DB 오류: ${escapeText(st.last_error)}</small>`}
}
function updateSyncDiagnostics(patch={}){
 lastSyncMeta={...lastSyncMeta,...patch};
 const el=$('syncDiagnostics');if(!el)return;
 const local=portfolioLocalLoad(false).length,server=lastSyncMeta.serverCount;
 const state=!accountConnected?'locked':(lastSyncMeta.state||'warn');
 el.dataset.state=state;
 el.innerHTML=!accountConnected
  ?`🔒 <b>자산 잠김</b> · 개인계정 연결 후 서버 자산을 표시합니다. · 이 기기 보존자료 ${local}개${lastAccountErrorCode==='ACCOUNT_NOT_FOUND'?' · 서버 계정기록 없음':''}`
  :`🔎 <b>동기화 진단</b> · ☁️ 서버 <b>${server==null?'확인 중':server+'개'}</b> · 📱 이 기기 <b>${local}개</b> · ${lastSyncMeta.persistent===true?'💾 영구저장 확인':'⚠️ 영구저장 미확인'} · 마지막 ${fmtSyncTime(lastSyncMeta.updatedAt)}${isPending()?' · ⏳ 업로드 대기':''}`;
}
function updateRecoveryButton(){const b=$('recoverAccountBtn');if(!b)return;const local=portfolioLocalLoad(true).length;b.hidden=!(lastAccountErrorCode==='ACCOUNT_NOT_FOUND'&&local>0);if(!b.hidden)b.textContent=`📱 이 기기 ${local}개 자료로 계정 복구`;}
function portfolioLocalLoad(includeLegacy=false){
 let merged=loadJson(accountLocalKey(),[]); if(!Array.isArray(merged))merged=[];
 const id=currentAccountId();
 // Upgrade-safe migration: old releases stored account data under versioned keys.
 // Read both old global keys and old per-account keys, then copy into one permanent key.
 if(id){for(const base of LEGACY_PORTFOLIO_BASES){const rows=loadJson(`${base}:${id}`,[]);if(Array.isArray(rows)&&rows.length)merged=portfolioMerge(merged,rows)}}
 if(includeLegacy){for(const key of LEGACY_PORTFOLIO_KEYS){const rows=loadJson(key,[]);if(Array.isArray(rows))merged=portfolioMerge(merged,rows)}}
 if(merged.length)saveJson(accountLocalKey(),merged);
 return merged;
}
function portfolioMerge(a,b){
 const out=[],seen=new Map();
 for(const raw of [...(Array.isArray(a)?a:[]),...(Array.isArray(b)?b:[])]){
  if(!raw||typeof raw!=='object')continue;const r={...raw};const code=String(r.code||r.query||'').trim().toUpperCase(),type=r.type==='held'?'held':'watch';const key=`${type}|${code||String(r.id||'').toUpperCase()}`;if(!code&&!r.id)continue;const prev=seen.get(key);
  if(!prev){seen.set(key,r);out.push(r);continue}
  const merged={...prev,...r};
  if(Number(prev.avg)>0&&!Number(r.avg))merged.avg=prev.avg;if(Number(prev.qty)>0&&!Number(r.qty))merged.qty=prev.qty;
  for(const f of ['name','code','instrument_type','exchange','sector','sector_major','source_sector','sector_updated_at']){if(prev[f]&&(!r[f]||String(r[f]).trim()===''||(f==='name'&&(r[f]===r.code||r[f]===r.query))))merged[f]=prev[f]}
  if((!Array.isArray(r.theme_tags)||!r.theme_tags.length)&&Array.isArray(prev.theme_tags))merged.theme_tags=prev.theme_tags;
  const pa=Date.parse(prev.last?.at||0)||0,ra=Date.parse(r.last?.at||0)||0;if(prev.last&&(!r.last||pa>ra))merged.last=prev.last;
  if(prev.accumulate&&!r.accumulate){merged.accumulate=true;merged.daily_amount=prev.daily_amount||r.daily_amount;merged.accum_start=prev.accum_start||r.accum_start;merged.horizon_months=prev.horizon_months||r.horizon_months;merged.target_amount=prev.target_amount||r.target_amount}
  if(prev.added_at&&r.added_at){merged.added_at=(Date.parse(prev.added_at)||Infinity)<=(Date.parse(r.added_at)||Infinity)?prev.added_at:r.added_at}
  const i=out.indexOf(prev);if(i>=0)out[i]=merged;seen.set(key,merged);
 }return out.slice(0,100)
}
async function accountConnect({migrateLegacy=false,auto=false}={}){
 const id=currentAccountId(),pw=String($('accountPassword')?.value||'');lastAccountErrorCode='';updateRecoveryButton();
 // A persistent HttpOnly cookie may authenticate this device even when the password field is empty.
 if(!auto && id.length<6 && pw.length<8){accountConnected=false;renderPortfolio();setAccountStatus('🔒 개인 계정 ID와 비밀번호를 입력하세요.');updateSyncDiagnostics();return false}
 try{
  const r=await fetch('/api/account/status',{headers:portfolioHeaders(),cache:'no-store',credentials:'include'}),d=await r.json();
  if(d.storage)updateStorageDiagnostics(d.storage);
  if(!r.ok||!d.ok){lastAccountErrorCode=d.code||'ACCOUNT_REQUIRED';accountConnected=false;renderPortfolio();updateSyncDiagnostics({state:'locked',message:d.error||'계정 연결 실패'});updateRecoveryButton();const local=portfolioLocalLoad(true).length;
   if(lastAccountErrorCode==='ACCOUNT_NOT_FOUND'){const orphan=Number(d.orphaned_server_rows||0),extra=orphan>0?` 서버에는 자산 ${orphan}개가 남아 있지만 인증기록이 없어 보안상 자동 재등록을 막았습니다. 서버 DB/백업 복구가 필요합니다.`:(local?` 이 기기에 ${local}개 자산자료가 남아 있어 아래 ‘이 기기 자료로 계정 복구’를 사용할 수 있습니다.`:' 이 기기에는 복구자료가 없습니다. 자산이 남아 있는 PC/휴대폰에서 복구하세요.');setAccountStatus(`🔒 서버에서 ${id||'해당'} 계정을 찾지 못했습니다.${extra}`)}
   else if(!auto)setAccountStatus(`🔒 계정 연결 실패: ${d.error||'인증 실패'}`);else setAccountStatus('🔒 자동 로그인 세션을 확인하지 못했습니다. ID·비밀번호로 다시 연결하세요.');return false}
  accountConnected=true;lastAccountErrorCode='';
  if(d.account_id&&d.account_id!==id){$('accountId').value=d.account_id}
  saveSettings();if(pw)saveAccountSecret();updateRecoveryButton();
  setAccountStatus(`🔐 ${d.account_id} 계정 연결됨 · ${d.auth_via==='cookie'?'자동 로그인 세션':'비밀번호 인증'} · 이 계정 자산만 표시`,true);
  await portfolioCloudLoad(migrateLegacy,{force:true});await syncHoldingHistory();if(allResults.some(x=>x.ok)&&$('reportIncludeWatch')?.checked!==false)setTimeout(()=>generateAutoReport({skipEnsure:true}),80);return true;
 }catch(e){
  accountConnected=false;renderPortfolio();updateSyncDiagnostics({state:'locked',message:e.message});updateRecoveryButton();
  if(!auto)setAccountStatus(`🔒 계정 연결 오류: ${e.message}`);else setAccountStatus('🔒 서버 연결/로그인 세션 확인 실패 · ID와 비밀번호로 다시 연결하세요.');
  return false;
 }
}
async function createPrivateAccount(){
 let id=currentAccountId(),pw=String($('accountPassword')?.value||'');
 if(id.length<6||pw.length<8){setAccountStatus('ID는 6자 이상, 비밀번호는 8자 이상으로 만들어주세요.');return}
 try{const r=await fetch('/api/account/register',{method:'POST',headers:baseHeaders(),credentials:'same-origin',body:JSON.stringify({account_id:id,password:pw})}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'계정 생성 실패');$('accountId').value=d.account_id;saveSettings();saveAccountSecret();setAccountStatus(`✅ ${d.account_id} 개인계정을 만들었습니다. 이 기기 자동 로그인도 설정되었습니다.`,true);await accountConnect()}catch(e){setAccountStatus(`계정 생성 실패: ${e.message}`)}
}
async function recoverAccountFromLocal(){
 const id=currentAccountId(),pw=String($('accountPassword')?.value||''),local=portfolioLocalLoad(true);
 if(id.length<6||pw.length<8){setAccountStatus('복구하려면 기존 개인 ID와 사용할 비밀번호를 입력하세요.');return}
 if(!local.length){setAccountStatus('이 기기에 복구할 자산자료가 없습니다. 기존 자료가 보이는 다른 기기에서 복구하세요.');return}
 if(!confirm(`서버의 ${id} 계정기록이 사라진 경우 이 기기의 ${local.length}개 자산자료로 계정을 다시 만들고 서버에 복원합니다. 계속할까요?`))return;
 try{const r=await fetch('/api/account/recover-local',{method:'POST',headers:baseHeaders(),credentials:'include',body:JSON.stringify({account_id:id,password:pw,local_count:local.length})}),d=await r.json();if(d.storage)updateStorageDiagnostics(d.storage);if(!r.ok||!d.ok)throw new Error(d.error||'계정 복구 실패');accountConnected=true;lastAccountErrorCode='';saveSettings();saveAccountSecret();portfolioRows=portfolioMerge(portfolioRows,local);savePortfolioLocalSafe(portfolioRows);renderPortfolio();updateRecoveryButton();const up=await portfolioCloudSave(true,portfolioRows);setAccountStatus(up.verified?`✅ ${id} 계정을 다시 만들고 이 기기 자산 ${portfolioRows.length}개를 서버에 복구했습니다.`:`📱 계정은 복구됐지만 서버 자산 업로드 확인이 필요합니다: ${up.error||''}`,up.verified)}catch(e){setAccountStatus(`계정 복구 실패: ${e.message}`)}
}
function exportPortfolioBackup(){const rows=portfolioLocalLoad(true),id=currentAccountId();if(!rows.length){$('portfolioStatus').textContent='백업할 보유/관심종목이 없습니다.';return}const payload={format:'v78-portfolio-backup-v1',version:'V78.17.0',account_id:id,exported_at:new Date().toISOString(),rows};const blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`stock-portfolio-${id||'backup'}-${new Date().toISOString().slice(0,10)}.json`;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);$('portfolioStatus').textContent=`⬇️ 자산 백업 ${rows.length}개를 저장했습니다. 비밀번호는 백업파일에 포함되지 않습니다.`}
async function importPortfolioBackupFile(file){if(!file)return;try{const d=JSON.parse(await file.text());if(!d||d.format!=='v78-portfolio-backup-v1'||!Array.isArray(d.rows))throw new Error('지원하지 않는 백업파일입니다.');const current=portfolioLocalLoad(true),merged=portfolioMerge(current,d.rows);if(!confirm(`백업 ${d.rows.length}개를 현재 ${currentAccountId()||'기기'} 자료와 병합할까요? 병합 후 ${merged.length}개가 됩니다.`))return;portfolioRows=merged;savePortfolioLocalSafe(merged);setPending(true);renderPortfolio();updateSyncDiagnostics({localCount:merged.length});if(accountConnected){const up=await portfolioCloudSave(true,merged);$('portfolioStatus').textContent=up.verified?`✅ 백업 복원 + 서버 동기화 완료 · ${merged.length}개`:`📱 백업은 기기에 복원됨 · 서버 동기화 재시도 필요`}else $('portfolioStatus').textContent=`📱 백업 ${merged.length}개를 기기에 복원했습니다. 계정 연결 후 서버로 동기화하세요.`}catch(e){$('portfolioStatus').textContent=`백업 복원 실패: ${e.message}`}}
function oldSyncKeyFromSettings(){try{for(const k of [SETTINGS_KEY,'v78.3.0-settings','v78.1.0-settings']){const d=JSON.parse(localStorage.getItem(k)||'{}');if(d&&d.syncKey)return String(d.syncKey).trim()}}catch(e){}return''}
async function importLegacyData(){
 if(!accountConnected){$('portfolioStatus').textContent='🔒 먼저 새 개인계정을 연결하세요.';return}
 if(!confirm('이 기기에 남아 있는 구버전 보유/관심/모으기 자료를 현재 개인계정으로 가져올까요?'))return;
 let merged=portfolioMerge(portfolioRows,portfolioLocalLoad(true));
 const oldSync=oldSyncKeyFromSettings();
 if(oldSync){try{const h=baseHeaders();h['X-Sync-Key']=oldSync;const r=await fetch('/api/portfolio/legacy',{headers:h,cache:'no-store'}),d=await r.json();if(r.ok&&d.ok&&Array.isArray(d.rows))merged=portfolioMerge(merged,d.rows)}catch(e){}}
 portfolioRows=merged;saveJson(accountLocalKey(),merged);setPending(true);renderPortfolio();const up=await portfolioCloudSave(true,merged);$('portfolioStatus').textContent=up.verified?`✅ 기존 자료 가져오기 완료 · 서버 ${merged.length}개 확인`:`📱 기존 자료 ${merged.length}개 보존 · 서버 업로드 재시도 필요`;
}
function portfolioBackupKey(){const id=currentAccountId();return id?`${PORTFOLIO_KEY_BASE}:backup:${id}`:`${PORTFOLIO_KEY_BASE}:backup:locked`}
function savePortfolioLocalSafe(rows){
 try{const key=accountLocalKey(),prev=localStorage.getItem(key);if(prev&&prev!=='[]')localStorage.setItem(portfolioBackupKey(),prev);localStorage.setItem(key,JSON.stringify(rows));return true}catch(e){return false}
}
let portfolioSectorBackfillRunning=false;
async function backfillPortfolioSectors(){
 if(!accountConnected||portfolioSectorBackfillRunning)return;let rows=portfolioLoad(),targets=rows.filter(r=>!r.sector||r.sector==='기타'||!r.code).slice(0,20);if(!targets.length)return;portfolioSectorBackfillRunning=true;let changed=false;
 try{for(const rec of targets){const q=rec.code||rec.query;if(!q)continue;try{const h={},pin=$('appPin').value.trim();if(pin)h['X-App-Pin']=pin;const rr=await fetch(`/api/symbols?q=${encodeURIComponent(q)}&market=${encodeURIComponent(rec.market||'AUTO')}`,{headers:h,cache:'no-store'}),d=await rr.json();if(!rr.ok||!d.ok)continue;const items=Array.isArray(d.items)?d.items:[],z=items.find(x=>String(x.code||'').toUpperCase()===String(q).toUpperCase())||items[0];if(!z)continue;const x=rows.find(r=>r.id===rec.id);if(!x)continue;if(z.name&&(!x.name||x.name===x.code||x.name===x.query))x.name=z.name;if(z.code)x.code=z.code;if(z.type)x.instrument_type=z.type;if(z.exchange)x.exchange=z.exchange;if(z.sector&&z.sector!=='기타')x.sector=z.sector;if(z.sector_major)x.sector_major=z.sector_major;if(z.source_sector)x.source_sector=z.source_sector;if(z.sector)x.sector_updated_at=new Date().toISOString();changed=true}catch(e){}}
  if(changed){portfolioRows=rows;savePortfolioLocalSafe(rows);syncHeldSetting(rows);renderPortfolio();await portfolioCloudSave(true,rows)}
 }finally{portfolioSectorBackfillRunning=false}
}
async function portfolioCloudLoad(migrateLegacy=false,{force=false}={}){
 if(!accountConnected){renderPortfolio();$('portfolioStatus').textContent='🔒 자산 잠김 · 개인계정을 연결하세요.';updateSyncDiagnostics();return}
 const local=portfolioLocalLoad(migrateLegacy),pending=isPending();
 $('portfolioStatus').textContent='☁️ 서버의 최신 보유종목 확인 중…';
 try{
  const r=await fetch('/api/portfolio',{headers:portfolioHeaders(),cache:'no-store',credentials:'same-origin'}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'동기화 실패');
  if(d.storage)updateStorageDiagnostics(d.storage);const server=Array.isArray(d.rows)?d.rows:[];
  // V78.7.2 safety rule: a deploy, empty server response, or stale device must never erase a non-empty portfolio.
  // Merge both copies first. Explicit deletion still goes through portfolioSave(), which writes the resulting list to both sides.
  let next=portfolioMerge(server,local);
  const differs=portfolioRowsSignature(server)!==portfolioRowsSignature(next);
  portfolioRows=next;savePortfolioLocalSafe(next);syncHeldSetting(next);renderPortfolio();
  if(differs){
    setPending(true);const up=await portfolioCloudSave(true,next);if(!up.verified)throw new Error(up.error||'보존자료 서버 업로드 실패');
  }else{setPending(false)}
  const stamp=d.updated_at||new Date().toISOString();try{localStorage.setItem(lastSyncKey(),stamp)}catch(e){}
  updateSyncDiagnostics({serverCount:next.length,localCount:next.length,updatedAt:stamp,persistent:d.persistent,state:d.persistent===false?'warn':'ok'});
  $('portfolioStatus').textContent=next.length?`✅ ${currentAccountId()} · 서버↔이 기기 동기화 정상 · ${next.length}개`:(d.persistent?'☁️ 이 개인계정에는 저장된 종목이 없습니다.':'⚠️ 서버 연결됨 · 영구 디스크 미확인');
  setTimeout(()=>backfillPortfolioSectors(),80);
 }catch(e){
  // Never erase local data on network/auth failure. Keep it hidden if auth is lost.
  updateSyncDiagnostics({state:'warn'});$('portfolioStatus').textContent=`📱 이 기기 자료는 보존됨 · ☁️ 서버 동기화 실패: ${e.message}`;
 }
}
function portfolioRowsSignature(rows){return JSON.stringify((Array.isArray(rows)?rows:[]).map(r=>({id:r.id,type:r.type,query:r.query,market:r.market,avg:Number(r.avg||0),qty:Number(r.qty||0),name:r.name||'',code:r.code||'',instrument_type:r.instrument_type||'',exchange:r.exchange||'',sector:r.sector||'',sector_major:r.sector_major||'',source_sector:r.source_sector||'',theme_tags:Array.isArray(r.theme_tags)?r.theme_tags:[],sector_updated_at:r.sector_updated_at||'',accumulate:!!r.accumulate,daily_amount:Number(r.daily_amount||0),horizon_months:Number(r.horizon_months||0),target_amount:Number(r.target_amount||0)})))}
async function portfolioCloudSave(quiet=false,rowsSnapshot=null){
 if(!accountConnected){if(!quiet)$('portfolioStatus').textContent='📱 기기에는 저장됨 · 🔒 서버 동기화는 개인계정 연결 후 진행됩니다.';return{ok:false,verified:false,error:'ACCOUNT_NOT_CONNECTED'}}
 const snapshot=(Array.isArray(rowsSnapshot)?rowsSnapshot:portfolioRows).slice(0,100),expected=portfolioRowsSignature(snapshot);
 try{
  const r=await fetch('/api/portfolio',{method:'PUT',headers:portfolioHeaders(),credentials:'same-origin',body:JSON.stringify({rows:snapshot})}),d=await r.json();
  if(!r.ok||!d.ok||d.verified!==true)throw new Error(d.error||'서버 저장 재검증 실패');
  const returned=Array.isArray(d.rows)?d.rows:[];if(portfolioRowsSignature(returned)!==expected)throw new Error('서버 저장 결과가 보낸 목록과 일치하지 않습니다.');
  const vr=await fetch('/api/portfolio',{headers:portfolioHeaders(),cache:'no-store',credentials:'same-origin'}),vd=await vr.json();if(!vr.ok||!vd.ok)throw new Error(vd.error||'저장 후 조회 검증 실패');
  if(vd.storage)updateStorageDiagnostics(vd.storage);const verifiedRows=Array.isArray(vd.rows)?vd.rows:[];if(portfolioRowsSignature(verifiedRows)!==expected)throw new Error('저장 후 다시 읽은 목록이 일치하지 않습니다.');
  setPending(false);const stamp=vd.updated_at||d.updated_at||new Date().toISOString();try{localStorage.setItem(lastSyncKey(),stamp)}catch(e){}
  updateSyncDiagnostics({serverCount:verifiedRows.length,localCount:verifiedRows.length,updatedAt:stamp,persistent:vd.persistent,state:vd.persistent===false?'warn':'ok'});
  if(!quiet)$('portfolioStatus').textContent=`✅ 기기+서버 저장 확인 · ${currentAccountId()} · ${verifiedRows.length}개 종목`;
  return{ok:true,verified:true,rows:verifiedRows};
 }catch(e){setPending(true);updateSyncDiagnostics({state:'warn'});if(!quiet)$('portfolioStatus').textContent=`📱 기기 저장 완료 · ☁️ 서버 동기화 실패: ${e.message}`;return{ok:false,verified:false,error:e.message}}
}
async function portfolioSave(rows,{quiet=false}={}){
 const next=(Array.isArray(rows)?rows:[]).slice(0,100),key=accountLocalKey();portfolioRows=next;
 let localOk=false;
 try{localOk=savePortfolioLocalSafe(next);const check=JSON.parse(localStorage.getItem(key)||'[]');localOk=localOk&&portfolioRowsSignature(check)===portfolioRowsSignature(next)}catch(e){localOk=false}
 if(localOk)setPending(true);syncHeldSetting(portfolioRows);renderPortfolio();clearTimeout(portfolioSyncTimer);updateSyncDiagnostics({localCount:next.length});
 if(!localOk){if(!quiet)$('portfolioStatus').textContent='❌ 기기 저장공간에 저장하지 못했습니다. 브라우저 저장공간/시크릿모드를 확인하세요.';return{local:false,cloud:false,verified:false}}
 if(!accountConnected){if(!quiet)$('portfolioStatus').textContent='📱 기기 임시저장 완료 · 서버 저장은 개인계정을 다시 연결하면 자동 동기화됩니다.';return{local:true,cloud:false,verified:false}}
 if(!quiet)$('portfolioStatus').textContent='📱 기기 저장 완료 · ☁️ 서버 저장 검증 중…';
 const cloud=await portfolioCloudSave(quiet,next);return{local:true,cloud:cloud.ok,verified:cloud.verified,error:cloud.error||''}
}
async function syncNow(){
 if(!accountConnected){const ok=await accountConnect({auto:true});if(!ok)return}
 const btn=$('syncNowBtn');if(btn){btn.disabled=true;btn.textContent='동기화 중…'}
 try{if(isPending())await portfolioCloudSave(true,portfolioLocalLoad(false));await portfolioCloudLoad(false,{force:true})}finally{if(btn){btn.disabled=false;btn.textContent='☁️ 지금 동기화'}}
}
function syncHeldSetting(rows){const held=rows.filter(x=>x.type==='held'&&Number(x.avg)>0&&Number(x.qty)>0).map(x=>`${x.code||x.query}:${x.avg}:${x.qty}`).join(', ');if($('held')){$('held').value=held;saveSettings()}}
function portfolioId(q,m,type){return `${type}|${m||'AUTO'}|${String(q).trim().toUpperCase()}`}
function selectedPortfolioMeta(){const i=$('portfolioQuery');return{name:i.dataset.selectedName||'',code:i.dataset.selectedCode||'',instrument_type:i.dataset.selectedType||'',exchange:i.dataset.selectedExchange||'',sector:i.dataset.selectedSector||'',sector_major:i.dataset.selectedSectorMajor||'',source_sector:i.dataset.selectedSourceSector||''}}
async function addPortfolio(type,accumulate=false){
 const input=$('portfolioQuery'),q=input.value.trim(),market=$('portfolioMarket').value,avg=Number($('portfolioAvg').value||0),qty=Number($('portfolioQty').value||0),daily=Number($('portfolioDaily')?.value||0),accumStart=$('portfolioAccumStart')?.value||new Date().toISOString().slice(0,10),horizon=Number($('portfolioHorizon')?.value||24),targetAmount=Number($('portfolioTarget')?.value||0);let meta=selectedPortfolioMeta();
 if(!q){$('portfolioStatus').textContent='종목명 또는 종목코드를 입력하세요.';return}
 if(type==='held'&&!accumulate&&(!avg||!qty)){$('portfolioStatus').textContent='일반 보유 종목은 평단가와 수량을 입력하세요. 매일 적립 중이면 ‘매일 모으기 추가’를 사용하세요.';return}
 if(accumulate&&daily<=0){$('portfolioStatus').textContent='하루 모으기 금액을 입력하세요. 예: 1000원';return}
 // Free-text entry is resolved once more on save so a missed autocomplete click does not store a bad name-only key.
 if(!meta.code){
  try{const h={},pin=$('appPin').value.trim();if(pin)h['X-App-Pin']=pin;const rr=await fetch(`/api/symbols?q=${encodeURIComponent(q)}&market=${encodeURIComponent(market||'AUTO')}`,{headers:h,cache:'no-store'}),dd=await rr.json();if(rr.ok&&dd.ok&&Array.isArray(dd.items)&&dd.items.length){const z=dd.items[0];meta={name:z.name||'',code:z.code||'',instrument_type:z.type||'',exchange:z.exchange||'',sector:z.sector||'',sector_major:z.sector_major||'',source_sector:z.source_sector||''}}}catch(e){}
 }
 const query=meta.code||q;const resolvedMarket=(meta.instrument_type==='ETF'&&market!=='US')?'ETF':(market==='AUTO'?(meta.code&&/^\d{4}[0-9A-Z]\d$|^\d{4}[0-9A-Z][KLMN]$/.test(String(meta.code).toUpperCase())?'KR':'AUTO'):market);let rows=portfolioLoad(),id=portfolioId(query,resolvedMarket,type),old=rows.find(x=>x.id===id);
 const rec={id,type,query,market:resolvedMarket,avg:type==='held'?avg:0,qty:type==='held'?qty:0,name:meta.name||old?.name||'',code:meta.code||old?.code||query,instrument_type:meta.instrument_type||old?.instrument_type||'',exchange:meta.exchange||old?.exchange||'',sector:meta.sector||old?.sector||'',sector_major:meta.sector_major||old?.sector_major||'',source_sector:meta.source_sector||old?.source_sector||'',theme_tags:old?.theme_tags||[],sector_updated_at:old?.sector_updated_at||'',accumulate:type==='held'?(accumulate||old?.accumulate||false):false,daily_amount:type==='held'?(accumulate?daily:(old?.daily_amount||0)):0,accum_start:type==='held'?(accumulate?accumStart:(old?.accum_start||'')):'',horizon_months:type==='held'?(accumulate?horizon:(old?.horizon_months||24)):0,target_amount:type==='held'?(accumulate?targetAmount:(old?.target_amount||0)):0,added_at:old?.added_at||new Date().toISOString(),last:old?.last||null};
 rows=rows.filter(x=>x.id!==id);rows.unshift(rec);const result=await portfolioSave(rows);input.value='';if($('portfolioSuggestions')){$('portfolioSuggestions').hidden=true;$('portfolioSuggestions').innerHTML=''}['selectedName','selectedCode','selectedType','selectedExchange','selectedSector','selectedSectorMajor','selectedSourceSector'].forEach(k=>delete input.dataset[k]);if(type==='watch'){$('portfolioAvg').value='';$('portfolioQty').value=''}
 if(result.local&&result.verified)$('portfolioStatus').textContent=`✅ ${rec.name||q} · 기기+서버 저장 확인 완료 · 섹터/시세 자동 확인 중…`;else if(result.local)$('portfolioStatus').textContent=`📱 ${rec.name||q} · 기기 저장 완료${accountConnected?' · 서버 동기화 재시도 필요':' · 계정 연결 후 서버 동기화'} · 섹터 확인 중…`;else{$('portfolioStatus').textContent=`❌ ${rec.name||q} 저장 실패 · 브라우저 저장공간을 확인하세요.`;return}
 // Do not make users press latest-analysis just to get their own holding sector. Enrich in the background.
 setTimeout(async()=>{const it=await analyzePortfolioRow(rec,true);if(it){renderPortfolio();$('portfolioStatus').textContent=`✅ ${it.name||rec.name||q} 저장 · 🏷 ${it.sector||'섹터 확인 필요'} · 최신분석 반영`;if(type==='watch'&&allResults.some(x=>x.ok))setTimeout(()=>generateAutoReport({skipEnsure:true}),60)}},20);
}
async function analyzePortfolioRow(rec,quiet=false){
 const ownerAtStart=currentAccountId();const headers={'Content-Type':'application/json'},pin=$('appPin').value.trim();if(pin)headers['X-App-Pin']=pin;const payload={...settingsPayload(),query:rec.code||rec.query,market_hint:rec.market||'AUTO',search_avg_price:rec.type==='held'?Number(rec.avg||0):0,search_held_qty:rec.type==='held'?Number(rec.qty||0):0};
 try{const res=await fetch('/api/search',{method:'POST',headers,body:JSON.stringify(payload)}),data=await res.json();if(!res.ok||!data.ok)throw new Error(data.error||'분석 실패');if(data.item?.ok){try{const l=await reportExtra('/api/leader-item',data.item);data.item.leader=l?.gates?l:null}catch(e){data.item.leader=null}}if(!accountConnected||currentAccountId()!==ownerAtStart)return null;const rows=portfolioLoad(),x=rows.find(z=>z.id===rec.id);if(x){const it=data.item||{};if(x.name&&(!it.name||it.name===it.code||it.name===x.code))it.name=x.name;if((!x.name||x.name===x.code||x.name===x.query)&&it.name&&it.name!==it.code)x.name=it.name;if(it.code)x.code=it.code;if(it.sector)x.sector=it.sector;if(it.sector_major)x.sector_major=it.sector_major;if(it.source_sector)x.source_sector=it.source_sector;if(Array.isArray(it.theme_tags))x.theme_tags=it.theme_tags.slice(0,6);x.sector_updated_at=new Date().toISOString();x.last={item:it,at:data.generated_at||new Date().toISOString()};recordHoldingHistory(x);portfolioRows=rows;savePortfolioLocalSafe(rows);portfolioCloudSave(true,rows)}return data.item}catch(e){if(!quiet)$('portfolioStatus').textContent=`${rec.name||rec.query} 분석 오류: ${e.message}`;return null}
}
// V78.16.0: US averages are entered in USD. Convert with the FX implied by the latest analysis
// (price_krw / price_native) so the account summary no longer adds dollars to won.
function rowIsUS(r,it){return String(r?.market||'').toUpperCase()==='US'||it?.category==='US'||it?.market==='US'}
function avgKrw(r,it){const av=Number(r?.avg||0);if(!av)return 0;if(!rowIsUS(r,it))return av;const pn=Number(it?.price_native||0),pk=Number(it?.price_krw||0);if(!(pn>0&&pk>0))return 0;if(av>=pn*20)return av;return av*(pk/pn)}
function avgLabel(r,it){const av=Number(r?.avg||0);if(!av)return'-';return rowIsUS(r,it)&&!(Number(it?.price_native||0)>0&&av>=Number(it.price_native)*20)?`$${Number(av).toLocaleString('en-US',{maximumFractionDigits:2})}`:`${fmt(av)}원`}
// Holding review is not an order signal. Saved prices are reference-only.
function holdingReview(row,now=Date.now()){
 const x=row?.last?.item,qty=Number(row?.qty),avg=Number(row?.avg),px=Number(x?.price_krw),stop=Number(x?.stop1_krw),target=Number(x?.target1_krw);
 const result=(rank,label,color,reason)=>({rank,label,color,reason});
 const hold=reason=>result(7,'판단 보류','#64748b',reason);
 if(row?.type!=='held'||!x?.ok||![qty,avg,px,stop,target].every(v=>Number.isFinite(v)&&v>0)||stop>=target)return hold('평단·수량·가격·위험 기준 확인 필요');
 const age=now-Date.parse(row.last.at);
 if(!Number.isFinite(age)||age<0||age>180000)return hold('저장 분석 갱신 필요');
 const l=x.leader,m=l?.metrics||{},qa=now-Date.parse(m.quote_time),la=now-Date.parse(l?.evaluated_at);
 if(!sessionForItem(x).open||sessionForItem(x).calendar_covered===false||!Number.isFinite(qa)||qa<0||qa>180000||!Number.isFinite(la)||la<0||la>180000||!['bars','fresh_daily','live_quote','quote_price','quote_alignment'].every(k=>l?.gates?.some(g=>g.key===k&&g.status==='PASS')))return hold('정규장 원본 시세 재검증 필요');
 const native=Number(x.price_native),quote=Number(m.quote_price);
 if(!Number.isFinite(native)||native<=0||!Number.isFinite(quote)||quote<=0||Math.abs(quote/native-1)>.005)return hold('원본 시세와 분석 가격 불일치');
 const live=px*quote/native;
 if(live<=stop)return result(1,'손절 기준 도달 · 위험 검토','#2563eb','검증 시세가 손절 참고 기준 이하');
 if(x.hard_block||l.state==='excluded')return result(2,'비중 축소 검토','#c2410c','위험 또는 제외 조건 발생');
 if(live>=target)return result(3,'일부 이익 실현 검토','#b91c1c','검증 시세가 1차 목표 참고 기준 이상');
 if(l.state==='review'&&l.gates.every(g=>g.status==='PASS'))return result(4,'보유 유지 · 추가 진입 별도 검토','#15803d','신규 진입은 계좌 위험한도 별도 확인');
 return result(5,'보유 관찰','#0e7490','목표·손절 기준 사이, 추가 조건 확인');
}
function holdingRiskMetrics(row,total,now=Date.now()){
 const d=holdingReview(row,now),x=row?.last?.item;
 if(d.rank===7)return null;
 const qty=Number(row.qty),live=Number(x.price_krw)*Number(x.leader.metrics.quote_price)/Number(x.price_native),stop=Number(x.stop1_krw),target=Number(x.target1_krw);
 const value=qty*live;
 return {live,stop,target,qty,value,risk:Math.max(0,live-stop)*qty,downside:Math.max(0,live-stop)/live*100,weight:Number.isFinite(total)&&total>=value?value/total*100:null};
}
function holdingSaleScenario(qty,percent){
 if(!Number.isFinite(qty)||qty<=0||!Number.isFinite(percent)||percent<0||percent>100)return null;
 return Math.min(qty,Math.floor(qty*percent/100));
}
// Account-scoped local observation history; never represents executed trades.
function holdingHistoryUpdate(history,row,now=Date.now()){
 const m=holdingRiskMetrics(row,NaN,now),d=holdingReview(row,now),x=row?.last?.item;
 const old=Array.isArray(history)?history:[];
 if(!m||!row.id||!x.code)return old;
 const quoteAt=x.leader.metrics.quote_time,ts=Date.parse(quoteAt),native=Number(x.leader.metrics.quote_price),fx=m.live/native;
 const key=String(x.market||row.market)+'|'+String(x.code)+'|'+String(row.id);
 const id=key+'|'+quoteAt;
 if(old.some(z=>z.id===id))return old;
 const updated=old.map(z=>{
 if(z.key!==key||!(ts>Date.parse(z.quoteAt))||!(ts>Date.parse(z.lastObservedAt||z.quoteAt))||!(z.native>0))return z;
 const ret=(native/z.native-1)*100;
 const hit=z.hit||(native<=z.stopNative?'stop':native>=z.targetNative?'target':null);
 return {...z,lastObservedAt:quoteAt,lastNative:native,returnPct:ret,hit,hitAt:z.hitAt||(hit?quoteAt:null)};
 });
 return [{id,key,quoteAt,rank:d.rank,label:d.label,native,stopNative:m.stop/fx,targetNative:m.target/fx,qty:m.qty,lastObservedAt:quoteAt,lastNative:native,returnPct:null,hit:null,hitAt:null},...updated].slice(0,500);
}
function holdingHistoryKey(){return accountLocalKey()+':holding-review-v1'}
let holdingHistorySyncStatus='기기 기록 · 서버 확인 전';
let holdingHistorySyncQueue=Promise.resolve();
function syncHoldingHistory(){
 const account=currentAccountId(),key=holdingHistoryKey();
 if(!accountConnected||!account)return Promise.resolve();
 holdingHistorySyncQueue=holdingHistorySyncQueue.catch(()=>{}).then(async()=>{
 if(!accountConnected||currentAccountId()!==account)return;
 try{
 const local=loadJson(key,[]),r=await fetch('/api/holding-history',{method:'POST',headers:portfolioHeaders(),credentials:'same-origin',body:JSON.stringify({rows:Array.isArray(local)?local.slice(0,500):[]})}),d=await r.json();
 if(!r.ok||!d.ok||!Array.isArray(d.rows))throw Error('history sync failed');
 if(!accountConnected||currentAccountId()!==account)return;
 const latest=loadJson(key,[]),merged=new Map(d.rows.map(z=>[z.id,z]));
 for(const z of Array.isArray(latest)?latest:[]){const prev=merged.get(z.id);if(!prev||Date.parse(z.lastObservedAt)>Date.parse(prev.lastObservedAt))merged.set(z.id,z)}
 saveJson(key,[...merged.values()].sort((a,b)=>Date.parse(b.quoteAt)-Date.parse(a.quoteAt)).slice(0,500));
 holdingHistorySyncStatus=d.persistent?'서버 저장 확인 · 영구 저장소':'서버 저장 확인 · 영구성 미확인';
 }catch(e){holdingHistorySyncStatus='서버 동기화 실패 · 기기 기록 유지'}
 if(accountConnected&&currentAccountId()===account)renderPortfolio();
 });
 return holdingHistorySyncQueue;
}
function holdingHistoryStats(rows,days,now=Date.now()){
 const selected=rows.filter(z=>{const t=Date.parse(z.quoteAt);return Number.isFinite(t)&&t<=now&&t>=now-days*86400000});
 const observed=selected.filter(z=>z.returnPct!=null&&Number.isFinite(z.returnPct));
 return {count:selected.length,observed:observed.length,avg:observed.length?observed.reduce((a,z)=>a+z.returnPct,0)/observed.length:null,target:selected.filter(z=>z.hit==='target').length,stop:selected.filter(z=>z.hit==='stop').length};
}
function holdingStatsChart(z){
 if(!z.count)return '<small>관측 기록 없음</small>';
 const counts=[z.target,z.stop,Math.max(0,z.count-z.target-z.stop)],colors=['#b91c1c','#2563eb','#94a3b8'];
 let x=0;
 return '<svg viewBox="0 0 300 24" width="100%" role="img" aria-label="목표 '+counts[0]+'건 손절 '+counts[1]+'건 미관측 '+counts[2]+'건">'+counts.map((n,i)=>{const w=n/z.count*300,part='<rect x="'+x+'" y="3" width="'+w+'" height="18" fill="'+colors[i]+'"/>';x+=w;return part}).join('')+'</svg><small>빨강 목표 · 파랑 손절 · 회색 기준 도달 미관측</small>';
}
function holdingStatsMarkup(rows){
 const line=(label,z)=>'<div>'+label+' · '+z.count+'건 / 후속 관측 '+z.observed+'건 · 평균 '+(z.avg==null?'미관측':pct(z.avg))+' · 목표 '+z.target+' / 손절 '+z.stop+'</div>';
 return '<details><summary>기간·판단 유형별 관측 통계</summary>'+[7,30,90].map(d=>line(d+'일',holdingHistoryStats(rows,d))+holdingStatsChart(holdingHistoryStats(rows,d))).join('')+[1,2,3,4,5].map((rank,i)=>line(['손절 검토','축소 검토','이익 실현 검토','유지 검토','보유 관찰'][i]+' (90일)',holdingHistoryStats(rows.filter(z=>z.rank===rank),90))).join('')+'<small>관측기간이 서로 다른 단순 평균 · 실제 체결 수익률이나 승률 아님</small></details>';
}
function recordHoldingHistory(row){
 if(!accountConnected||!currentAccountId()||row.type!=='held')return;
 try{const key=holdingHistoryKey(),old=loadJson(key,[]),next=holdingHistoryUpdate(old,row);if(next!==old){saveJson(key,next);syncHoldingHistory()}}catch(e){console.warn('Holding observation history unavailable')}
}
function holdingHistoryMarkup(row){
 if(!accountConnected||!currentAccountId())return '';
 const x=row.last?.item,key=String(x?.market||row.market)+'|'+String(x?.code||row.code)+'|'+String(row.id);
 const history=loadJson(holdingHistoryKey(),[]);
 const all=(Array.isArray(history)?history:[]).filter(z=>z.key===key),rows=all.slice(0,10);
 return '<small>'+escapeText(holdingHistorySyncStatus)+'</small>'+holdingStatsMarkup(all)+'<details><summary>판단 이력 · 최근 '+rows.length+'건</summary><small>계정별 클라이언트 시세 관측 기록. 실제 매도 체결 아님. 관측 사이 가격 도달 여부는 미확인.</small>'+rows.map(z=>'<div style="border-bottom:1px solid #94a3b8;padding:8px 0;overflow-wrap:anywhere"><b>'+escapeText(z.label)+'</b> · '+escapeText(dateLabel(z.quoteAt))+'<br>판단 당시 '+escapeText(String(z.native))+' · 이후 관측 수익률 <b style="color:'+pnlColor(z.returnPct)+'">'+(z.returnPct==null?'미관측':pct(z.returnPct))+'</b> · '+(z.hit==='stop'?'손절 기준 관측':z.hit==='target'?'목표 기준 관측':'기준 도달 미관측')+'</div>').join('')+'</details>';
}
function holdingReviewMarkup(row,total){
 const d=holdingReview(row),m=holdingRiskMetrics(row,total);
 const details=m?'<div class="portfolio-kpis"><span>검증 시세 평가액<b>'+fmt(Math.round(m.value))+'원</b></span><span>손절까지 추가 위험액<b>'+fmt(Math.round(m.risk))+'원</b></span><span>손절까지 하락폭<b>'+m.downside.toFixed(2)+'%</b></span><span>검증 평가액 내 비중<b>'+(m.weight===null?'미확인':m.weight.toFixed(1)+'%')+'</b></span></div><small>손절가 체결 가정 · 갭·수수료 제외 · 이미 기준 이하인 경우 추가 위험액 0은 손실 제한 보장이 아님</small>'+holdingRangeMarkup(m)+'<details><summary>일부 매도 수량 가정 (추천 아님)</summary><div class="portfolio-kpis">'+[25,50,75,100].map(p=>'<span>'+p+'% 가정<b>'+holdingSaleScenario(m.qty,p)+'주</b></span>').join('')+'</div><small>정수 주식 기준 내림 · 실제 주문 없음</small></details>':'';
 return '<div style="border-left:5px solid '+d.color+';background:#14243a;color:#e7effa;padding:10px;border-radius:8px;margin:8px 0;overflow-wrap:anywhere"><strong style="color:'+d.color+'">'+escapeText(d.label)+'</strong><div>'+escapeText(d.reason)+'</div><small>참고용 위험 검토 · 자동 주문 없음</small>'+details+'</div>';
}
function holdingRangeMarkup(m){
 const lo=Math.min(m.live,m.stop),hi=Math.max(m.live,m.target);
 if(!(hi>lo))return '';
 const pos=v=>20+280*(v-lo)/(hi-lo);
 return '<svg viewBox="0 0 320 100" width="100%" role="img" aria-label="검증 시세와 손절 목표 참고 가격 구간"><line x1="20" x2="300" y1="50" y2="50" stroke="#94a3b8" stroke-width="2"/>'+[['손절',m.stop,'#2563eb',22],['현재',m.live,'#0e7490',80],['목표',m.target,'#b91c1c',35]].map(([label,v,c,y])=>'<circle cx="'+pos(v)+'" cy="50" r="5" fill="'+c+'"/><text x="'+Math.max(24,Math.min(296,pos(v)))+'" y="'+y+'" fill="'+c+'" font-size="11" text-anchor="middle">'+label+'</text>').join('')+'</svg>';
}
function portfolioAction(item,type){if(!item)return['분석 필요','최신 분석을 실행하세요.'];if(type==='held'&&item.held_action)return[item.held_action.action,item.held_action.reason];const v=beginnerVerdict(item);return[v.text,(v.why||[]).join(' · ')]}
function renderPortfolio(){
 window.renderTradeDecision?.();
 const rows=portfolioLoad(),list=$('portfolioList'),sectorBox=$('portfolioSectorSummary');if(!list)return;
 if(!accountConnected){$('portfolioSummary').innerHTML='🔒 자산 잠김 · 개인계정을 연결하면 내 보유종목을 표시합니다.';if(sectorBox)sectorBox.textContent='🔒 내 종목 섹터도 계정 연결 후 표시됩니다.';list.innerHTML='<div class="portfolio-locked">🔒 현재 자산목록은 숨겨져 있습니다.<br>개인계정을 연결하면 서버에서 최신 보유종목을 자동으로 불러옵니다.</div>';updateSyncDiagnostics();return}
 const shown=rows.filter(x=>x.type===portfolioMode);$('portfolioTabHeld').className=portfolioMode==='held'?'primary':'ghost';$('portfolioTabWatch').className=portfolioMode==='watch'?'primary':'ghost';const held=rows.filter(x=>x.type==='held'),watch=rows.filter(x=>x.type==='watch');let value=0,cost=0;
 let unpriced=0;held.forEach(r=>{const it=r.last?.item;if(Number(r.qty)>0){const px=Number(it?.price_krw||0),av=avgKrw(r,it);if(px&&av){value+=px*Number(r.qty||0);cost+=av*Number(r.qty||0)}else if(Number(r.avg||0))unpriced++}});const verifiedTotal=held.reduce((sum,r)=>sum+(holdingRiskMetrics(r,NaN)?.value||0),0);const pnl=value-cost,acc=held.filter(r=>r.accumulate);$('portfolioSummary').innerHTML=`보유 <b>${held.length}종목</b> · 🌱 매일모으기 <b>${acc.length}종목</b> · 관심 <b>${watch.length}종목</b>${cost?` · 입력원금 ${fmt(Math.round(cost))}원 · 현재평가 ${fmt(Math.round(value))}원 · 평가손익 <b style="color:${pnlColor(pnl)};background:#14243a;border-radius:4px">${pnl>=0?'+':''}${fmt(Math.round(pnl))}원</b> (${pct(pnl/cost*100)})`:''}${unpriced?` · <small>시세 미확인 ${unpriced}종목 제외</small>`:''}`;
 // My holdings sector allocation is derived from each saved holding's latest canonical analysis.
 if(sectorBox){const groups={},unknown=[];held.forEach(r=>{const it=r.last?.item||{},sec=r.sector||it.sector||'';if(!sec||sec==='기타'){unknown.push(r.name||it.name||r.code||r.query);return}const px=Number(it.price_krw||avgKrw(r,it)||0),v=px*Number(r.qty||0);const g=groups[sec]||(groups[sec]={count:0,value:0});g.count++;g.value+=v});const entries=Object.entries(groups).sort((a,b)=>b[1].value-a[1].value||b[1].count-a[1].count),tot=entries.reduce((a,[,g])=>a+g.value,0);sectorBox.innerHTML=entries.length?`🏷 <b>내 종목 섹터</b> · ${entries.slice(0,5).map(([sec,g])=>`${escapeText(sec)} <b>${tot&&g.value?`${(g.value/tot*100).toFixed(1)}%`:g.count+'종목'}</b>`).join(' · ')}${unknown.length?`<br><small>⚠️ 미분류 ${unknown.length}종목 (${escapeText(unknown.slice(0,3).join(' · '))}) · 전체 최신분석을 누르면 자동 재분류합니다.</small>`:''}`:`🏷 내 종목 섹터 · ${held.length?'아직 분류 데이터가 없습니다. 전체 최신분석을 눌러 자동 분류하세요.':'보유종목을 추가하면 섹터 비중을 표시합니다.'}`}
 if(!shown.length){list.innerHTML=`<div class="portfolio-empty">${portfolioMode==='held'?'보유/모으기 종목':'관심 종목'}을 위에서 추가하세요.</div>`;return}
 list.innerHTML=shown.map(r=>{const x=r.last?.item,[action,reason]=portfolioAction(x,r.type),pnlPct=x?.held_action?.pnl_pct,price=x?.price_krw,entry=x?.entry_krw,target=x?.target1_krw,stop=x?.stop1_krw,name=r.name||x?.name||r.query,code=r.code||x?.code||r.query,sector=r.sector||x?.sector||'',major=r.sector_major||x?.sector_major||'',sourceSector=r.source_sector||x?.source_sector||'',tags=(Array.isArray(r.theme_tags)&&r.theme_tags.length?r.theme_tags:(x?.theme_tags||[])).slice(0,4);let accum='';
  if(r.accumulate){const daily=Number(r.daily_amount||0),monthly=daily*20,h=Number(r.horizon_months||24),principal=monthly*h,targetAmt=Number(r.target_amount||0),scens=[-10,0,4,8,15].map(a=>{const mr=(a/100)/12;let bal=0;for(let i=0;i<h;i++)bal=bal*(1+mr)+monthly;return{a,value:Math.round(bal),profit:Math.round(bal-principal)}});const it=r.last?.item,dq=Number(it?.data_quality?.score||it?.data_quality_score||0),vs=Number(it?.backtest?.validation_score||0),rsi=Number(it?.rsi||50),mdd=Number(it?.backtest?.max_drawdown_pct||0);let fit='분석 필요',why='최신분석 후 장기 적합도를 평가합니다.';if(it){const score=Math.max(0,Math.min(100,Math.round(dq*.35+vs*.35+Math.max(0,100-Math.abs(rsi-55)*1.5)*.15+Math.max(0,100-mdd*3)*.15)));fit=score>=75?'🟢 장기 모으기 우수':score>=60?'🟡 분할 모으기 적합':'🟠 비중 작게·재검토';why=`장기 적합도 ${score}점 · 데이터 ${dq.toFixed(0)} · 검증 ${vs.toFixed(0)} · RSI ${rsi.toFixed(0)} · MDD ${mdd.toFixed(1)}%`;}accum=`<div class="accum-plan">🌱 <b>매일 ${fmt(daily)}원 모으기</b> · 월 약 ${fmt(monthly)}원(20거래일 가정) · 시작 ${escapeText(r.accum_start||'-')}<br><b>${fit}</b> · 평가기간 ${h}개월 · 예상 투입원금 ${fmt(principal)}원${targetAmt?` · 목표 ${fmt(targetAmt)}원`:''}<br>${escapeText(why)}<div class="accum-scenario-grid">${scens.map(z=>`<span>연 ${z.a>0?'+':''}${z.a}% 가정<b>${fmt(z.value)}원</b><small>${z.profit>=0?'+':''}${fmt(z.profit)}원</small></span>`).join('')}</div><small>가정수익률 시나리오이며 실제 수익을 보장하지 않습니다. 평가기간마다 계속 보유할지 재검토합니다.</small></div>`}
  const sectorLine=`<div class="portfolio-sector-line"><span class="sector-chip">🏷 ${escapeText(sector||'섹터 확인 필요')}${major&&major!==sector?` · ${escapeText(major)}`:''}</span>${sourceSector&&sourceSector!==sector?`<span class="sector-source-chip">원본업종 ${escapeText(sourceSector)}</span>`:''}${tags.length?`<span class="sector-source-chip">${tags.map(t=>escapeText(t)).join(' · ')}</span>`:''}</div>`;
  return `<div class="portfolio-item"><div class="portfolio-head"><b>${escapeText(name)} <small>${escapeText(code)}</small>${r.accumulate?'<span class="accum-badge">매일 모으기</span>':''}</b><div><button type="button" data-prefresh="${escapeText(r.id)}">최신분석</button><button type="button" data-pedit="${escapeText(r.id)}">수정</button><button type="button" data-premove="${escapeText(r.id)}">삭제</button></div></div>${sectorLine}${r.type==='held'?holdingReviewMarkup(r,verifiedTotal)+holdingHistoryMarkup(r):''}<div class="portfolio-action" style="${priceRoleStyle('neutral')}">저장 분석 참고: ${escapeText(action)}</div><div class="portfolio-kpis"><span>현재가<b>${price?fmt(price)+'원':'-'}</b></span>${r.type==='held'?`<span>내 평단<b>${avgLabel(r,x)} · ${r.qty||0}주</b></span><span>평가손익<b style="color:${pnlColor(pnlPct)};background:#14243a;border-radius:4px">${pnlPct==null?'-':pct(pnlPct)}</b></span>`:`<span>기회점수<b>${x?Number(x.opportunity_score||0).toFixed(0)+'점':'-'}</b></span>`}<span>매수 참고<b style="${priceRoleStyle('entry')}">${entry?fmt(entry)+'원':'-'}</b></span><span>매도/목표 참고<b style="${priceRoleStyle('target')}">${target?fmt(target)+'원':'-'}</b></span><span>위험/손절<b style="${priceRoleStyle('stop')}">${stop?fmt(stop)+'원':'-'}</b></span></div>${accum}<div class="portfolio-reason">${escapeText(reason||'')} ${r.last?.at?`· 갱신 ${escapeText(dateLabel(r.last.at))}`:''}</div></div>`
 }).join('');
 list.querySelectorAll('[data-premove]').forEach(b=>b.onclick=async()=>{await portfolioSave(portfolioLoad().filter(x=>x.id!==b.dataset.premove))});
 list.querySelectorAll('[data-pedit]').forEach(b=>b.onclick=()=>{const r=portfolioLoad().find(x=>x.id===b.dataset.pedit);if(!r)return;const i=$('portfolioQuery');i.value=r.code||r.query;i.dataset.selectedName=r.name||'';i.dataset.selectedCode=r.code||r.query;i.dataset.selectedType=r.instrument_type||'';i.dataset.selectedExchange=r.exchange||'';i.dataset.selectedSector=r.sector||'';i.dataset.selectedSectorMajor=r.sector_major||'';i.dataset.selectedSourceSector=r.source_sector||'';$('portfolioMarket').value=r.market;$('portfolioAvg').value=r.avg||'';$('portfolioQty').value=r.qty||'';if($('portfolioDaily'))$('portfolioDaily').value=r.daily_amount||'';if($('portfolioAccumStart'))$('portfolioAccumStart').value=r.accum_start||'';if($('portfolioHorizon'))$('portfolioHorizon').value=String(r.horizon_months||24);if($('portfolioTarget'))$('portfolioTarget').value=r.target_amount||'';$('portfolioStatus').textContent='값을 수정한 뒤 저장하면 종목정보·섹터도 다시 확인합니다.';(window.StockScreens?.openSection('portfolioCenter')||$('portfolioCenter').scrollIntoView({behavior:'smooth'}))});
 list.querySelectorAll('[data-prefresh]').forEach(b=>b.onclick=async()=>{const r=portfolioLoad().find(x=>x.id===b.dataset.prefresh);b.disabled=true;b.textContent='분석중…';await analyzePortfolioRow(r);b.disabled=false;renderPortfolio()})
}
async function refreshPortfolio(){const rows=portfolioLoad();if(!rows.length){$('portfolioStatus').textContent='저장된 종목이 없습니다.';return}const btn=$('portfolioRefresh');btn.disabled=true;for(let i=0;i<rows.length;i++){$('portfolioStatus').textContent=`전체 최신분석 ${i+1}/${rows.length} · ${rows[i].query}`;await analyzePortfolioRow(rows[i],true)}btn.disabled=false;$('portfolioStatus').textContent=`${rows.length}개 종목 최신분석 완료`;renderPortfolio()}
$('addHoldingBtn').addEventListener('click',()=>addPortfolio('held',false));$('addAccumBtn').addEventListener('click',()=>addPortfolio('held',true));$('addWatchBtn').addEventListener('click',()=>addPortfolio('watch'));$('portfolioTabHeld').addEventListener('click',()=>{portfolioMode='held';renderPortfolio()});$('portfolioTabWatch').addEventListener('click',()=>{portfolioMode='watch';renderPortfolio()});$('portfolioRefresh').addEventListener('click',refreshPortfolio);
async function changeAccountId(){
 if(!accountConnected){setAccountStatus('🔒 먼저 현재 개인계정에 연결하세요.');return}
 const oldId=currentAccountId(),next=String(prompt('새 개인 ID를 입력하세요.\n(6자 이상, 영문/숫자/-/_/.)',oldId)||'').trim().toLowerCase();
 if(!next||next===oldId)return;
 if(next.length<6){setAccountStatus('새 개인 ID는 6자 이상이어야 합니다.');return}
 if(!confirm(`${oldId} → ${next} 로 변경할까요?\n보유·관심·모으기 자료는 그대로 이전됩니다.`))return;
 try{const oldKey=accountLocalKey(),local=loadJson(oldKey,[]);const r=await fetch('/api/account/change-id',{method:'POST',headers:portfolioHeaders(),body:JSON.stringify({new_account_id:next})}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'ID 변경 실패');$('accountId').value=d.account_id;saveSettings();const newKey=accountLocalKey();if(Array.isArray(local)&&local.length)saveJson(newKey,local);try{localStorage.removeItem(oldKey)}catch(e){}accountConnected=true;setAccountStatus(`✅ 개인 ID가 ${d.account_id}(으)로 변경되었습니다. 휴대폰/PC도 새 ID로 연결하세요.`,true);await portfolioCloudLoad()}catch(e){setAccountStatus(`ID 변경 실패: ${e.message}`)}
}
async function changeAccountPassword(){
 if(!accountConnected){setAccountStatus('🔒 먼저 현재 개인계정에 연결하세요.');return}
 const p1=String(prompt('새 비밀번호를 입력하세요. (8자 이상)')||'');if(!p1)return;if(p1.length<8){setAccountStatus('새 비밀번호는 8자 이상이어야 합니다.');return}
 const p2=String(prompt('새 비밀번호를 한 번 더 입력하세요.')||'');if(p1!==p2){setAccountStatus('새 비밀번호가 서로 일치하지 않습니다.');return}
 try{const r=await fetch('/api/account/change-password',{method:'POST',headers:portfolioHeaders(),body:JSON.stringify({new_password:p1})}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'비밀번호 변경 실패');$('accountPassword').value=p1;saveAccountSecret();accountConnected=true;setAccountStatus('✅ 비밀번호가 변경되었습니다. 다른 기기에서는 새 비밀번호로 다시 연결하세요.',true)}catch(e){setAccountStatus(`비밀번호 변경 실패: ${e.message}`)}
}
async function logoutAccount(){try{await fetch('/api/account/logout',{method:'POST',headers:baseHeaders(),credentials:'same-origin'})}catch(e){}accountConnected=false;if($('accountPassword'))$('accountPassword').value='';try{sessionStorage.removeItem(ACCOUNT_SECRET_KEY)}catch(e){}renderPortfolio();updateSyncDiagnostics({state:'locked',serverCount:null});setAccountStatus('🔒 로그아웃했습니다. 기기 자료는 보존되며 자산목록은 숨겨집니다.');if(allResults.some(x=>x.ok))setTimeout(()=>generateAutoReport({skipEnsure:true}),50);}
$('generateAccountBtn')?.addEventListener('click',()=>{const rnd=crypto?.getRandomValues?Array.from(crypto.getRandomValues(new Uint8Array(5))).map(x=>x.toString(36)).join('').slice(0,8):Math.random().toString(36).slice(2,10);$('accountId').value=`stock-${rnd}`;saveSettings();setAccountStatus('새 개인 ID를 만들었습니다. 비밀번호를 정한 뒤 “새 개인계정 만들기”를 누르세요.')});
$('createAccountBtn')?.addEventListener('click',createPrivateAccount);$('connectAccountBtn')?.addEventListener('click',()=>{saveAccountSecret();accountConnect()});$('recoverAccountBtn')?.addEventListener('click',recoverAccountFromLocal);$('syncNowBtn')?.addEventListener('click',syncNow);$('exportPortfolioBtn')?.addEventListener('click',exportPortfolioBackup);$('importPortfolioBtn')?.addEventListener('click',()=>$('importPortfolioFile')?.click());$('importPortfolioFile')?.addEventListener('change',async e=>{await importPortfolioBackupFile(e.target.files?.[0]);e.target.value=''});$('importLegacyBtn')?.addEventListener('click',importLegacyData);$('changeAccountIdBtn')?.addEventListener('click',changeAccountId);$('changePasswordBtn')?.addEventListener('click',changeAccountPassword);$('logoutAccountBtn')?.addEventListener('click',logoutAccount);
$('accountId')?.addEventListener('change',()=>{accountConnected=false;lastAccountErrorCode='';portfolioRows=portfolioLocalLoad(true);renderPortfolio();saveSettings();updateRecoveryButton();setAccountStatus('계정 ID가 변경되었습니다. 비밀번호를 확인하고 다시 연결하세요.')});$('accountPassword')?.addEventListener('change',()=>{accountConnected=false;renderPortfolio();saveAccountSecret();updateRecoveryButton();setAccountStatus('비밀번호가 입력되었습니다. 다시 계정 연결을 누르세요.')});
$('resetMyDataBtn')?.addEventListener('click',async()=>{if(!accountConnected){$('portfolioStatus').textContent='🔒 먼저 개인계정을 연결하세요.';return}if(!confirm(`현재 ${currentAccountId()} 계정의 보유·관심·모으기 자료를 모두 지울까요?`))return;try{await fetch('/api/portfolio',{method:'DELETE',headers:portfolioHeaders()});portfolioRows=[];saveJson(accountLocalKey(),[]);renderPortfolio();$('portfolioStatus').textContent='현재 개인계정의 저장자료를 초기화했습니다.'}catch(e){$('portfolioStatus').textContent='초기화 실패: '+e.message}});
portfolioRows=portfolioLocalLoad(false);renderPortfolio();updateSyncDiagnostics();updateRecoveryButton();setTimeout(()=>accountConnect({auto:true}),250);

document.getElementById('pageTopBtn')?.addEventListener('click',()=>window.scrollTo({top:0,behavior:'smooth'}));
document.getElementById('pageBottomBtn')?.addEventListener('click',()=>window.scrollTo({top:document.documentElement.scrollHeight,behavior:'smooth'}));
