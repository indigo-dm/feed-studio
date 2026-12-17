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
