(()=> {
 const groups={
 home:['workbenchSection','answerCard','finalActionSection','topPick','noBuyCard','homeSection','summaryRow'],
 trade:['tradeDecisionSection'],
 leaders:['leaderSection','scalpFocusSection'],
 surge:['surgeRadarSection'],
 search:['liveSearchSection'],
 reports:['autoReportSection','promptCenterSection'],
 etf:['etfDiscoverySection','etfFocusSection'],
 portfolio:['portfolioCenter','accumulationSection'],
 results:['buyFocusSection','budgetTopSection','resultsSection','status','cards'],
 performance:['autoStrategySection','strategyDashboardSection','performanceSection','feedbackSection','qualitySection','sectorSection'],
 settings:['moneySection','settingsSection']
 };
 const labels={home:'종합 현황',trade:'매수·매도',leaders:'주도주',surge:'급등주',search:'종목 검색',reports:'상세 리포트',etf:'ETF',portfolio:'보유 종목',results:'추천 종목',performance:'성과 검증',settings:'설정'};
 const shell=document.querySelector('main.shell'),nav=document.querySelector('.screen-nav');
 if(!shell||!nav)return;
 const sections=Array.from(shell.children),lookup=new Map(Object.entries(groups).flatMap(([k,ids])=>ids.map(id=>[id,k])));
 let active='';
 function show(key,push=true){
  if(!groups[key])key='home';
  if(active===key)return;
  active=key;
  sections.forEach(el=>{el.classList.toggle('screen-inactive',(lookup.get(el.id)||'settings')!==key)});
  nav.querySelectorAll('button').forEach(b=>{const selected=b.dataset.screen===key;b.classList.toggle('selected',selected);if(selected)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
  if(push&&location.hash!=='#screen-'+key)history.pushState(null,'','#screen-'+key);
  window.scrollTo(0,0);
 }
 Object.entries(labels).forEach(([key,label])=>{const b=document.createElement('button');b.type='button';b.dataset.screen=key;b.textContent=label;b.onclick=()=>show(key);nav.appendChild(b)});
 window.StockScreens={show,openSection:id=>{const key=lookup.get(id);if(key){show(key);return true}return false}};
 const sync=()=>show(location.hash.startsWith('#screen-')?location.hash.slice(8):'home',false);
 window.addEventListener('popstate',sync);window.addEventListener('hashchange',sync);sync();
})();
