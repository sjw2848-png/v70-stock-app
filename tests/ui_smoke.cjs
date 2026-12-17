const {JSDOM}=require('jsdom'),fs=require('fs'),assert=require('assert');
const path=require('path'),os=require('os'),cp=require('child_process');const root=path.resolve(__dirname,'..');const temp=fs.mkdtempSync(path.join(os.tmpdir(),'v78-ui-'));cp.execFileSync(process.env.PYTHON||'python',[path.join(__dirname,'make_ui_fixtures.py'),temp],{cwd:root});
const rows=JSON.parse(fs.readFileSync(path.join(temp,'fixtures.json'),'utf8'));
const html=fs.readFileSync(path.join(temp,'index.html'),'utf8');
const dom=new JSDOM(html,{url:'https://example.test/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window,errors=[],requests=[];w.addEventListener('error',e=>errors.push(e.message));w.HTMLElement.prototype.scrollIntoView=()=>{};w.URL.createObjectURL=()=> 'blob:mock';w.URL.revokeObjectURL=()=>{};w.matchMedia=()=>({matches:false,addListener(){}});w.alert=()=>{};w.confirm=()=>true;
const sessions={KR:{market:'KR',open:false,state:'closed',label:'휴장',local_time:'16:00',calendar_covered:true},US:{market:'US',open:true,state:'regular',label:'정규장 거래중',local_time:'10:00',calendar_covered:true}};
const item=m=>({ok:true,code:m==='US'?'NVDA':'005930',name:m==='US'?'NVIDIA':'삼성전자',market:m,category:m,currency:m==='US'?'USD':'KRW',price_native:m==='US'?102.5:10250,price_krw:m==='US'?143500:10250,entry_krw:m==='US'?141400:10100,target1_krw:m==='US'?155400:11100,stop1_krw:m==='US'?137200:9800,rrr:2,opportunity_score:80,momentum:80,data_quality:{score:100},rvol:2,rsi:60,qty:2,qty_capacity:2,opportunity_eligible:true,risk_flags:[],theme_tags:[],split_plan:{},recent5_pct:5,current_day_pct:2.5});
w.fetch=async(url,opts={})=>{const path=new URL(url,w.location.href).pathname;let body=JSON.parse(opts.body||'{}'),d={ok:true},status=200;requests.push([path,body]);if(path==='/health')d={ok:true,version:'V78.14.0',sessions};else if(path==='/api/analyze'){d={ok:false,error:'mock unavailable bootstrap analysis'};status=502}
else if(path==='/api/surge-stocks')d={ok:true,items:rows.map(r=>({market:r.market,code:r.code,name:r.name,price:r.metrics.price,volume:4e6,turnover_native:r.metrics.price*4e6,turnover_krw:r.metrics.price*4e6,change_pct:8,source:'mock'})),near_items:[],errors:[],filters:{min_change_pct:2,min_turnover_eok:10},sessions,generated_at:new Date().toISOString()};
else if(path==='/api/leader-scan')d={ok:true,items:rows,errors:[],sessions,scope_note:'표본 조회',generated_at:new Date().toISOString()};
else if(path==='/api/leader-item')d={ok:true,data:rows.find(r=>r.market===body.market)};
else if(path==='/api/leader-replay'){const r=rows.find(r=>r.market===body.market);d={ok:true,matched:true,input_sha256:r.input_sha256}}
else if(path==='/api/leader-validate')d={ok:true,data:{note:'technical only',sample:2,mean_net_pct:1,positive_rate_pct:50}};
else if(path==='/api/search')d={ok:true,item:item(body.market_hint==='US'||body.query==='NVDA'?'US':'KR'),sessions};
else if(path==='/api/fundamentals')d={ok:true,data:{revenue_growth:.3,earnings_growth:.4,outlook_score:80,currency:body.market==='US'?'USD':'KRW'}};
else if(path==='/api/issues')d={ok:true,data:{items:[],news_score:0}};
else if(path==='/api/symbols')d={ok:true,items:[{code:'NVDA',name:'NVIDIA',market:'US',type:'주식',exchange:'NMS'}]};
return {ok:status<400,status,json:async()=>d}};
const vm=require('vm');const ctx=dom.getInternalVMContext();const run=code=>new vm.Script(code).runInContext(ctx);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{run(fs.readFileSync(path.join(root,'static/app.js'),'utf8'));run(fs.readFileSync(path.join(root,'static/market_leader.js'),'utf8'));await wait(900);
assert.equal(errors.length,0,errors.join('\n'));
assert.equal(w.document.querySelector('#surgeList .market-heading').textContent.includes('미국'),true);
assert.equal(w.document.querySelectorAll('#surgeList .surge-item').length,2);
await w.V78Leader.refresh();assert.equal(w.document.querySelectorAll('.leader-item').length,2);
assert.equal(w.document.querySelector('#leaderList .market-heading').textContent.includes('US-LEADER'),true);
let button=w.document.querySelector('[data-leader-replay="US:NVDA"]');button.click();await wait(30);assert(w.document.querySelector('[data-result="US:NVDA"]').textContent.includes('일치'));
button=w.document.querySelector('[data-leader-backtest="US:NVDA"]');button.click();await wait(30);assert(w.document.querySelector('[data-result="US:NVDA"]').textContent.includes('technical only'));
w.document.querySelector('#promptCompany').value='NVDA';w.document.querySelector('#promptCompany').dispatchEvent(new w.Event('input',{bubbles:true}));assert(w.document.querySelector('#promptGrid').textContent.includes('NVDA'));
w.document.querySelector('#promptMarket').value='US';await w.generateDirectCompany();assert.equal(w.document.querySelectorAll('#directCompanyReport .report-15>div').length,15);assert(w.document.querySelector('#directCompanyReport').textContent.includes('$102.5'));assert(w.document.querySelector('#directCompanyReport').textContent.includes('근거확보'));
w.document.querySelector('#promptCompany').value='삼성전자';w.document.querySelector('#promptCompany').dispatchEvent(new w.Event('input'));assert.equal(w.document.querySelector('#directCompanyReport').innerHTML,'');
run("allResults=[{..."+JSON.stringify(item('KR'))+"},{..."+JSON.stringify(item('US'))+"}];");
const pool=w.reportCandidatePool(4);assert(pool.some(r=>r.market_hint==='KR')&&pool.some(r=>r.market_hint==='US'));run('accountConnected=false');
await w.generateAutoReport({skipEnsure:true});assert.equal(w.document.querySelectorAll('#autoReportList .market-heading').length,2);assert(w.document.querySelector('#autoReportList .market-heading').textContent.includes('미국'));
// High score with missing fundamentals or risk never promotes a report.
let v=w.reportVerdict(item('US'),99);assert.equal(v.rank,7);assert.equal(v.color,'#64748b');assert.match(v.label,/분석 보류/);
assert.equal(errors.length,0,errors.join('\n'));console.log('UI DOM flows PASS: radar market order, leader rows, replay, backtest, company input, 15 sections, USD, invalidation, dual-market report, unknown gates.');
dom.window.close();fs.rmSync(temp,{recursive:true,force:true});})().catch(e=>{console.error(e);dom.window.close();fs.rmSync(temp,{recursive:true,force:true});process.exitCode=1});
