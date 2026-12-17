/* V82.0.0 — actionable buy/sell and next-session watchlist.
 * This module only prepares human-readable order plans; it never submits broker orders.
 */
(()=>{
 'use strict';
 const $=id=>document.getElementById(id);
 const requiredBuyGates=['bars','fresh_daily','live_quote','quote_price','quote_alignment'];
 const freshMs=180000;

 function tradeQuoteFresh(item,now=Date.now()){
  const quoteAt=Date.parse(item?.leader?.metrics?.quote_time||'');
  const evaluatedAt=Date.parse(item?.leader?.evaluated_at||'');
  return Number.isFinite(quoteAt)&&Number.isFinite(evaluatedAt)&&
   quoteAt<=now&&evaluatedAt<=now&&now-quoteAt<=freshMs&&now-evaluatedAt<=freshMs;
 }
 function tradeLevelsValid(item){
  const entry=Number(item?.entry_krw||0),target=Number(item?.target1_krw||0),stop=Number(item?.stop1_krw||0);
  return entry>0&&target>entry&&stop>0&&stop<entry;
 }
 function tradeBuyReady(item){
  if(!item||candidateTier(item)!=='buy'||Number(item.qty||0)<=0)return false;
  if(sessionForItem(item).open!==true||sessionForItem(item).calendar_covered===false)return false;
  if(item.leader?.state!=='review')return false;
  if(typeof leaderGateStatus!=='function')return false;
  if(requiredBuyGates.some(key=>leaderGateStatus(item,key)!=='PASS'))return false;
  return tradeQuoteFresh(item)&&tradeLevelsValid(item)&&!item.hard_block;
 }
 function tradeBuyWaitReason(item){
  const tier=candidateTier(item),qty=Number(item?.qty||0),session=sessionForItem(item);
  if(session.calendar_covered===false)return '거래일 달력의 적용 범위를 확인할 수 없습니다. 개장 여부와 다음 거래일을 확인하기 전에는 매수하지 마세요.';
  if(session.open!==true){
   const closeDate=tradeLatestCloseDate(itemMarket(item),session),nextDate=tradeNextTradingDate(itemMarket(item),closeDate);
   if(session.state==='post_wait')return `${session.label||'정규장 종료'} · 공식 종가 자료 확정 대기 중입니다. 종가 확정 후 다음 거래일 관찰목록을 편성합니다.`;
   if(['post','afterhours'].includes(session.state))return `${session.label||'시간외 거래'} · 시간외 시세는 지원하지 않습니다. 정규장 종가를 기준으로 관찰하고 ${tradeDateLabel(nextDate)} 다음 정규장에 다시 검증합니다.`;
   return `${session.label||'정규장 외 시간'} · ${tradeDateLabel(nextDate)} 다음 거래일에 시초가·거래량·실시간 호가를 다시 확인해야 합니다. 현재 종가 참고값만으로 매수하지 마세요.`;
  }
  if(tier==='queue')return item.candidate_reason||'종목 기준은 통과했지만 계좌 위험한도 배정 순서를 기다립니다.';
  if(tier==='watch')return item.candidate_reason||'진입조건이 아직 완성되지 않았습니다. 가격·거래량을 기다립니다.';
  if(qty<=0)return '배정 수량이 0주입니다. 종목당 예산과 1회 허용손실 설정을 확인하세요.';
  if(item.leader?.state!=='review')return '주도주·위험 검증이 완료되지 않았습니다.';
  if(typeof leaderGateStatus!=='function')return '주도주 검증 모듈을 불러오는 중입니다. 잠시 후 다시 확인하세요.';
  const missing=requiredBuyGates.filter(key=>leaderGateStatus(item,key)!=='PASS');
  if(missing.length)return `검증 대기: ${missing.join(' · ')}`;
  if(!tradeQuoteFresh(item))return '실시간 호가 또는 검증 시각이 3분을 초과했거나 확인되지 않았습니다.';
  if(!tradeLevelsValid(item))return '진입가·목표가·손절가의 가격 관계를 검증할 수 없습니다.';
  return '최종 검증이 완료되기 전에는 주문하지 마세요.';
 }
 function tradeNativeFromKrw(item,krw){
  const amount=Number(krw||0);
  if(!Number.isFinite(amount)||amount<=0)return null;
  if(itemMarket(item)!=='US')return amount;
  const native=Number(item?.price_native||0),won=Number(item?.price_krw||0);
  return native>0&&won>0?amount*native/won:null;
 }
 function tradeCurrencyValue(item,value){
  const n=Number(value);
  if(!Number.isFinite(n)||n<=0)return '-';
  return itemMarket(item)==='US'?`$${n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`:`${fmt(n)}원`;
 }
 function tradePriceLabel(item,krw){return tradeCurrencyValue(item,tradeNativeFromKrw(item,krw))}
 function tradeQuoteLabel(item,quote){return tradeCurrencyValue(item,quote)}
 function tradeStamp(item){
  const session=sessionForItem(item);
  return session.open?(item?.leader?.metrics?.quote_time||item?.leader?.evaluated_at||item?.price_as_of||''):(item?.price_as_of||item?.leader?.metrics?.quote_time||currentAnalysisData?.generated_at||'');
 }
 function tradeBuyStatus(item){
  if(tradeBuyReady(item))return{label:'매수 검토 가능 · 모든 실행검증 통과',tone:'good'};
  const session=sessionForItem(item),tier=candidateTier(item);
  if(session.calendar_covered===false)return{label:'거래일 달력 미확인 · 매수 보류',tone:'warn'};
  if(!session.open){
   if(session.state==='post_wait')return{label:'정규장 종료 · 종가 확정 대기',tone:'neutral'};
   if(['post','afterhours'].includes(session.state))return{label:'시간외 거래 중 · 정규장 종가 관찰',tone:'neutral'};
   if(session.state==='closed')return{label:(session.label||'휴장')+' · 다음 거래일 재검증',tone:'neutral'};
   const before=['pre_wait','preopen','premarket'].includes(session.state);
   return{label:before?'개장 전 · 종가 관찰':'장 마감 · 다음 장 재검증',tone:'neutral'};
  }
  if(tier==='queue')return{label:'기준 통과 · 계좌 위험한도 대기',tone:'warn'};
  if(tier==='watch')return{label:'진입 조건 대기',tone:'neutral'};
  return{label:'매수 조건 통과 · 최종 검증 대기',tone:'warn'};
 }
 const NEXT_WATCH_KEY='v82_next_session_watch_v1';
 function tradeWatchStoreLoad(){
  try{const data=JSON.parse(localStorage.getItem(NEXT_WATCH_KEY)||'{}');return data&&typeof data==='object'?data:{}}catch(e){return{}}
 }
 function tradeWatchStoreSave(data){try{localStorage.setItem(NEXT_WATCH_KEY,JSON.stringify(data));return true}catch(e){return false}}
 function tradeShiftDate(date,days){
  const d=new Date(String(date||'')+'T12:00:00Z');if(Number.isNaN(d.getTime()))return'';
  d.setUTCDate(d.getUTCDate()+days);return d.toISOString().slice(0,10);
 }
 function tradeTradingDay(date,market){
  if(!date)return false;const d=new Date(date+'T12:00:00Z'),day=d.getUTCDay();
  if(day===0||day===6)return false;
  const holidays=market==='US'?US_HOLIDAYS:KR_HOLIDAYS;
  return !(holidays&&holidays.has(date));
 }
 function tradeSessionDate(market){
  const session=marketSession(market),tz=market==='US'?'America/New_York':'Asia/Seoul';
  return session.date||zoneNow(tz).date;
 }
 function tradeLatestCloseDate(market,session=marketSession(market)){
  let date=tradeSessionDate(market);
  if(session.open||session.state==='closed'||['pre_wait','preopen','premarket'].includes(session.state))date=tradeShiftDate(date,-1);
  for(let i=0;i<12&&!tradeTradingDay(date,market);i++)date=tradeShiftDate(date,-1);
  return date;
 }
 function tradeNextTradingDate(market,fromDate){
  let date=tradeShiftDate(fromDate,1);
  for(let i=0;i<12&&!tradeTradingDay(date,market);i++)date=tradeShiftDate(date,1);
  return date;
 }
 function tradeDateLabel(date){
  if(!date)return'거래일 미확인';
  const d=new Date(date+'T12:00:00Z');
  return new Intl.DateTimeFormat('ko-KR',{timeZone:'UTC',month:'long',day:'numeric',weekday:'short'}).format(d);
 }
 function tradeSessionDescription(market){
  const s=marketSession(market),name=market==='US'?'미국':'한국';
  if(s.open)return `${name} 정규장 거래중 · 실시간 매수·매도 재검증`;
  if(s.state==='post_wait')return `${name} 정규장 종료 · 공식 종가 확정 대기`;
  if(['post','afterhours'].includes(s.state))return `${name} 정규장 마감 · 시간외 거래 중(시간외 시세 미지원) · 종가 관찰`;
  if(['pre_wait','preopen','premarket'].includes(s.state))return `${name} 개장 전 · 전일 종가 관찰목록 확인`;
  if(s.state==='closed')return `${name} ${s.label||'휴장'} · 다음 거래일 관찰목록 확인`;
  return `${name} 장 마감 · 다음 거래일 관찰목록 확인`;
 }
 function tradeRenderSessionGuide(){
  const kr=marketSession('KR'),us=marketSession('US'),pill=$('tradeModePill'),guide=$('tradeSessionGuide');
  const active=kr.open||us.open,pre=['pre_wait','preopen','premarket'].includes(kr.state)||['pre_wait','preopen','premarket'].includes(us.state),closeWait=kr.state==='post_wait'||us.state==='post_wait',extended=['post','afterhours'].includes(kr.state)||['post','afterhours'].includes(us.state),bothClosed=kr.state==='closed'&&us.state==='closed';
  if(pill)pill.textContent=active?'정규장 진행 중':pre?'개장 전 준비':closeWait?'종가 확정 대기':extended?'정규장 종료 · 시간외 미지원':bothClosed?'휴장 · 다음 장 준비':'장 마감 · 다음 장 준비';
  if(guide)guide.innerHTML=`🇰🇷 ${escapeText(tradeSessionDescription('KR'))} · ${escapeText(kr.local_time||'')}<br>🇺🇸 ${escapeText(tradeSessionDescription('US'))} · ${escapeText(us.local_time||'')}<br><b>판단 원칙:</b> 장중은 실시간 호가를 검증합니다. 정규장 종료 직후 종가 확정 대기 구간에는 관찰목록을 만들지 않고, 공식 종가가 확정된 뒤에만 다음 장 관찰목록을 저장합니다. 다음 정규장에 시초가 갭·거래량·호가를 다시 확인합니다.`;
 }
 function tradeWatchScore(item){
  const close=Number(item.price_krw||0),ma5=Number(item.ma5_krw||0),ma20=Number(item.ma20_krw||0);
  const r5=Number(item.recent5_pct||0),r20=Number(item.recent20_pct||0),r60=Number(item.recent60_pct||0);
  const rvol=Number(item.rvol_raw??item.rvol??0),rsi=Number(item.rsi??50),atr=Number(item.atr_pct||0);
  const momentum=Number(item.momentum||0),opportunity=Number(item.opportunity_score||0);
  const above20=close>0&&ma20>0&&close>=ma20,maStack=ma5>0&&ma20>0&&ma5>ma20;
  const trend=above20&&r20>0&&(maStack||item.macd_bull||r5>=0);
  const recovery=(maStack||above20)&&r20>-3&&r5>=-6;
  if(!trend&&!recovery)return null;
  if(rsi>=82||atr>=12||r5>=25||Number(item.current_day_pct||0)>=15)return null;
  let score=(above20?22:0)+(maStack?15:0)+(r20>0?12:0)+(r60>0?5:0)+(r5>0?8:(r5>-3?4:0))+(item.macd_bull?8:0)+(rvol>=1.5?10:(rvol>=1.1?6:0))+(momentum>=70?8:(momentum>=60?5:0))+(opportunity>=70?8:(opportunity>=55?4:0));
  if(rsi>75)score-=7;if(atr>8)score-=6;if(Number(item.current_day_pct||0)>10)score-=6;
  score-=Math.min(12,(item.risk_flags||[]).length*3);
  score=Math.max(0,Math.min(100,Math.round(score)));
  const type=above20&&maStack&&r5>0&&item.macd_bull?'상승 추세 유지':above20&&r5<0&&r20>0?'추세 속 눌림':above20&&rvol>=1.5?'거래량 돌파 관찰':'추세 회복 관찰';
  const reasons=[];
  if(above20)reasons.push('종가 20일선 위');if(maStack)reasons.push('5일선 20일선 상회');
  if(r20>0)reasons.push(`20일 수익률 +${r20.toFixed(1)}%`);if(item.macd_bull)reasons.push('MACD 상승');if(rvol>=1.1)reasons.push(`종가 거래량 ${rvol.toFixed(1)}배`);
  let nextRule='시초 갭이 크면 추격하지 말고 첫 15분 가격·거래량과 20일선 지지를 재확인합니다.';
  if(type==='추세 속 눌림')nextRule='20일선 위에서 지지되는지 확인하고, 전일 저가 이탈 시 관찰을 보류합니다.';
  else if(type==='거래량 돌파 관찰')nextRule='전일 고가·피봇 저항 돌파 후 거래량이 유지되는지 확인합니다.';
  else if(type==='추세 회복 관찰')nextRule='5일선 회복과 20일선 위 안착을 확인하기 전에는 진입하지 않습니다.';
  return{score,type,reason:reasons.join(' · ')||'종가 추세 관찰',nextRule};
 }
 function tradeBuildWatchItem(item,closeDate,nextDate){
  const signal=tradeWatchScore(item);if(!signal)return null;
  const priceDate=String(item.price_as_of||'').slice(0,10);
  if(!item.ok||item.hard_block||item.held_price_krw||!item.price_native||priceDate!==closeDate||item.price_basis!=='last_completed_or_current_daily_bar'||Number(item.session_progress_pct||0)<99)return null;
  const quality=Number(item.data_quality?.score??item.data_quality_score??0);
  if(quality<55)return null;
  if(signal.score<48)return null;
  return{
   market:itemMarket(item),code:String(item.code||''),name:item.name||item.code,category:item.category||'KR',sector:item.sector||'',
   closeDate,nextSessionDate:nextDate,closeNative:Number(item.price_native),closeKrw:Number(item.price_krw||0),
   currency:item.currency|| (itemMarket(item)==='US'?'USD':'KRW'),recent5:Number(item.recent5_pct||0),recent20:Number(item.recent20_pct||0),
   recent60:Number(item.recent60_pct||0),currentDayPct:Number(item.current_day_pct||0),ma5Krw:Number(item.ma5_krw||0),ma20Krw:Number(item.ma20_krw||0),
   rsi:Number(item.rsi??0),rvol:Number(item.rvol_raw??item.rvol??0),atr:Number(item.atr_pct||0),
   macdBull:!!item.macd_bull,aboveMa20:!!item.above_ma20,score:signal.score,type:signal.type,reason:signal.reason,nextRule:signal.nextRule,
   pivotS1Krw:Number(item.pivot_s1_krw||0),pivotR1Krw:Number(item.pivot_r1_krw||0),
   entryKrw:Number(item.entry_krw||0),targetKrw:Number(item.target1_krw||0),stopKrw:Number(item.stop1_krw||0),
   priceAsOf:String(item.price_as_of||''),dataQuality:quality
  };
 }
 function tradeWatchPrice(item,krwValue){
  const value=tradeNativeFromKrw(item,krwValue);return tradeCurrencyValue(item,value);
 }
 function tradeWatchCard(watch,session){
  const market=watch.market,live=allResults.find(x=>itemMarket(x)===market&&String(x.code||'').toUpperCase()===String(watch.code||'').toUpperCase());
  const liveReady=!!live&&tradeBuyReady(live),sessionDate=tradeSessionDate(market);
  const isToday=sessionDate===watch.nextSessionDate,expired=sessionDate>watch.nextSessionDate;
  const preOpen=['pre_wait','preopen','premarket'].includes(session.state);
  const afterRegular=['post_wait','post','afterhours','after'].includes(session.state);
  const liveText=expired?'관찰일 경과 · 최신 종가 분석 필요':session.open?(liveReady?'당일 실시간 검증 통과 · 매수 검토 화면에서 최종 확인':'오늘 장중 · 실시간 호가·위험 재검증 필요'):session.state==='post_wait'?'정규장 종료 · 공식 종가 확정 대기':isToday&&preOpen?'오늘 개장 전 · 시초가 확인 대기':isToday&&afterRegular?'오늘 정규장 종료 · 다음 장 재검증':'다음 거래일 개장 후 재검증';
  const ma5=tradeWatchPrice({market:watch.market,price_native:watch.closeNative,price_krw:watch.closeKrw},watch.ma5Krw);
  const ma20=tradeWatchPrice({market:watch.market,price_native:watch.closeNative,price_krw:watch.closeKrw},watch.ma20Krw);
  const s1=tradeWatchPrice({market:watch.market,price_native:watch.closeNative,price_krw:watch.closeKrw},watch.pivotS1Krw);
  const r1=tradeWatchPrice({market:watch.market,price_native:watch.closeNative,price_krw:watch.closeKrw},watch.pivotR1Krw);
  const price=tradeCurrencyValue({market:watch.market},watch.closeNative);
  return `<article class="trade-watch-card">
   <div class="trade-watch-card-head"><div><b>${escapeText(watch.name)}</b><small>${escapeText(watch.code)} · ${market==='US'?'미국':'한국'} ${watch.category==='ETF'?'ETF':'개별주'} · ${escapeText(watch.sector||'섹터 미확인')}</small></div><span class="trade-watch-type">${escapeText(watch.type)} · ${watch.score}점</span></div>
   <div class="trade-watch-kpis">
    <span>전일 종가<b>${escapeText(price)}</b></span><span>당일 등락<b>${pct(watch.currentDayPct)}</b></span><span>5일 / 20일 / 60일<b>${pct(watch.recent5)} / ${pct(watch.recent20)} / ${pct(watch.recent60)}</b></span><span>RSI / 거래량<b>${watch.rsi?watch.rsi.toFixed(0):'-'} / ${watch.rvol.toFixed(1)}배</b></span><span>RSI / 거래량<b>${watch.rsi?watch.rsi.toFixed(0):'-'} / ${watch.rvol.toFixed(1)}배</b></span>
    <span>MA5 / MA20<b>${escapeText(ma5)} / ${escapeText(ma20)}</b></span><span>피봇 지지 S1<b>${escapeText(s1)}</b></span><span>피봇 저항 R1<b>${escapeText(r1)}</b></span>
   </div>
   <div class="trade-watch-levels">종가 기준일 ${escapeText(tradeDateLabel(watch.closeDate))} · 다음 거래일 ${escapeText(tradeDateLabel(watch.nextSessionDate))} · MACD ${watch.macdBull?'상승':'미확인/약세'} · ATR ${watch.atr.toFixed(1)}%</div>
   <div class="trade-watch-reason">관찰 근거: ${escapeText(watch.reason)}</div><div class="trade-watch-next-rule">다음 장 확인: ${escapeText(watch.nextRule)}</div>
   <div class="trade-watch-live ${liveReady?'good':''}">${escapeText(liveText)}</div>
   <div class="trade-watch-card-actions"><small>종가 자료 · 실시간 체결 미검증</small><button type="button" class="ghost small" data-watch-analyze="${escapeText(market)}" data-watch-code="${escapeText(watch.code)}">다음 장 전체 최신분석</button></div>
  </article>`;
 }
 function tradeUpdateAfterCloseWatchlist(){
  const store=tradeWatchStoreLoad(),status={};
  for(const market of ['KR','US']){
   const session=marketSession(market);
   if(session.open){status[market]='정규장 진행 중 · 저장된 전일 관찰목록은 당일 재검증용';continue}
   if(session.calendar_covered===false){status[market]='거래일 달력 미지원 · 다음 거래일 날짜 계산 보류';continue}
   if(session.state==='post_wait'){status[market]='정규장 종료 · 공식 종가 확정 대기';continue}
   const closeDate=tradeLatestCloseDate(market,session),nextDate=tradeNextTradingDate(market,closeDate);
   const fresh=allResults.filter(x=>itemMarket(x)===market&&String(x.price_as_of||'').slice(0,10)===closeDate&&Number(x.session_progress_pct||0)>=99);
   if(fresh.length){
    const rows=fresh.map(x=>tradeBuildWatchItem(x,closeDate,nextDate)).filter(Boolean).sort((a,b)=>b.score-a.score).slice(0,5);
    const old=store[market];
    if(!old||old.closeDate!==closeDate||old.analysisAt!==currentAnalysisData?.generated_at||JSON.stringify(old.items)!==JSON.stringify(rows)){
     store[market]={market,closeDate,nextSessionDate:nextDate,analysisAt:currentAnalysisData?.generated_at||'',savedAt:new Date().toISOString(),items:rows};
     tradeWatchStoreSave(store);
    }
    status[market]=`종가 자료 확인 · ${tradeDateLabel(closeDate)} 기준`;
   }else{
    status[market]=`종가 자료 대기 · 기준일 ${closeDate}`;
   }
  }
  return{store:tradeWatchStoreLoad(),status};
 }
 function tradeRenderNextWatchlist(){
  const result=tradeUpdateAfterCloseWatchlist(),store=result.store;
  for(const market of ['KR','US']){
   const box=$(`tradeNextWatchList${market}`),meta=$(`tradeNextWatchMeta${market}`),pack=store[market],session=marketSession(market);
   if(meta)meta.textContent=pack?`${result.status[market]} · 다음 거래일 ${tradeDateLabel(pack.nextSessionDate)}`:result.status[market];
   if(!box)continue;
   if(!pack){box.innerHTML='<div class="trade-empty">확정 종가 자료가 확인되면 관찰목록을 자동 편성합니다. 장중 데이터나 미완성 일봉은 관찰목록에 저장하지 않습니다.</div>';continue}
   const expired=tradeSessionDate(market)>pack.nextSessionDate;
   if(!pack.items?.length){box.innerHTML=expired?'<div class="trade-empty">이전 관찰목록의 유효 거래일이 지났습니다. 최신 종가 분석 후 새로 편성하세요.</div>':`<div class="trade-empty">${tradeDateLabel(pack.nextSessionDate)} 다음 거래일 기준으로 종가 추세를 확인했지만 관찰 기준을 통과한 종목이 없습니다.</div>`;continue}
   box.innerHTML=pack.items.map(x=>tradeWatchCard(x,session)).join('');
  }
  const summary=$('tradeNextWatchSummary');
  if(summary){const all=['KR','US'].map(m=>store[m]?.items?.length||0);summary.textContent=(store.KR||store.US)?`한국 ${all[0]}개 · 미국 ${all[1]}개 · 종가 기준`:'확정 종가 자료 대기';}
 }

 function tradeSplitText(item,key){
  const rows=item?.split_plan?.[key]||[];
  if(!rows.length)return key==='buy_tranches'?(item?.buy_rule||'분할매수 계획 미확인'):(item?.sell_plan||'분할매도 계획 미확인');
  return rows.map(z=>`${z.label||''} ${z.qty||0}주 ${z.price_krw?('@ '+tradePriceLabel(item,z.price_krw)):'(추세보유)'}`).join(' · ');
 }
 function tradeBuyCard(item){
  const ready=tradeBuyReady(item),status=tradeBuyStatus(item),market=itemMarket(item)==='US'?'미국':'한국';
  const kind=item.category==='ETF'?'ETF':'개별주',key=encodeURIComponent(resultKey(item));
  const quote=Number(item?.leader?.metrics?.quote_price||0),qty=Number(item.qty||0),session=sessionForItem(item);
  const invested=Number(item.invested_krw||qty*Number(item.entry_krw||0));
  const risk=Number(item.planned_risk_krw||item.expected_loss_krw||0);
  const quoteText=ready&&quote>0?tradeQuoteLabel(item,quote):tradePriceLabel(item,item.price_krw);
  const quoteLabel=ready?'검증 호가':session.state==='post_wait'?'마감 확정 대기 · 분석 기준가':session.open?'분석 기준가':'최근 확정 일봉 종가';
  const liveStamp=session.open&&tradeQuoteFresh(item),stampText=liveStamp?dateLabel(tradeStamp(item)):String(item.price_as_of||'').slice(0,10)||'미확인',stampLabel=liveStamp?'실시간 호가 시각':'일봉 기준일';
  const buyPlan=tradeSplitText(item,'buy_tranches'),sellPlan=tradeSplitText(item,'sell_tranches');
  const reason=ready?'정규장·실시간 호가·가격 일치·일봉 기준을 모두 확인했습니다.':tradeBuyWaitReason(item);
  return `<article class="trade-card trade-buy-card">
   <div class="trade-card-head"><div><span class="trade-market">${market} · ${kind}</span><h4>${escapeText(item.name||item.code)}</h4><small>${escapeText(item.code||'')} · ${escapeText(item.sector||'')}</small></div><span class="trade-state trade-${status.tone}">${escapeText(status.label)}</span></div>
   <div class="trade-order-grid">
    <div><span>${quoteLabel}</span><b>${escapeText(quoteText)}</b></div>
    <div><span>진입 참고가</span><b>${escapeText(tradePriceLabel(item,item.entry_krw))}</b></div>
    <div><span>1차 목표</span><b class="trade-positive">${escapeText(tradePriceLabel(item,item.target1_krw))}</b></div>
    <div><span>손절 기준</span><b class="trade-negative">${escapeText(tradePriceLabel(item,item.stop1_krw))}</b></div>
    <div><span>계산 수량</span><b>${qty>0?`${fmt(qty)}주`:'0주'}</b></div>
    <div><span>예상 매수금액</span><b>${escapeText(tradePriceLabel(item,invested))}</b></div>
    <div><span>1차 목표 예상이익</span><b class="trade-positive">${escapeText(tradePriceLabel(item,item.expected_profit_krw))}</b></div>
    <div><span>예상 손실 한도</span><b>${escapeText(tradePriceLabel(item,risk))}</b></div>
    <div><span>목표 손익비</span><b>1:${Number(item.rrr||0).toFixed(2)}</b></div>
   </div>
   <div class="trade-advice ${ready?'trade-advice-good':'trade-advice-warn'}"><b>${ready?'실행 판단':'대기 사유'}</b> · ${escapeText(reason)}</div>
   <div class="trade-split-lines"><div><b>분할매수</b><span>${escapeText(buyPlan)}</span></div><div><b>분할매도</b><span>${escapeText(sellPlan)}</span></div><div><b>진입시간</b><span>${escapeText(item.buy_time||'정규장 조건 확인')} · ${escapeText(item.time_zone_note||'')}</span></div></div>
   <div class="trade-card-actions"><button type="button" class="primary small" data-copy-buy="${key}" ${ready?'':'disabled'}>${ready?'매수 주문안 복사':'검증 완료 후 복사 가능'}</button><a href="${escapeText(chartLink(item))}" target="_blank" rel="noopener">시세·차트 확인 ↗</a></div>
   <small class="trade-stamp">${stampLabel}: ${escapeText(stampText)} · ${escapeText(session.label||'')}</small>
  </article>`;
 }
 function tradeBuyNote(item){
  const qty=Number(item.qty||0),invested=Number(item.invested_krw||qty*Number(item.entry_krw||0));
  return [
   '[매수 주문 참고 · 직접 주문]',
   `종목: ${item.name||item.code} (${item.code})`,
   `시장: ${itemMarket(item)==='US'?'미국':'한국'} · ${item.category==='ETF'?'ETF':'개별주'}`,
   `검증 호가: ${tradeQuoteLabel(item,item.leader?.metrics?.quote_price)}`,
   `진입 참고가: ${tradePriceLabel(item,item.entry_krw)}`,
   `수량 상한: ${qty}주`,
   `예상 매수금액: ${tradePriceLabel(item,invested)}`,
   `1차 목표: ${tradePriceLabel(item,item.target1_krw)}`,
   `손절 기준: ${tradePriceLabel(item,item.stop1_krw)}`,
   `예상 손실 한도: ${tradePriceLabel(item,item.planned_risk_krw||item.expected_loss_krw)}`,
   `손익비: 1:${Number(item.rrr||0).toFixed(2)}`,
   `검증 시각: ${tradeStamp(item)?dateLabel(tradeStamp(item)):'미확인'}`,
   '주의: 참고 계획이며 주문은 증권사에서 직접 입력합니다. 주문 직전 호가·수량·수수료·환율을 다시 확인하세요.'
  ].join('\n');
 }
 function tradeSellPercentQuantity(row,percent){
  const qty=Number(row?.qty||0);
  if(!Number.isFinite(qty)||qty<=0)return 0;
  if(rowIsUS(row,row.last?.item)&&!Number.isInteger(qty))return Math.min(qty,Math.round(qty*percent/100*1000)/1000);
  return Math.min(qty,Math.floor(qty*percent/100));
 }
 function tradeSellScenario(row,percent,metrics){
  const item=row?.last?.item,qty=tradeSellPercentQuantity(row,percent);
  if(!item||!metrics||qty<=0)return{qty:0,valueKrw:0,pnlKrw:0,nativeValue:null};
  const valueKrw=metrics.live*qty,avg=avgKrw(row,item);
  const pnlKrw=avg>0?(metrics.live-avg)*qty:null;
  const quote=Number(item?.leader?.metrics?.quote_price||0);
  const nativeValue=rowIsUS(row,item)&&quote>0?quote*qty:null;
  return{qty,valueKrw,pnlKrw,nativeValue};
 }
 function tradeSellStatus(review){
  const rank=Number(review?.rank||7);
  const map={
   1:{label:'손절 기준 도달 · 위험관리 검토',tone:'bad',advice:'검증 호가가 손절 기준 이하입니다. 추가매수는 중단하고 잔여 물량 정리 여부를 판단하세요.',defaultPct:100,defaultLabel:'전량 정리 시나리오'},
   2:{label:'비중 축소 검토',tone:'warn',advice:'위험 또는 제외 조건이 발생했습니다. 보유 비중을 줄이는 방안을 검토하세요.',defaultPct:50,defaultLabel:'50% 축소 시나리오'},
   3:{label:'1차 목표 도달 · 일부 익절 검토',tone:'good',advice:'검증 호가가 1차 목표에 도달했습니다. 일부 이익실현 후 잔여 물량의 추세손절을 검토하세요.',defaultPct:50,defaultLabel:'50% 익절 시나리오'},
   4:{label:'보유 유지 · 추가진입 별도 검토',tone:'good',advice:'검증 기준은 유지됩니다. 보유를 우선 검토하되 추가매수는 신규 진입 조건으로 별도 판단하세요.',defaultPct:0,defaultLabel:'보유 유지'},
   5:{label:'보유 관찰',tone:'neutral',advice:'목표·손절 사이 또는 추가 검증이 필요합니다. 가격과 거래량을 다시 확인하세요.',defaultPct:0,defaultLabel:'보유 관찰'},
   7:{label:'판단 보류 · 최신 검증 필요',tone:'neutral',advice:'평단·수량·시세 시각 또는 검증자료가 부족합니다. 최신분석을 먼저 실행하세요.',defaultPct:0,defaultLabel:'판단 보류'}
  };
  return map[rank]||map[7];
 }
 function tradeSellCard(row){
  const item=row?.last?.item,review=holdingReview(row),metrics=holdingRiskMetrics(row,NaN),status=tradeSellStatus(review);
  const id=String(row.id||''),qty=Number(row.qty||0),us=rowIsUS(row,item),quote=Number(item?.leader?.metrics?.quote_price||0);
  const avg=avgLabel(row,item),pnl=metrics&&avgKrw(row,item)>0?(metrics.live/avgKrw(row,item)-1)*100:(item?.held_action?.pnl_pct??null);
  const stamp=item?.leader?.metrics?.quote_time||row?.last?.at||'';
  const defaultPct=metrics?status.defaultPct:0,scenario=defaultPct?tradeSellScenario(row,defaultPct,metrics):null;
  const defaultText=scenario&&scenario.qty>0?
   `${scenario.qty}주 매도 · 예상금액 ${us?(scenario.nativeValue===null?'USD 금액 미확인':tradeQuoteLabel(item,scenario.nativeValue)+' · 약 '+fmt(Math.round(scenario.valueKrw))+'원'):`${fmt(Math.round(scenario.valueKrw))}원`} · 예상손익 ${scenario.pnlKrw===null?'미계산':pct(scenario.pnlKrw/Math.max(avgKrw(row,item)*scenario.qty,1)*100)}`:
   (defaultPct?'정수 주식 기준 계산 수량 0주 · 비율 또는 보유수량을 확인하세요.':`기본 판단: ${status.defaultLabel}. 매도 비율을 선택하면 예상 수량과 금액을 계산합니다.`);
  const controls=metrics?`<div class="trade-sell-controls"><div class="trade-sell-label">매도 수량 계산 · 기본 ${escapeText(status.defaultLabel)}</div><div class="trade-percent-buttons">${[25,50,75,100].map(p=>`<button type="button" class="ghost small ${p===defaultPct?'selected':''}" data-sell-pct="${p}" data-sell-id="${escapeText(id)}">${p}%</button>`).join('')}</div><div class="trade-sell-result" data-sell-result="${escapeText(id)}">${escapeText(defaultText)}</div><button type="button" class="secondary small" data-copy-sell="${escapeText(id)}" data-sell-copy-pct="${defaultPct}" ${scenario&&scenario.qty>0?'':'disabled'}>선택한 매도 주문안 복사</button></div>`:
   '<div class="trade-sell-controls trade-sell-unavailable">매도 수량·금액 계산 중단 · 검증된 최신 시세가 없습니다. 보유 종목 최신분석을 실행하세요.</div>';
  const quoteText=metrics&&quote>0?tradeQuoteLabel(item,quote):'검증 호가 미확인';
  const priceRows=metrics?`<div><span>검증 호가</span><b>${escapeText(quoteText)}</b></div><div><span>평단</span><b>${escapeText(avg)}</b></div><div><span>평가손익</span><b class="${pnl!==null&&pnl>=0?'trade-positive':'trade-negative'}">${pnl===null?'-':pct(pnl)}</b></div><div><span>보유 수량</span><b>${escapeText(String(qty))}주</b></div><div><span>손절 기준</span><b class="trade-negative">${escapeText(tradePriceLabel(item,item?.stop1_krw))}</b></div><div><span>1차 목표</span><b class="trade-positive">${escapeText(tradePriceLabel(item,item?.target1_krw))}</b></div>`:
   `<div><span>평단</span><b>${escapeText(avg)}</b></div><div><span>보유 수량</span><b>${escapeText(String(qty))}주</b></div><div><span>최근 분석</span><b>${escapeText(row?.last?.at?dateLabel(row.last.at):'없음')}</b></div><div><span>검증 상태</span><b>시세·시간 확인 필요</b></div>`;
  return `<article class="trade-card trade-sell-card">
   <div class="trade-card-head"><div><span class="trade-market">${us?'미국':'한국'} · 보유 종목</span><h4>${escapeText(row.name||item?.name||row.code||row.query||'이름 미확인')}</h4><small>${escapeText(row.code||item?.code||row.query||'')}</small></div><span class="trade-state trade-${status.tone}">${escapeText(status.label)}</span></div>
   <div class="trade-order-grid">${priceRows}</div>
   <div class="trade-advice ${status.tone==='bad'?'trade-advice-bad':status.tone==='good'?'trade-advice-good':'trade-advice-warn'}"><b>판단 근거</b> · ${escapeText(review.reason||status.advice)}<br><span>${escapeText(status.advice)}</span></div>
   ${item?.held_action?.action?`<div class="trade-secondary-signal">일봉 보조판정: <b>${escapeText(item.held_action.action)}</b> · ${escapeText(item.held_action.reason||'')}</div>`:''}
   ${controls}
   <div class="trade-card-actions"><a href="${item?escapeText(chartLink(item)):'#'}" target="_blank" rel="noopener">${item?'시세·차트 확인 ↗':'차트 확인 불가'}</a><button type="button" class="ghost small" data-trade-refresh-holding="${escapeText(id)}">이 종목 최신분석</button></div>
   <small class="trade-stamp">보유 평단·수량은 등록값 · 검증 시각: ${escapeText(stamp?dateLabel(stamp):'미확인')} · 실제 체결·주문 아님</small>
  </article>`;
 }
 function tradeSellNote(row,metrics,percent){
  const item=row?.last?.item,scenario=tradeSellScenario(row,percent,metrics);
  const quote=Number(item?.leader?.metrics?.quote_price||0);
  const valueText=rowIsUS(row,item)?
   `${scenario.nativeValue===null?'USD 금액 미확인':tradeQuoteLabel(item,scenario.nativeValue)} · 원화환산 약 ${fmt(Math.round(scenario.valueKrw))}원`:
   `${fmt(Math.round(scenario.valueKrw))}원`;
  return [
   '[매도 주문 참고 · 직접 주문]',
   `종목: ${row.name||item?.name||row.code} (${row.code||item?.code||''})`,
   `시장: ${rowIsUS(row,item)?'미국':'한국'}`,
   `검증 호가: ${tradeQuoteLabel(item,quote)}`,
   `선택 비율: ${percent}%`,
   `매도 수량: ${scenario.qty}주 / 보유 ${row.qty}주`,
   `예상 매도금액: ${valueText}`,
   `평단: ${avgLabel(row,item)}`,
   `예상 손익(원화 환산): ${scenario.pnlKrw===null?'미계산':(scenario.pnlKrw>=0?'+':'')+fmt(Math.round(scenario.pnlKrw))+'원'}`,
   `판단 기준: ${holdingReview(row).label}`,
   `검증 시각: ${item?.leader?.metrics?.quote_time?dateLabel(item.leader.metrics.quote_time):'미확인'}`,
   '주의: 참고 계획이며 주문은 증권사에서 직접 입력합니다. 주문 직전 잔고·호가·수수료·세금을 확인하세요.'
  ].join('\n');
 }
 async function copyTradeText(text){
  try{
   if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text)}
   else{
    const area=document.createElement('textarea');area.value=text;area.setAttribute('readonly','');area.style.position='fixed';area.style.opacity='0';document.body.appendChild(area);area.select();
    const ok=document.execCommand?.('copy');area.remove();if(!ok)throw new Error('복사 권한이 없습니다.');
   }
   const status=$('tradeDecisionStatus');if(status)status.textContent='주문 참고 내용이 복사되었습니다. 증권사 주문창에서 가격·수량을 다시 확인하세요.';
  }catch(e){const status=$('tradeDecisionStatus');if(status)status.textContent='복사할 수 없습니다. 화면의 가격·수량을 직접 확인해 입력하세요.'}
 }
 function renderTradeDecision(){
  const root=$('tradeDecisionSection');if(!root)return;
  const generated=currentAnalysisData?.generated_at||'';
  tradeRenderSessionGuide();tradeRenderNextWatchlist();
  const meta=$('tradeDecisionMeta');
  if(meta)meta.textContent=`시장 분석: ${generated?dateLabel(generated):'최신 분석 전'} · ${sessionSummary()} · 장중에는 실시간 호가 검증, 장 마감 후에는 확정 종가·추세 관찰목록을 표시합니다.`;
  const candidates=allResults.filter(x=>x?.ok&&['buy','queue','watch'].includes(candidateTier(x)));
  const tierOrder={buy:0,queue:1,watch:2};
  const sortCandidates=(items)=>[...items].sort((a,b)=>Number(tradeBuyReady(b))-Number(tradeBuyReady(a))||
   (tierOrder[candidateTier(a)]??9)-(tierOrder[candidateTier(b)]??9)||scoreItem(b)-scoreItem(a));
  const kr=sortCandidates(candidates.filter(x=>itemMarket(x)==='KR')).slice(0,6);
  const us=sortCandidates(candidates.filter(x=>itemMarket(x)==='US')).slice(0,6);
  const ready=candidates.filter(tradeBuyReady).length,qualified=candidates.filter(x=>candidateTier(x)==='buy').length;
  const queued=candidates.filter(x=>candidateTier(x)==='queue').length,watch=candidates.filter(x=>candidateTier(x)==='watch').length;
  const buySummary=$('tradeBuySummary');
  if(buySummary)buySummary.innerHTML=`즉시 매수 검토 <b>${ready}개</b> · 모델 기준통과 <b>${qualified}개</b> · 위험한도 대기 <b>${queued}개</b> · 관찰 <b>${watch}개</b>`;
  const krBox=$('tradeBuyListKR'),usBox=$('tradeBuyListUS');
  if(krBox)krBox.innerHTML=kr.length?kr.map(tradeBuyCard).join(''):'<div class="trade-empty">현재 한국 시장에 매수 기준통과·관찰 후보가 없습니다. 최신 시장분석 후 다시 확인하세요.</div>';
  if(usBox)usBox.innerHTML=us.length?us.map(tradeBuyCard).join(''):'<div class="trade-empty">현재 미국 시장에 매수 기준통과·관찰 후보가 없습니다. 미국 정규장 시세를 확인한 뒤 다시 분석하세요.</div>';
  const sellBox=$('tradeSellList'),sellSummary=$('tradeSellSummary');
  if(!accountConnected){
   if(sellSummary)sellSummary.textContent='개인 계정을 연결해야 보유 종목별 매도 판단을 안전하게 표시할 수 있습니다.';
   if(sellBox)sellBox.innerHTML='<div class="trade-empty">🔒 개인 계정 연결 후 보유 종목을 등록하세요. 평단·수량을 저장하고 각 종목의 최신분석을 실행하면 매도·보유 판단과 매도 수량 계산이 표시됩니다. <button type="button" class="secondary small" data-trade-go-portfolio>내 종목 센터 열기</button></div>';
   return;
  }
  const held=portfolioLoad().filter(row=>row.type==='held');
  if(sellSummary)sellSummary.innerHTML=`보유 종목 <b>${held.length}개</b> · 시세 검증 통과 <b>${held.filter(row=>holdingRiskMetrics(row,NaN)).length}개</b> · 판단 보류 <b>${held.filter(row=>holdingReview(row).rank===7).length}개</b>`;
  if(sellBox)sellBox.innerHTML=held.length?held.map(tradeSellCard).join(''):'<div class="trade-empty">등록된 보유 종목이 없습니다. 내 종목 센터에서 종목명·평단·수량을 입력하세요.</div>';
 }
 function findHolding(id){return portfolioLoad().find(row=>String(row.id||'')===String(id||''))}
 function bindTradeActions(){
  const root=$('tradeDecisionSection');if(!root||root.dataset.bound==='1')return;root.dataset.bound='1';
  root.addEventListener('click',event=>{
   const target=event.target;
   const refreshMarket=target.closest?.('#tradeRefreshMarketBtn');
   if(refreshMarket){$('analyzeBtn')?.click();return}
   const refreshHoldings=target.closest?.('#tradeRefreshHoldingsBtn');
   if(refreshHoldings){$('portfolioRefresh')?.click();return}
   const goPortfolio=target.closest?.('[data-trade-go-portfolio]');
   if(goPortfolio){if(window.StockScreens?.openSection)window.StockScreens.openSection('portfolioCenter');else $('portfolioCenter')?.scrollIntoView({behavior:'smooth'});return}
   const copyBuy=target.closest?.('[data-copy-buy]');
   if(copyBuy){const key=decodeURIComponent(copyBuy.dataset.copyBuy||'');const item=allResults.find(x=>resultKey(x)===key);if(item&&tradeBuyReady(item))copyTradeText(tradeBuyNote(item));else{const s=$('tradeDecisionStatus');if(s)s.textContent='최신 검증이 만료되었습니다. 시장 최신분석을 다시 실행하세요.'}return}
   const sellPct=target.closest?.('[data-sell-pct]');
   if(sellPct){
    const row=findHolding(sellPct.dataset.sellId),metrics=row?holdingRiskMetrics(row,NaN):null,percent=Number(sellPct.dataset.sellPct);
    const card=sellPct.closest('.trade-sell-card'),result=card?.querySelector('[data-sell-result]'),copy=card?.querySelector('[data-copy-sell]');
    if(!row||!metrics||![25,50,75,100].includes(percent)){if(result)result.textContent='최신 시세 검증이 만료되었습니다. 다시 분석하세요.';if(copy)copy.disabled=true;return}
    const scenario=tradeSellScenario(row,percent,metrics),item=row.last?.item,us=rowIsUS(row,item);
    if(result)result.textContent=scenario.qty>0?
     `${scenario.qty}주 매도 · 예상금액 ${us?(scenario.nativeValue===null?'USD 금액 미확인':tradeQuoteLabel(item,scenario.nativeValue)+' · 약 '+fmt(Math.round(scenario.valueKrw))+'원'):`${fmt(Math.round(scenario.valueKrw))}원`} · 예상손익 ${scenario.pnlKrw===null?'미계산':pct(scenario.pnlKrw/Math.max(avgKrw(row,item)*scenario.qty,1)*100)}`:
     '정수 주식 기준 0주입니다. 더 높은 비율을 선택하거나 보유 수량을 확인하세요.';
    if(copy){copy.dataset.sellCopyPct=String(percent);copy.disabled=scenario.qty<=0}
    card?.querySelectorAll('[data-sell-pct]').forEach(button=>button.classList.toggle('selected',button===sellPct));
    return;
   }
   const copySell=target.closest?.('[data-copy-sell]');
   if(copySell){const row=findHolding(copySell.dataset.copySell),percent=Number(copySell.dataset.sellCopyPct),metrics=row?holdingRiskMetrics(row,NaN):null;if(row&&metrics&&percent>0)copyTradeText(tradeSellNote(row,metrics,percent));else{const s=$('tradeDecisionStatus');if(s)s.textContent='매도안 복사 전 최신 보유종목 분석이 필요합니다.'}return}
   const watchAnalyze=target.closest?.('[data-watch-analyze]');
   if(watchAnalyze){
    const status=$('tradeDecisionStatus');if(status)status.textContent='관찰 종목을 포함한 한국·미국 시장 전체 최신분석을 시작합니다. 완료 후 실시간 호가·주도주·위험검증을 다시 확인하세요.';
    $('tradeRefreshMarketBtn')?.click();
    return;
   }
   const refreshOne=target.closest?.('[data-trade-refresh-holding]');
   if(refreshOne){const row=findHolding(refreshOne.dataset.tradeRefreshHolding);if(row){const old=$('tradeDecisionStatus');if(old)old.textContent=`${row.name||row.code||row.query} 최신분석을 시작합니다.`;refreshOne.disabled=true;refreshOne.textContent='분석중…';analyzePortfolioRow(row,true).then(()=>{renderPortfolio();refreshOne.disabled=false;refreshOne.textContent='이 종목 최신분석'}).catch(()=>{refreshOne.disabled=false;refreshOne.textContent='이 종목 최신분석'})}return}
  });
 }
 window.renderTradeDecision=renderTradeDecision;
 bindTradeActions();
 renderTradeDecision();
})();
