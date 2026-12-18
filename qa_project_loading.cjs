const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(__dirname + '/app.js', 'utf8');
const start = src.indexOf('  async function requestJsonTarget');
const end = src.indexOf('  function showLoadFailure', start);
assert(start >= 0 && end > start);
const target = 'https://feed-api.indigo-dm.ru/data/projects/orion/inventory.json?v=42';
const mirror = target.replace('feed-api.indigo-dm.ru','indigo-feed-studio-gateway.pages.dev');
const backup = 'https://raw.githubusercontent.com/backup';
async function check(modes, expected) {
  const calls = [];
  let aborted = 0;
  const ctx = vm.createContext({
    absoluteUrl: url => url, AbortController, clearTimeout,
    setTimeout: (fn, ms) => setTimeout(fn, ms / 100),
    fetch: async (url, {signal}) => {
      const mode = modes[calls.length];
      calls.push(url);
      if (mode === 'error') throw Error('offline');
      return {ok:true, text: async () => {
        if (mode === 'stall') return new Promise((resolve,reject) => {
          signal.addEventListener('abort', () => { aborted++; reject(Error('aborted')); });
        });
        return mode === 'broken' ? '{"items":' : JSON.stringify({url});
      }};
    }
  });
  const load = vm.runInContext(src.slice(start,end)+'\nrequestJson',ctx);
  const task = load(target,'inventory.json',backup);
  if (expected) assert.equal((await task).url,expected);
  else await assert.rejects(task,/inventory.json.*Время ожидания/);
  assert.deepEqual(calls,[target,mirror,backup].slice(0,modes.length));
  assert.equal(aborted,modes.filter(m=>m==='stall').length);
}
(async()=>{
  await check(['ok'],target);
  await check(['stall','ok'],mirror);
  await check(['broken','error','ok'],backup);
  await check(['stall','stall','stall'],null);
  console.log('Project load failover OK');
})().catch(error=>{console.error(error);process.exitCode=1;});

// A response for the previous project must never replace the new project's hint.
(async()=>{
  const button = {classList:{add(){}}};
  const saved = new Map();
  const previous = {project:'orion',request:'old',status:'building'};
  const state = {project:{slug:'orion'},feedRefreshOperation:previous,feedRefreshBusy:true};
  const test = {state, $:id=>id==='#refresh-profitbase'?button:null,uploadServiceUrl:()=>true,
    localStorage:{getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)},
    window:{FEED_STUDIO_CREDENTIAL:{get:()=> 'mock'}},serviceEndpoint:v=>v,formatDateTime:v=>v,
    fetch:async()=>({ok:true,json:async()=>({status:'failed',message:'old error'})})};
  const key = src.match(/var feedRefreshKey = .*;/)[0];
  vm.runInNewContext(key+'\n'+src.slice(src.indexOf('  function stopFeedRefreshPolling('),src.indexOf('  async function requestFeedRefresh(')),test);
  const pending = test.pollFeedRefreshStatus();
  state.project = {slug:'zhk-semya'};
  state.setupMode = true;
  test.restoreFeedRefreshState();
  test.renderFeedRefreshState();
  await pending;
  assert.equal(state.feedRefreshBusy,false);
  assert.equal(state.feedRefreshOperation,null);
  assert.equal(button.disabled,true);
  assert.match(button.title,/Сначала сохраните адрес/);
  test.storeFeedRefreshOperation({project:'orion',status:'published',completedAt:'old date'});
  assert.equal(state.feedRefreshOperation,null);
  state.setupMode = false;
  state.project = {slug:'orion'};
  test.restoreFeedRefreshState();
  test.renderFeedRefreshState();
  assert.match(button.title,/old date/);
  state.feedRefreshOperation.status = 'queued';
  test.renderFeedRefreshState();
  assert.equal(button.title,'');
  console.log('Project refresh isolation OK');
})().catch(error=>{console.error(error);process.exitCode=1;});
