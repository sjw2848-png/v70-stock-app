/* Market-separated research UI. No order API. */
window.V78Leader={pack:null,busy:false,queued:false};
function orderedMarkets(){return ['KR','US'].sort((a,b)=>Number(marketSession(b).open)-Number(marketSession(a).open))}
function leaderPrice(v,m){return v==null?'확인 불가':(m==='US'?'$':'')+Number(v).toLocaleString(m==='US'?'en-US':'ko-KR',{maximumFractionDigits:m==='US'?2:0})+(m==='KR'?'원':'')}
function leaderNumber(v,suffix='',digits=2){return v==null?'미확인':Number(v).toFixed(digits)+suffix}
async function downloadLeader(r){const resp=await fetch(`/api/leader-audit/${encodeURIComponent(r.market)}/${encodeURIComponent(r.code)}`,{headers:baseHeaders(),cache:'no-store'}),d=await resp.json();if(!resp.ok||!d.ok)throw new Error(d.error||'입력·근거 자료를 불러오지 못했습니다.');const blob=new Blob([JSON.stringify(d.audit_input,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`leader-audit-${r.market}-${r.code}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function leaderDecision(r){
 const v=r.metrics||{},p=Number(v.price),q=Number(v.pivot);
 const stage=(rank,label,color,blocked=false)=>({rank,label,color,blocked});
 const hold=reason=>stage(7,'분석 보류 · '+reason,'#64748b',true);
 if(!Number.isFinite(p)||!Number.isFinite(q)||p<=0||q<=0||!v.last_bar_date||!(r.coverage_points>0))return hold('가격 근거 부족');
 if(r.state==='excluded')return stage(6,'추격 금지 · 제외 조건 발생','#93c5fd');
 if(!marketSession(r.market).open)return hold('장 마감 · 다음 장 재검증');
 const age=Date.now()-Date.parse(r.evaluated_at);
 if(!Number.isFinite(age)||age>180000||age<0)return hold('분석 갱신 필요');
 const gates=Array.isArray(r.gates)?r.gates:[];
 const quality=['bars','fresh_daily','live_quote','quote_price','quote_alignment'];
 if(!quality.every(k=>gates.some(g=>g.key===k&&g.status==='PASS')))return hold('가격 데이터 검증 필요');
 if(r.state==='review'){
  if(!gates.length||gates.some(g=>g.status!=='PASS'))return hold('필수 조건 재검증');
  return Number(r.score)>=90?stage(1,'우선 매수 검토 · 주문 전 시세 확인','#fb7185'):stage(2,'조건부 매수 검토 · 주문 전 시세 확인','#c2410c');
 }
 if(r.state==='breakout_wait')return stage(3,'돌파 대기 · 기준점 관찰','#fbbf24');
 if(r.state==='pullback')return stage(4,'눌림 대기 · 가격 조정 관찰','#15803d');
 if(r.state==='watch')return stage(5,'관심 종목 · 추가 조건 확인','#67e8f9');
 return hold('필수 검증 미완료');
}
function leaderRiskScenario(r, riskPct=3){
 const d=leaderDecision(r),v=r.metrics||{},entry=Number(v.pivot);
 if(d.blocked||!Number.isFinite(entry)||entry<=0||!Number.isFinite(riskPct)||riskPct<=0||riskPct>=100)return null;
 const risk=entry*riskPct/100;
 return {entry,stop:entry-risk,target1:entry+risk,target2:entry+2*risk,riskPct};
}
function leaderAtrScenario(r){
 const v=r.metrics||{},p=Number(v.price),entry=Number(v.pivot),pct=Number(v.atr_pct);
 if(leaderDecision(r).blocked||!Number.isFinite(pct)||pct<=0)return null;
 const atr=p*pct/100,risk=2*atr;
 if(!Number.isFinite(risk)||risk<=0||risk>=entry)return null;
 return {entry,atr,stop:entry-risk,target1:entry+risk,target2:entry+2*risk,riskPct:risk/entry*100};
}
function leaderQualityMarkup(r){
 const v=r.metrics||{}, gates=Array.isArray(r.gates)?r.gates:[], keys=['bars','fresh_daily','live_quote','quote_price','quote_alignment'];
 const status=k=>gates.find(g=>g.key===k)?.status||'UNKNOWN';
 const failed=keys.some(k=>status(k)==='FAIL'), passed=keys.every(k=>status(k)==='PASS');
 const color=failed?'#fb7185':passed?'#34d399':'#fbbf24';
 const number=(x,suffix)=>x==null||!Number.isFinite(Number(x))?'미확인':Number(x).toFixed(2)+suffix;
 return `<div style="border-left:4px solid ${color};padding:10px;background:#14243a;color:#e7effa;border-radius:8px"><strong style="color:${color}">가격 데이터 검증 · ${failed?'불일치/실패':passed?'분석 당시 조건 통과':'미확인'}</strong><div class="leader-kpis"><span>원본 시세<b>${v.quote_price==null?'미확인':leaderPrice(v.quote_price,r.market)}</b></span><span>가격 차이<b>${number(v.quote_gap_pct,'%')}</b></span><span>분석 당시 시세 지연<b>${number(v.quote_age_seconds,'초')}</b></span><span>원본 시세 시간 (UTC)<b>${escapeText(v.quote_time||'미확인')}</b></span><span>요구 일봉 날짜<b>${escapeText(v.expected_session_date||'미확인')}</b></span></div><small>분석 시점의 검증 결과이며 현재 실시간 시세를 보장하지 않습니다.</small></div>`;
}
function leaderScenarioChart(plan,market){
 if(!plan||![plan.stop,plan.entry,plan.target1,plan.target2].every(Number.isFinite)||!(plan.stop<plan.entry&&plan.entry<plan.target1&&plan.target1<plan.target2))return '';
 const levels=[['손절',plan.stop,'#93c5fd'],['진입',plan.entry,'#67e8f9'],['1R 목표',plan.target1,'#fb7185'],['2R 목표',plan.target2,'#fb7185']];
 return '<div class="scenario-chart" style="background:#14243a;color:#e7effa;padding:8px;border-radius:8px"><small>가정 가격 구간 · 실제 시세 차트 아님</small><svg viewBox="0 0 320 104" width="100%" role="img" aria-label="가정 손절 진입 목표 가격 구간"><line x1="25" y1="52" x2="295" y2="52" stroke="#94a3b8" stroke-width="2"/>'+levels.map(([label,v,c],i)=>{const x=25+270*(v-plan.stop)/(plan.target2-plan.stop);return '<circle cx="'+x+'" cy="52" r="5" fill="'+c+'"/><text x="'+x+'" y="'+(i%2?82:25)+'" text-anchor="'+(i===0?'start':i===3?'end':'middle')+'" font-size="11" fill="'+c+'">'+label+'</text>'}).join('')+'</svg></div>';
}
function leaderDecisionMarkup(r){
 const d=leaderDecision(r),v=r.metrics||{},plan=leaderAtrScenario(r);
 const price=x=>leaderPrice(x,r.market);
 return `<div style="border-left:5px solid ${d.color};padding:12px;margin:10px 0;background:#14243a;color:#e7effa;border-radius:8px;overflow-wrap:anywhere;${d.rank<=2?`box-shadow:0 0 8px ${d.color}33`:``}"><strong style="color:${d.color}">${escapeText(d.label)}</strong>${d.blocked?'':`<div>분석 가격 <b>${price(v.price)}</b> · 돌파 관찰 기준 <b>${price(v.pivot)}</b></div>`}${plan?`<details><summary>변동성 기반 가정 시나리오 (2ATR / 1R·2R)</summary><div class="leader-kpis"><span style="color:#0e7490">가정 진입<b>${price(plan.entry)}</b></span><span style="color:#2563eb">가정 손절<b>${price(plan.stop)}</b></span><span style="color:#b91c1c">1R 목표<b>${price(plan.target1)}</b></span><span style="color:#b91c1c">2R 목표<b>${price(plan.target2)}</b></span></div>${leaderScenarioChart(plan,r.market)}<small>60일 기준점 진입 가정. 2ATR 위험폭 ${plan.riskPct.toFixed(2)}% · ATR ${price(plan.atr)}. 수수료·슬리피지 미반영. 예측 목표가 또는 실제 주문 신호 아님.</small></details>`:''}<small>보유 종목 매도 판단은 별도 검증 필요</small></div>`;
}
function renderLeaders(pack){
 const rows=pack?.items||[];const box=$('leaderList');if(!box)return;
 $('leaderSummary').innerHTML=orderedMarkets().map(m=>{const ss=marketSession(m),rs=rows.filter(r=>r.market===m);return `<div><span>${m==='KR'?'한국':'미국'} · ${escapeText(ss.label)}</span><b>${rs.length}개 / 검토 ${rs.filter(r=>leaderDecision(r).rank<=2).length}개</b></div>`}).join('');
 box.innerHTML=orderedMarkets().map(m=>{const subset=rows.filter(r=>r.market===m).sort((a,b)=>leaderDecision(a).rank-leaderDecision(b).rank||Number(b.score||0)-Number(a.score||0));return `<section class="leader-market"><h3 class="market-heading">${m==='KR'?'🇰🇷 K-LEADER':'🇺🇸 US-LEADER'} · ${marketSession(m).open?'현재장 관찰':'장 마감 · 최근 분석'}</h3>${subset.length?subset.map(r=>{const v=r.metrics||{},current=marketSession(m),old=new Date(r.evaluated_at).getTime()<Date.now()-180000,label=leaderDecision(r).label;return `<article class="leader-item ${leaderDecision(r).rank<=2?'leader-review':''}"><div class="leader-top"><div><b>${escapeText(r.name)} <small>${escapeText(r.code)}</small></b><p>${escapeText(label)}</p></div><strong>${r.score}<small>/100</small></strong></div>${leaderDecisionMarkup(r)}${leaderQualityMarkup(r)}<p class="leader-coverage">근거확보 ${r.coverage_points}/100 · 내부 조건점수 · 수익확률 아님</p><div class="leader-kpis"><span>분석가<b>${leaderPrice(v.price,m)}</b></span><span>기준점(60일)<b>${leaderPrice(v.pivot,m)}</b></span><span>기준점 거리<b>${leaderNumber(v.distance_pct,'%')}</b></span><span>상대강도<b>${leaderNumber(v.rs_percentile,'',0)} · ${v.rs_scope==='sample'?'표본 '+v.rs_sample+'개':'전체'}</b></span><span>상대거래량<b>${leaderNumber(v.rvol,'배')} · ${v.rvol_kind==='same_time'?'동시간대':'완료일봉'}</b></span><span>일봉 기준일<b>${escapeText(v.last_bar_date||'미확인')}</b></span></div><details><summary>점수·검증 근거 펼치기</summary><div class="leader-components">${Object.entries(r.components||{}).map(([k,z])=>`<span>${escapeText(k)} ${z.points==null?'미확인':z.points}/${z.max}<small>${escapeText(z.reason)}</small></span>`).join('')}<span>위험차감 -${r.penalty}</span></div>${reportEvidenceMarkup(r)}<p class="quality-note">자동 수집: ${(r.auto_sources||[]).map(x=>escapeText(x.name)).join(" · ")||"수집 근거 없음"}${r.auto_errors?.length?" · 원본 오류 "+r.auto_errors.map(x=>escapeText(x.source+": "+x.error)).join(" / "):""}</p><p class="quality-note">${escapeText(r.profile.mechanics)}</p><p class="quality-note">${escapeText(r.validation.note)} · ${escapeText(r.evaluated_at)}</p><code class="audit-hash">입력 SHA-256 ${escapeText(r.input_sha256)}</code></details><div class="surge-actions"><button type="button" data-leader-report="${escapeText(m+':'+r.code)}" class="secondary">15관점 리포트</button><button type="button" data-leader-replay="${escapeText(m+':'+r.code)}" class="ghost">계산 재현 검증</button><button type="button" data-leader-backtest="${escapeText(m+':'+r.code)}" class="ghost">기술조건 과거검증</button><button type="button" data-leader-audit="${escapeText(m+':'+r.code)}" class="ghost">입력·근거 JSON</button></div><div class="leader-check-result" data-result="${escapeText(m+':'+r.code)}"></div></article>`}).join(''):'<p class="quality-note">이 시장의 분석 결과가 없습니다. 원본 실패/검색 범위를 확인하세요.</p>'}</section>`}).join('');
 box.querySelectorAll('[data-leader-audit]').forEach(b=>b.onclick=async()=>{const key=b.dataset.leaderAudit,r=rows.find(x=>x.market+':'+x.code===key),dest=Array.from(box.querySelectorAll('[data-result]')).find(x=>x.dataset.result===key);if(!r)return;b.disabled=true;try{await downloadLeader(r);if(dest)dest.textContent='입력·근거 JSON 다운로드 완료'}catch(e){if(dest)dest.textContent='입력·근거 JSON 다운로드 실패: '+e.message}finally{b.disabled=false}});
 for(const kind of ['replay','backtest'])box.querySelectorAll(`[data-leader-${kind}]`).forEach(b=>b.onclick=async()=>{
  const key=b.getAttribute(`data-leader-${kind}`),r=rows.find(r=>r.market+':'+r.code===key),dest=Array.from(box.querySelectorAll('[data-result]')).find(d=>d.dataset.result===key);b.disabled=true;dest.textContent='검증 중…';
  try{const resp=await fetch('/api/leader-'+(kind==='backtest'?'validate':'replay'),{method:'POST',headers:baseHeaders(),body:JSON.stringify({market:r.market,code:r.code})}),d=await resp.json();if(!resp.ok||!d.ok)throw new Error(d.error||'검증 실패');if(kind==='replay')dest.textContent=d.matched&&d.input_sha256===r.input_sha256?'계산 재현 일치: 입력·점수·게이트 동일':'재현 불일치 또는 서버에 더 최신 입력 있음. 다시 탐색하세요.';else {const z=d.data;dest.textContent=`${z.note} · 거래 ${z.sample||0}건${z.mean_net_pct==null?'':` · 평균 비용후 ${z.mean_net_pct.toFixed(2)}% · 종료거래 양수 비율 ${z.positive_rate_pct.toFixed(1)}%`}`}}catch(e){dest.textContent='검증 오류: '+e.message}finally{b.disabled=false}
 });
 box.querySelectorAll('[data-leader-report]').forEach(b=>b.onclick=()=>{const r=rows.find(r=>r.market+':'+r.code===b.dataset.leaderReport);$('promptCompany').value=r.name;$('promptMarket').value=r.market;renderPromptCenter();generateDirectCompany(r.code,r.market);(window.StockScreens?.openSection('promptCenterSection')||$('promptCenterSection').scrollIntoView({behavior:'smooth'}))});
}
async function refreshLeaders(){
 const st=window.V78Leader;if(st.busy){st.queued=true;return}st.busy=true;const b=$('leaderScanBtn');b.disabled=true;$('leaderStatus').textContent='시장별 후보의 추세·실적·검증 근거를 확인 중…';
 try{const r=await fetch('/api/leader-scan',{method:'POST',headers:baseHeaders(),body:JSON.stringify({market:$('leaderMarket').value,limit:Number($('leaderLimit').value)})}),d=await r.json();if(!r.ok||!d.ok)throw new Error(d.error||'주도주 분석 실패');setServerSessions(d.sessions);st.pack=d;renderLeaders(d);window.V78ApplyLeaderPack?.(d);$('leaderStatus').textContent=d.scope_note+` · ${dateLabel(d.generated_at)}${d.errors.length?' · 데이터 오류 '+d.errors.length+'건':''}`;}
 catch(e){$('leaderStatus').textContent='분석 오류: '+e.message+' · 기존 결과는 참고용';if(st.pack)renderLeaders(st.pack)}
 finally{st.busy=false;b.disabled=false;if(st.queued){st.queued=false;setTimeout(refreshLeaders,150)}}
}
window.V78Leader.refresh=refreshLeaders;
$('leaderScanBtn')?.addEventListener('click',refreshLeaders);
// Group radar rows by market without reindexing buttons (listeners retain original rows).
const legacyRenderSurge=renderSurgeRadar;
renderSurgeRadar=function(){legacyRenderSurge();const box=$('surgeList');if(!box)return;const cards=[...box.querySelectorAll('.surge-item')];if(!cards.length){box.insertAdjacentHTML('beforeend',`<p class="quality-note">${escapeText(surgeDiagnostics.map(x=>x.source+': '+x.error).join(' / '))}</p>`);return}const rows=[],seen=new Set();for(const x of [...surgeManualLoad().map(x=>({...x,manual:true})),...surgeAutoRows,...surgeNearRows]){const k=reportSourceKey(x);if(!seen.has(k)){seen.add(k);rows.push(x)}}const fragment=document.createDocumentFragment();orderedMarkets().forEach(m=>{const section=document.createElement('section');section.className='radar-market';const ss=marketSession(m);section.innerHTML=`<h3 class="market-heading">${m==='KR'?'🇰🇷 한국':'🇺🇸 미국'} · ${escapeText(ss.label)} · ${ss.open?'현재장 관찰·지연 가능':'참고용'}</h3>`;cards.forEach((card,i)=>{if(itemMarket(rows[i])===m){section.appendChild(card);const x=rows[i];card.insertAdjacentHTML('beforeend',`<small class="quality-note">${x.reference_only?'설정 조건 미달·매수후보 자동 편입 안 함 · ':''}${x.manual?'직접 입력':escapeText(x.source)} · ${x.quote_time?'시세시각 '+escapeText(dateLabel(x.quote_time)):'시세시각 미확인'}${x.price_as_of?' · 기존 일봉 '+escapeText(x.price_as_of):''} · 근사 거래대금</small>`)}});if(!section.querySelector('.surge-item'))section.insertAdjacentHTML('beforeend','<p class="quality-note">조건을 통과한 원본 없음. 원본 실패와 조건 미달을 상태에서 확인하세요.</p>');fragment.appendChild(section)});box.replaceChildren(fragment)};
renderSurgeRadar();
let directGeneration=0;
async function generateDirectCompany(query,market){
 const generation=++directGeneration,b=$('promptReportBtn');b.disabled=true;query=query||$('promptCompany').value.trim();market=market||$('promptMarket').value;
 if(!query){$('promptStatus').textContent='기업명 또는 종목코드를 입력하세요.';b.disabled=false;return}
 $('promptStatus').textContent=query+' 기업 분석 중…';
 try{const rec={query,market_hint:market,sources:['직접 기업 분석'],meta:{}};const row=await reportBuildRow(rec);if(generation!==directGeneration)return;const holder=$('directCompanyReport');holder.innerHTML='';const tempList=$('autoReportList'),tempSummary=$('autoReportSummary'),oldHtml=tempList.innerHTML,oldSummary=tempSummary.innerHTML;renderAutoReportPack({rows:[row]});holder.innerHTML=tempList.innerHTML;tempList.innerHTML=oldHtml;tempSummary.innerHTML=oldSummary;$('promptStatus').textContent=`${row.item.name} (${row.item.code}) · ${itemMarket(row.item)==='US'?'미국':'한국'} · 15관점 자동리포트 완료`;}
 catch(e){if(generation===directGeneration)$('promptStatus').textContent='기업 분석 오류: '+e.message}
 finally{if(generation===directGeneration)b.disabled=false}
}
$('promptReportBtn')?.addEventListener('click',()=>generateDirectCompany());
$('promptCompany')?.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();generateDirectCompany()}});
$('promptCompany')?.addEventListener('input',()=>{directGeneration++;$('promptReportBtn').disabled=false});
$('promptUseSearchBtn')?.addEventListener('click',()=>generateDirectCompany($('liveSearchInput').value,$('liveSearchMarket').value));
setInterval(()=>{if(window.V78Leader.pack)renderLeaders(window.V78Leader.pack)},60000);

installSymbolPicker('promptCompany','promptCompanySuggestions','promptMarket',x=>{renderPromptCenter();generateDirectCompany(x.code,x.market)});

async function loadEtfDiscovery(){
 const btn=$('etfDiscoveryBtn'),status=$('etfDiscoveryStatus'),list=$('etfDiscoveryList');
 if(!btn||!status||!list)return;
 btn.disabled=true;btn.textContent='탐색 중…';status.textContent='ETF 상장목록과 가격 이력을 수집하고 있습니다.';
 try{
  const q=new URLSearchParams({market:$('etfDiscoveryMarket').value,limit:$('etfDiscoveryLimit').value});
  const resp=await fetch('/api/etf-discovery?'+q.toString(),{headers:baseHeaders(),cache:'no-store'});
  const d=await resp.json();if(!resp.ok||!d.ok)throw new Error(d.error||'ETF 탐색 실패');
  const rows=d.items||[];
  $('etfDiscoverySummary').innerHTML=Object.entries(d.counts||{}).map(([m,x])=>`<div><span>${m==='KR'?'🇰🇷 국내':'🇺🇸 미국'} · ${escapeText(x.scope||'')}</span><b>${Number(x.listed||0).toLocaleString()}개 탐색</b></div>`).join('');
  list.innerHTML=rows.map((x,i)=>`<article class="etf-discovery-item"><div class="etf-discovery-head"><b>${i+1}. ${escapeText(x.name)} <small>${escapeText(x.code)} · ${x.market==='US'?'USD':'KRW'}</small></b><strong>${x.score==null?'점수 없음':Number(x.score).toFixed(1)+'점'}</strong></div><div class="etf-discovery-kpis"><span>5일 <b>${x.return_5d_pct==null?'미확인':Number(x.return_5d_pct).toFixed(2)+'%'}</b></span><span>20일 <b>${x.return_20d_pct==null?'미확인':Number(x.return_20d_pct).toFixed(2)+'%'}</b></span><span>60일 <b>${x.return_60d_pct==null?'미확인':Number(x.return_60d_pct).toFixed(2)+'%'}</b></span><span>추세 <b>${x.above_ma20===true&&x.ma20_above_ma60===true?'상승정렬':x.status==='ranked'?'혼합':'자료부족'}</b></span></div><small class="quality-note">일봉 기준 ${escapeText(x.price_as_of||'미확인')} · ${escapeText(x.universe_source||'')} · ${escapeText(x.note||x.score_note||'')}</small><button type="button" class="secondary" data-etf-analyze="${escapeText(x.code)}" data-etf-market="${escapeText(x.market)}" data-etf-name="${escapeText(x.name)}">기존 분석엔진으로 상세분석</button></article>`).join('')||'<p class="quality-note">수집된 ETF가 없습니다. 원본 오류와 조회범위를 확인하세요.</p>';
  list.querySelectorAll('[data-etf-analyze]').forEach(b=>b.addEventListener('click',()=>{const market=b.dataset.etfMarket;$('promptCompany').value=b.dataset.etfName;$('promptMarket').value=market==='US'?'US':'ETF';renderPromptCenter();generateDirectCompany(b.dataset.etfCode,market==='US'?'US':'ETF');(window.StockScreens?.openSection('promptCenterSection')||$('promptCenterSection').scrollIntoView({behavior:'smooth'}))}));
  status.textContent=`${d.total_discovered||0}개 발견 · 가격분석 표본 ${d.price_analysis_sample||0}개 · 상위 ${rows.length}개 표시 · ${dateLabel(d.generated_at)}${d.cache_hit?' · 캐시':''} · 원본 오류 ${d.errors?.length||0}건 · ${d.scope_note}`;
 }catch(e){status.textContent='ETF 탐색 오류: '+e.message;list.innerHTML=''}
 finally{btn.disabled=false;btn.textContent='ETF 탐색 실행'}
}
$('etfDiscoveryBtn')?.addEventListener('click',loadEtfDiscovery);
