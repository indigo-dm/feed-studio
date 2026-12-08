const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {chromium}=require('playwright');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage();
    await page.route('**/*',route=>route.abort());await page.setContent('<!doctype html>');
    await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,'yandex-feed.js'),'utf8')});
    const inventory={items:['1','2','3'].map(id=>({id,plan_id:id==='2'?'b':'a',house_id:'h',feed_images:[{id:'brand-card',url:'https://images.test/'+id+'.png'},{id:'photo',url:'https://images.test/photo.jpg'}]}))};
    const xml='<Ads>'+inventory.items.map(i=>'<Ad><Id>'+i.id+'</Id><Rooms>'+(i.id==='2'?'1':'2')+'</Rooms><Floor>'+i.id+'</Floor><Square>60.5</Square><Price>12000000</Price><Decoration>Чистовая</Decoration><Description>&lt;p&gt;Текст &amp;amp; данные&lt;/p&gt;</Description><Images><Image url="https://images.test/'+i.id+'.png"/><Image url="https://images.test/photo.jpg"/></Images></Ad>').join('')+'</Ads>';
    const cases=[{},...[
      ['Rooms','eq','2'],['Rooms','neq','1'],['Decoration','contains','чист'],['Floor','gte','2'],['Square','lte','60,5'],['plan_id','in','a; c'],['house_id','eq','h']
    ].map(([field,op,value])=>({conditions:[{field,op,value}]})),{include_ids:['3'],images:{'3':{id:'photo',url:'https://images.test/old.jpg'}}},{conditions:[{field:'Rooms',op:'eq',value:'2'},{field:'Floor',op:'gte',value:'3'}]}];
    const results=await page.evaluate(({xml,inventory,cases})=>cases.map(settings=>FEED_STUDIO_YANDEX.generate(xml,{urlTemplate:'https://site.test/{id}',projectName:'Тест',inventory,settings})),{xml,inventory,cases});
    const thousand=await page.evaluate(()=>{
      const images={};for(let id=0;id<1000;id++)images[String(id)]={id:'photo',url:'https://images.test/'+('a'.repeat(160))+id+'.jpg'};
      return Object.keys(FEED_STUDIO_YANDEX.normalizeSettings({images}).images).length;
    });assert.equal(thousand,1000);
    const backend=path.resolve(__dirname,'../novyy-gorizont/feed-generator/src');
    const code='import json,sys; sys.path.insert(0,sys.argv[1]); from yandex_feed import generate; data=json.load(sys.stdin); print(json.dumps([dict(zip(("csv","offers"),(lambda r:(r[0].decode(),r[1]))(generate(data["xml"].encode(),"https://site.test/{id}","Тест",settings=s,inventory=data["inventory"])))) for s in data["cases"]]))';
    const python=spawnSync('python',['-c',code,backend],{input:JSON.stringify({xml,inventory,cases}),encoding:'utf8'});
    assert.equal(python.status,0,python.stderr);assert.deepEqual(results,JSON.parse(python.stdout));
    const source=fs.readFileSync(path.join(__dirname,'yandex-feed.js'),'utf8');
    const expected=source.slice(source.indexOf('  function normalizeSettings'),source.indexOf('  function matches')).replace('  function normalizeSettings','export function normalizeSettings');
    assert.equal(fs.readFileSync(path.join(backend,'../upload-worker/src/yandex-options.js'),'utf8').replace(/\r\n/g,'\n'),expected.replace(/\r\n/g,'\n'),'Worker/browser validation differs');
    console.log(JSON.stringify({ok:true,cases:cases.length,browser_python_csv_identical:true,worker_browser_schema_identical:true}));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
