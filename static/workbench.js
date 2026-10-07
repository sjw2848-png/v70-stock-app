/* A single server workflow; missing evidence remains visible. */
(()=>{
 let busy=false,restored=false;
 const status=t=>{$('workbenchStatus').textContent=t};
 async function request(url,options={}){const c=new AbortController(),timer=setTimeout(()=>c.abort(),15000);try{const r=await fetch(url,{...options,headers:baseHeaders(),cache:'no-store',signal:c.signal}),d=await r.json();if(!r.ok||!d.ok)throw Error(d.error||'요청 실패');return d}finally{clearTimeout(timer)}}
 function display(result,old=false){
  const base=result.base||{},leaders=result.leaders||{items:[],errors:[]};setServerSessions(result.sessions||base.sessions);
  if(base.results){const lm=new Map((leaders.items||[]).map(r=>[`${r.market}:${String(r.code).toUpperCase()}`,r]));base.results.forEach(x=>{const m=itemMarket(x),r=lm.get(`${m}:${String(x.code||'').toUpperCase()}`);if(r)x.leader=r});if(!old){annotateRankChanges(base);updateRecommendationHistory(base);saveSnapshot(base);saveRankBaseline(base)}renderData(base,{restored:old})}
  const radar=result.radar||{};surgeAutoRows=radar.items||[];surgeNearRows=radar.near_items||[];surgeDiagnostics=radar.errors||[];renderSurgeRadar();$('surgeStatus').textContent=`자동 탐색 ${surgeAutoRows.length}개 · 원본 오류 ${surgeDiagnostics.length}건`;
  window.V78Leader.pack=leaders;renderLeaders(leaders);$('leaderStatus').textContent=(leaders.scope_note||'')+' · '+(old?'저장 결과 · 재검증 필요':'자동 자료 수집 완료');
  const rows=(result.records||[]).map(r=>{const score=reportScore(r.item,r.fund,r.news),verdict=reportVerdict(r.item,score);return {...r,score,verdict,pc:reportProsCons(r.item,r.fund,r.news),sections:report15Sections(r.item,r.fund,r.news,r.meta),oneLine:(r.item.leader?.research?.label||verdict.label)+' · '+verdict.action}});
  const pack={generated_at:result.generated_at,rows,restored:old};renderAutoReportPack(pack);if(!old)saveJson(AUTO_REPORT_KEY,pack);$('autoReportStatus').textContent=`시장별 자동 리포트 ${rows.length}개 · ${dateLabel(result.generated_at)}${old?' · 저장된 참고자료':''}`;
  $('workbenchOverview').textContent=['KR','US'].map(m=>{const a=(leaders.items||[]).filter(x=>x.market===m);return `${m==='KR'?'한국':'미국'} ${a.length}종목 · 기술조건 검토 ${a.filter(x=>x.research?.bucket==='technical_review').length} · 돌파 대기 ${a.filter(x=>x.research?.bucket==='breakout_wait').length} · 위험검증 완료 ${a.filter(x=>x.state==='review').length}`}).join(' / ');
  status(`${old?'저장 결과':'분석 완료'} · ${dateLabel(result.generated_at)}${result.partial?' · 일부 자료 미확인':''}${result.warnings?.length?' · '+result.warnings.join(' / '):''}`);
 }
 async function run({force=false}={}){
  if(busy)return;busy=true;const buttons=[$('workbenchRunBtn'),$('analyzeBtn')];buttons.forEach(b=>b.disabled=true);
  try{
   if(!restored){restored=true;try{const d=await request('/api/workbench/latest');if(d.result)display({...d.result,sessions:d.sessions},true)}catch(e){}}
   saveSettings();status('한국·미국 자동 분석을 시작합니다.');
   const options={min_change:Number($('surgeMinChange').value||2),kr_turnover_eok:Number($('surgeMinTurnover').value||10),us_turnover_million:Number($('surgeUsTurnover').value||10),scan_limit:Number($('leaderLimit').value||18),report_count:Number($('reportCount').value||4)};
   const start=await request('/api/workbench/start',{method:'POST',body:JSON.stringify({settings:settingsPayload(),options,force})});
   let failures=0;for(let n=0;n<300;n++){
    await new Promise(resolve=>setTimeout(resolve,2000));let d;try{d=await request('/api/workbench/status/'+start.job_id);failures=0}catch(e){if(++failures>=3)throw e;continue}
    const j=d.job||d;status(`${j.phase} · ${j.percent||0}%`);$('workbenchProgress').value=j.percent||0;
    if(j.state==='error')throw Error(j.error);if(j.state==='ready'){display({...j.result,sessions:d.sessions});return}
   }throw Error('분석이 계속 진행 중입니다. 잠시 후 다시 누르면 진행 결과를 확인합니다.');
  }catch(e){status('분석 상태: '+e.message+' · 이전 결과는 참고용입니다.')}finally{busy=false;buttons.forEach(b=>b.disabled=false);$('analyzeBtn').textContent='최신 분석'}
 }
 window.V78Workflow={run,display};$('workbenchRunBtn').addEventListener('click',()=>run({force:true}));
 setInterval(()=>{if(!document.hidden&&$('workbenchAuto').checked&&['KR','US'].some(m=>marketSession(m).open))run({force:true})},300000);
})();
