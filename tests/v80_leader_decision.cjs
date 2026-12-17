const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync('static/market_leader.js','utf8');
const start = source.indexOf('function leaderDecision(r)');
const end = source.indexOf('function leaderDecisionMarkup(r)',start);
assert(start >= 0 && end > start);
let open = true;
const context = vm.createContext({marketSession:()=>({open})});
vm.runInContext(source.slice(start,end),context);
const row = {market:'US',state:'review',coverage_points:80,score:85,gates:['bars','fresh_daily','live_quote','quote_price','quote_alignment'].map(key=>({key,status:'PASS'})),evaluated_at:new Date().toISOString(),metrics:{price:100,pivot:105,last_bar_date:'2026-12-16'}};
const decide = context.leaderDecision;
assert.match(decide(row).label,/조건부 매수/);
assert.equal(decide({...row,metrics:{...row.metrics,price:null}}).blocked,true);
assert.equal(decide({...row,metrics:{...row.metrics,pivot:0}}).blocked,true);
assert.match(decide({...row,state:'watch'}).label,/관심 종목/);
assert.match(decide({...row,evaluated_at:'invalid'}).label,/갱신 필요/);
assert.match(decide({...row,evaluated_at:new Date(Date.now()-240000).toISOString()}).label,/갱신 필요/);
open=false;
assert.match(decide(row).label,/장 마감/);
assert.equal(decide(row).rank,7);
open=true;
for(const [state,rank] of [['breakout_wait',3],['pullback',4],['watch',5],['excluded',6],['unverified',7]])assert.equal(decide({...row,state}).rank,rank);
assert.equal(decide({...row,score:90}).rank,1);
assert.equal(decide(row).rank,2);
assert.equal(decide({...row,gates:[]}).rank,7);
assert.equal(decide({...row,gates:[...row.gates,{key:'risk',status:'FAIL'}]}).rank,7);
assert.equal(decide({...row,evaluated_at:new Date(Date.now()+10000).toISOString()}).rank,7);
console.log('V80 leader decision: 7 assertions passed');

const scenario = context.leaderRiskScenario(row);
assert.equal(scenario.entry,105);
assert.equal(scenario.stop,101.85);
assert.equal(scenario.target2,111.3);
assert.equal(context.leaderRiskScenario(row,0),null);
assert.equal(context.leaderRiskScenario({...row,metrics:{}}),null);
console.log('V80 risk scenario assertions passed');

const atrRow={...row,metrics:{...row.metrics,atr_pct:2}};
const atr=context.leaderAtrScenario(atrRow);
assert.equal(atr.atr,2);
assert.equal(atr.stop,101);
assert.equal(atr.target1,109);
assert.equal(atr.target2,113);
for(const pct of [null,0,-1,Infinity,100])assert.equal(context.leaderAtrScenario({...atrRow,metrics:{...atrRow.metrics,atr_pct:pct}}),null);
assert.equal(context.leaderAtrScenario(row),null);
console.log('ATR scenario assertions passed');

const app=fs.readFileSync('static/app.js','utf8');
context.sessionForItem=()=>({open,calendar_covered:true});
vm.runInContext(app.slice(app.indexOf('function reportVerdict('),app.indexOf('function reportProsCons(')),context);
for(const state of ['review','breakout_wait','pullback','watch','excluded','unverified']){
 const leader={...row,state};
 const d=decide(leader),v=context.reportVerdict({leader},99);
 assert.equal(v.rank,d.rank);assert.equal(v.color,d.color);assert.equal(v.label,d.label);
}
assert.equal(context.reportVerdict({},99).rank,7);
open=false;
assert.equal(context.reportVerdict({leader:row},99).rank,7);
console.log('Shared report decision palette assertions passed');

vm.runInContext(app.slice(app.indexOf('function unifiedDecision('),app.indexOf('function applyDecisionDesign(')),context);
open=true;
assert.equal(context.unifiedDecision({ok:true,leader:row}).color,decide(row).color);
assert.equal(context.unifiedDecision({ok:true}).rank,7);
assert.equal(context.unifiedDecision({ok:true,hard_block:true,leader:row}).rank,7);
assert.equal(context.unifiedDecision({ok:false,leader:row}).rank,7);
console.log('Main card shared decision assertions passed');

vm.runInContext(app.slice(app.indexOf('function priceRoleColor('),app.indexOf('function renderBudgetTop(')),context);
assert.equal(context.priceRoleColor('entry'),'#0e7490');
assert.equal(context.priceRoleColor('target'),'#b91c1c');
assert.equal(context.priceRoleColor('stop'),'#2563eb');
for(const v of [null,undefined,'',0,NaN,Infinity])assert.equal(context.pnlColor(v),'#64748b');
assert.equal(context.pnlColor(1),'#b91c1c');
assert.equal(context.pnlColor(-1),'#2563eb');
const cells={};context.reportNative=(_,v)=>String(v);
context.renderPriceMap({querySelector:k=>cells[k]??={style:{}}},{target1_krw:120,stop1_krw:90});
assert.equal(cells['.pm-t1'].textContent,'120');
assert.equal(cells['.pm-x1'].textContent,'90');
assert.equal(cells['.pm-t2'].textContent,'미확인');
console.log('Price map and portfolio semantic colors passed');

const diagram=context.leaderScenarioChart(atr,'US');
assert.match(diagram,/실제 시세 차트 아님/);
for(const color of ['#2563eb','#0e7490','#b91c1c'])assert(diagram.includes(color));
assert.equal(context.leaderScenarioChart(null,'US'),'');
assert.equal(context.leaderScenarioChart({...atr,stop:atr.entry},'US'),'');
console.log('Scenario diagram color and invalid data checks passed');

vm.runInContext(app.slice(app.indexOf('function holdingReview('),app.indexOf('function holdingRiskMetrics(')),context);
open=true;
const now=Date.now(),stamp=new Date(now).toISOString();
const holding={type:'held',qty:10,avg:95,last:{at:stamp,item:{ok:true,price_krw:100,price_native:100,stop1_krw:90,target1_krw:110,leader:{...row,evaluated_at:stamp,metrics:{...row.metrics,quote_time:stamp,quote_price:100}}}}};
const hr=context.holdingReview;
assert.equal(hr(holding,now).rank,4);
for(const [changes,rank] of [[{stop1_krw:100},1],[{hard_block:true},2],[{target1_krw:100},3],[{leader:null},7],[{price_native:0},7],[{stop1_krw:0},7]]){
 assert.equal(hr({...holding,last:{...holding.last,item:{...holding.last.item,...changes}}},now).rank,rank);
}
assert.equal(hr(holding,now+180001).rank,7);
assert.equal(hr({...holding,qty:0},now).rank,7);
open=false;assert.equal(hr(holding,now).rank,7);
console.log('Holding review verification and risk priority passed');

open=true;
vm.runInContext(app.slice(app.indexOf('function holdingRiskMetrics('),app.indexOf('function holdingReviewMarkup(')),context);
const hm=context.holdingRiskMetrics(holding,2000,now);
assert.equal(hm.value,1000);assert.equal(hm.risk,100);assert.equal(hm.weight,50);
assert.equal(context.holdingRiskMetrics(holding,2000,now+180001),null);
assert.equal(context.holdingRiskMetrics(holding,500,now).weight,null);
assert.equal(context.holdingSaleScenario(7,50),3);
assert.equal(context.holdingSaleScenario(7,100),7);
assert.equal(context.holdingSaleScenario(7,101),null);
console.log('Holding exposure and hypothetical sale quantities passed');

vm.runInContext(app.slice(app.indexOf('function holdingHistoryUpdate('),app.indexOf('function holdingHistoryKey(')),context);
const hrow={...holding,id:'a',market:'KR',last:{...holding.last,item:{...holding.last.item,code:'TEST',market:'KR'}}};
const h1=context.holdingHistoryUpdate([],hrow,now);
assert.equal(h1.length,1);assert.equal(h1[0].returnPct,null);
assert.equal(context.holdingHistoryUpdate(h1,hrow,now),h1);
const later=now+60000,iso=new Date(later).toISOString();
const next={...hrow,last:{at:iso,item:{...hrow.last.item,price_krw:111,price_native:111,leader:{...hrow.last.item.leader,evaluated_at:iso,metrics:{...hrow.last.item.leader.metrics,quote_time:iso,quote_price:111}}}}};
const h2=context.holdingHistoryUpdate(h1,next,later);
assert.equal(h2.length,2);assert.equal(h2[1].hit,'target');assert(Math.abs(h2[1].returnPct-11)<1e-9);
assert.equal(context.holdingHistoryUpdate(h2,next,later+180001),h2);
assert.equal(context.holdingHistoryUpdate(h1,{...next,id:'b'},later)[1].returnPct,null);
console.log('Holding observation deduplication, target and isolation checks passed');

vm.runInContext(app.slice(app.indexOf('function holdingHistoryStats('),app.indexOf('function holdingStatsMarkup(')),context);
const stats=context.holdingHistoryStats(h2,7,later);
assert.equal(stats.count,2);assert.equal(stats.observed,1);assert.equal(stats.target,1);assert(Math.abs(stats.avg-11)<1e-9);
assert.equal(context.holdingHistoryStats(h2,7,later+8*86400000).count,0);
assert.equal(context.holdingHistoryStats([],30,later).avg,null);
console.log('Holding history period statistics passed');

vm.runInContext(app.slice(app.indexOf('function holdingStatsChart('),app.indexOf('function holdingStatsMarkup(')),context);
assert.match(context.holdingStatsChart(stats),/목표 1건 손절 0건 미관측 1건/);
assert.match(context.holdingStatsChart({count:0}),/관측 기록 없음/);
console.log('Observation chart checks passed');
