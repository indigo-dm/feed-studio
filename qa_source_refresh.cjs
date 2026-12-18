const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const src = fs.readFileSync(__dirname + '/app.js','utf8');
const code = src.slice(src.indexOf('  async function saveSourceFeed('),src.indexOf('  function addBrandColor('))
  + src.slice(src.indexOf('  async function requestFeedRefresh('),src.indexOf('  function mergeMaterialItems('));
async function run(mode) {
  const calls = [], ops = [];
  const input = {value:'https://example.test/changed.xml'};
  const state = {project:{slug:'first'},setupMode:mode==='setup',sourceFeedRequestToken:0};
  if(mode==='/source-feed')state.sourceFeedStatus={configured:true};
  if(mode==='busy') state.feedRefreshOperation = {status:'building'};
  const noop=()=>{};
  const ctx=vm.createContext({state,$:()=>input,showToast:noop,renderSourceFeedSettings:noop,renderFeedRefreshState:noop,
    uploadServiceUrl:()=>true,window:{FEED_STUDIO_CREDENTIAL:{get:()=> 'mock'}},serviceEndpoint:v=>v,
    storeFeedRefreshOperation:op=>ops.push(op),pollFeedRefreshStatus:noop,
    fetch:async(path,options)=>{
      const body=JSON.parse(options.body);
      calls.push([path,body.project]);
      if(path==='/source-feed' && mode==='switch')state.project={slug:'second'};
      return {ok:path!==mode,json:async()=>({configured:true,request:'test'})};
    }});
  vm.runInContext(code,ctx);
  await Promise.all([ctx.saveSourceFeed(),ctx.saveSourceFeed()]);
  assert.deepEqual(calls,mode==='busy'?[]:mode==='/source-feed'?[['/source-feed','first']]:[['/source-feed','first'],['/refresh','first']]);
  if(mode==='/source-feed'){
    assert.equal(state.sourceFeedStatus.configured,true);
    assert.ok(state.sourceFeedStatus.saveError);
    assert.ok(input.value);
  }
  if(calls.length===2){
    assert.equal(ops.length,1);
    assert.equal(ops[0].project,'first');
    assert.equal(ops[0].status,mode==='/refresh'?'failed':'queued');
    if(mode==='switch')assert.ok(input.value);
  }
  console.log(mode,'OK');
}
(async()=>{for(const mode of ['active','setup','switch','busy','/source-feed','/refresh'])await run(mode)})().catch(e=>{console.error(e);process.exitCode=1});
