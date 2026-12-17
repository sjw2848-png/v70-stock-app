const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
function element(id=''){return {id,dataset:{},children:[],attrs:{},classList:{values:new Set(),toggle(k,v){v?this.values.add(k):this.values.delete(k)}},setAttribute(k,v){this.attrs[k]=v},removeAttribute(k){delete this.attrs[k]},appendChild(x){this.children.push(x)},querySelectorAll(){return this.children}}}
const shell=element(),nav=element(),home=element('answerCard'),report=element('promptCenterSection'),portfolio=element('portfolioCenter');
portfolio.hidden=true;report.value='retained';shell.children=[home,report,portfolio];
const location={hash:''},events={},history={pushState(a,b,h){location.hash=h}},window={scrollTo(){},addEventListener(k,v){events[k]=v}};
vm.runInNewContext(fs.readFileSync('static/navigation.js','utf8'),{document:{querySelector:s=>s==='main.shell'?shell:nav,createElement:()=>element()},window,location,history});
assert.equal(nav.children.length,10);
assert.equal(home.classList.values.has('screen-inactive'),false);
assert.equal(report.classList.values.has('screen-inactive'),true);
assert.equal(window.StockScreens.openSection('promptCenterSection'),true);
assert.equal(location.hash,'#screen-reports');
assert.equal(report.classList.values.has('screen-inactive'),false);
assert.equal(home.classList.values.has('screen-inactive'),true);
assert.equal(report.value,'retained');
assert.equal(portfolio.hidden,true);
location.hash='#screen-home';events.popstate();
assert.equal(home.classList.values.has('screen-inactive'),false);
assert.equal(window.StockScreens.openSection('unknown'),false);
console.log('Navigation smoke assertions passed');
