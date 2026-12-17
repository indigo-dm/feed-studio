// Run against the project's local UI fixture and an exported Orion Avito XML.
const fs = require('fs');
const path = require('path');
const Module = require('module');
const filename = path.join(__dirname,'qa.cjs');
const setup = fs.readFileSync(filename,'utf8');
const marker = setup.indexOf("  await page.goto('http://localhost/#assets'");
if (marker < 0) throw Error('Fixture setup changed');
const source = setup.slice(0,marker).replace('  const errors = [];', "  await page.route('**/*', route => route.abort()); const errors = [];");
async function test(page, browser, errors) {
  const assert = require('node:assert/strict');
  const xml = fs.readFileSync(process.argv[2],'utf8');
  const output = process.argv[3];
  const api = 'https://feed-api.indigo-dm.ru/data/';
  const headers = {'Access-Control-Allow-Origin':'*'};
  const registry = JSON.parse(fs.readFileSync(path.join(dataRoot,'projects.json')));
  registry.projects.forEach(p=>{p.available=['novyy-gorizont','orion'].includes(p.slug); if(p.available)p.status='active';});
  await page.route(api+'projects.json*',r=>r.fulfill({headers,json:registry}));
  await page.route(api+'projects/orion/*.json*',r=>{
    const file = path.basename(new URL(r.request().url()).pathname);
    const json = JSON.parse(fs.readFileSync(path.join(dataRoot,'projects/novyy-gorizont',file)));
    json.slug='orion';
    return r.fulfill({headers,json});
  });
  let sourceXml = xml;
  await page.route(api+'projects/orion/avito.xml',r=>r.fulfill({headers:{...headers,ETag:'W/"abc"','Access-Control-Expose-Headers':'ETag'},body:sourceXml,contentType:'application/xml'}));
  let published={configured:false}, writes=0, payload;
  let domPayload, primaryWrites=0, mirrorWrites=0, checks=0;
  await page.route(/^https:\/\/(feed-api\.indigo-dm\.ru|indigo-feed-studio-gateway\.pages\.dev)\/domclick-feed\?project=orion$/,r=>{
    const mirror=r.request().url().includes('pages.dev');
    if(mirror && r.request().method()==='GET') checks++;
    if(r.request().method()==='POST') {
      if(!mirror) {
        primaryWrites++;
        return r.fulfill({headers,status:502,body:'Bad gateway'});
      }
      mirrorWrites++;
      domPayload=r.request().postDataJSON();
      if(output)fs.writeFileSync(output+'.domclick.request.json',JSON.stringify(domPayload));
      return r.abort('failed'); // Saved, but the client never received the response.
    }
    return r.fulfill({headers,json:domPayload?{configured:true,url:api+'projects/orion/domclick.xml',revision:'1',
      manual_revision:'1',settings:domPayload.settings,offers:domPayload.offers,generated_at:new Date().toISOString(),
      source_fresh:true}:{configured:false,locked:true,base:'https://maximum.abc-dev.ru/feed/complex/40/'}});
  });
  const otherStatus={configured:false,base:''};
  const demoMap=JSON.parse(fs.readFileSync(path.join(__dirname,'assets/orion-domclick.json'),'utf8'));
  demoMap.sections=Object.fromEntries(Object.keys(demoMap.sections).map(k=>[k,'812345']));
  await page.route(api+'projects/novyy-gorizont/avito.xml',r=>r.fulfill({headers,body:xml,contentType:'application/xml'}));
  await page.route(/\/(cian-feed|yandex-realty|domclick-feed)\?project=novyy-gorizont$/,r=>{
    if (r.request().method()==='POST') {
      const {action,base}=r.request().postDataJSON();
      assert.equal(action,'source');
      otherStatus.base=base;
    }
    const isDom=r.request().url().includes('domclick-feed');
    return r.fulfill({headers,json:isDom?{...otherStatus,mapping:demoMap}:otherStatus});
  });
  let cian={configured:false},cianWrites=0;
  await page.route('https://feed-api.indigo-dm.ru/cian-feed?project=orion',r=>{
    if(r.request().method()==='POST'){
      const body=r.request().postDataJSON();
      if(output && !cianWrites)fs.writeFileSync(output+'.cian.request.json',JSON.stringify(body));
      const revision=String(++cianWrites);
      cian={configured:true,url:api+'projects/orion/cian.xml',revision,manual_revision:revision,
        settings:body.settings,offers:body.offers,generated_at:new Date().toISOString(),source_fresh:true};
    }
    return r.fulfill({headers,json:{...cian,base:'https://maximum.abc-dev.ru/feed/complex/40/',locked:true}});
  });
  await page.route('https://feed-api.indigo-dm.ru/yandex-realty?project=orion',r=>{
    if (r.request().method()==='POST') {
      payload=r.request().postDataJSON();
      const rev=String(++writes);
      published={configured:true,url:api+'projects/orion/yandex-realty.xml',settings:payload.settings,generated_at:new Date().toISOString(),
        revision:rev,manual_revision:rev,offers:payload.offers,source_fresh:true};
    }
    return r.fulfill({headers,json:{...published,base:'https://maximum.abc-dev.ru/feed/complex/40/',locked:true}});
  });
  await page.route('https://feed-api.indigo-dm.ru/yandex-feed**',r=>r.fulfill({headers,json:{configured:false}}));
  page.setDefaultTimeout(7500);
  page.on('pageerror',e=>console.error(e.message));
  await page.goto('http://localhost/#platforms',{waitUntil:'networkidle'});
  const msg = page.locator('#yrl-message');
  assert(await page.locator('#yandex-feed-panel').isVisible());
  assert(await page.locator('#realty-feed-panel').isHidden());
  assert.equal(await msg.textContent(),'');
  await page.locator('#platform-direct').press('ArrowRight');
  assert(await page.locator('#platform-realty:focus[aria-selected=true]').count());
  assert(await page.locator('#yandex-feed-panel').isHidden());
  console.log(await msg.textContent(),errors.slice(0,2));
  await page.locator('#platform-url').waitFor();
  await page.fill('#platform-url','https://test.abc-dev.ru/feed/complex/12/yandex.xml');
  await page.click('#source-save');
  await page.getByText(/Источник сохранён/).waitFor();
  assert.equal(otherStatus.base,'https://test.abc-dev.ru/feed/complex/12/');
  assert.equal(await page.locator('#yrl-form').isHidden(),true);
  await page.click('#platform-cian');
  assert.equal(await page.getByRole('link',{name:/Валидатор Циан/}).getAttribute('href'),'https://www.cian.ru/nd/validator/');
  await page.waitForFunction(()=>document.querySelector('#platform-url').value.endsWith('/12/cian.xml'));
  assert(await page.locator('#cian-form').isHidden());
  await page.click('#platform-realty');
  await page.click('#platform-domclick');
  await page.waitForFunction(()=>document.querySelector('#platform-url').value.endsWith('/12/domclick.xml'));
  await page.locator('#domclick-form').waitFor();
  assert.equal(await page.locator('#domclick-form [name=registry]').inputValue(),'');
  assert.equal(await page.locator('#domclick-form [name=complex]').inputValue(),'');
  assert.equal(await page.locator('#domclick-sections fieldset').count(),4);
  assert.match(await page.locator('#domclick-report').innerText(),/158 из 158/);
  assert.match(await page.locator('#domclick-registry-info').textContent(),/Корпусов в XML — 1/);
  await page.click('#platform-realty');
  await page.selectOption('#project-select','orion');
  await page.waitForFunction(()=>document.querySelector('#yrl-message').textContent.includes('158') || document.querySelector('#yrl-message').textContent.includes('остановлена'));
  console.log(await msg.innerText(),await page.locator('#yrl-report').textContent());
  await page.locator('#yrl-form').waitFor();
  if (output) await page.locator('#view-platforms').screenshot({path:output+'.png'});
  await page.click('#platform-domclick');
  await page.locator('#domclick-form').waitFor();
  assert.match(await page.locator('#domclick-report').innerText(),/Ничего заполнять не нужно/);
  if(output) await page.locator('#view-platforms').screenshot({path:output+'.domclick.png'});
  const domFile=async selector=>{
    const [download]=await Promise.all([page.waitForEvent('download'),page.click(selector)]);
    return fs.readFileSync(await download.path(),'utf8');
  };
  await page.setViewportSize({width:390,height:844});
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(output)await page.locator('#view-platforms').screenshot({path:output+'.domclick-mobile.png'});
  await page.setViewportSize({width:1440,height:950});
  const trial=await domFile('#domclick-form [type=submit]');
  assert.equal((trial.match(/<flat>/g)||[]).length,158);
  assert.equal((trial.match(/<room>0<\/room>/g)||[]).length,4);
  assert.equal(await page.locator('#domclick-template').isVisible(),false);
  assert.equal(await page.locator('#domclick-import').isVisible(),false);
  await page.click('#domclick-manual-panel > summary');
  const template=await domFile('#domclick-template');
  if(output){
    fs.writeFileSync(output+'.domclick.xml',trial);
    fs.writeFileSync(output+'.domclick.csv',template);
  }
  assert.equal((trial.match(/<building>/g)||[]).length,1);
  assert(trial.includes('<id>182449</id>'));
  assert.equal((trial.match(/<domrf_id>/g)||[]).length,158);
  assert(template.includes('59398/1/334'));
  const box=page.locator('#domclick-form textarea[name=registry]');
  const reg=await box.inputValue();
  assert.equal(reg.trim().split('\n').length,412);
  await page.click('#domclick-registry-panel > summary');
  assert.equal(await page.locator('#domclick-template').isVisible(),false);
  await box.fill(reg+'\n59398/1/334;42,22;3');
  await page.click('#domclick-publish');
  await page.locator('#domclick-error').waitFor();
  assert.equal(domPayload,undefined);
  await page.setInputFiles('#domclick-import',{name:'domrf.csv',mimeType:'text/csv',buffer:Buffer.from(reg)});
  await page.waitForFunction(()=>document.querySelector('#domclick-report').textContent.includes('Ничего заполнять не нужно'));
  await page.selectOption('#domclick-form [name=cards]','include');
  await page.click('#domclick-publish');
  await page.locator('#domclick-link').waitFor();
  assert.deepEqual([primaryWrites,mirrorWrites,checks],[1,1,2]);
  assert.deepEqual(errors.splice(0),[
    'Failed to load resource: the server responded with a status of 502 (Bad Gateway)',
    'Failed to load resource: net::ERR_FAILED'
  ]);
  assert.equal(domPayload.offers,158);
  for(const exported of [trial,domPayload.xml]){
    assert(!exported.includes('indigo-feed-studio-gateway.pages.dev/media/'));
    assert(exported.includes('https://feed-api.indigo-dm.ru/media/uploads/orion/library/'));
  }
  assert.equal(Object.keys(domPayload.settings.ids).length,0);
  await page.click('#platform-realty');
  const download=async()=>{
    const [file]=await Promise.all([page.waitForEvent('download'),page.click('#yrl-form button[type=submit]')]);
    return file;
  };
  await page.click('#platform-cian');
  await page.locator('#cian-form').waitFor();
  assert.equal(await page.locator('#cian-sections fieldset').count(),4);
  assert(await page.locator('#realty-feed-panel').isHidden());
  if(output)await page.locator('#view-platforms').screenshot({path:output+'.cian.png'});
  const cianFile=async()=>{
    const [file]=await Promise.all([page.waitForEvent('download'),page.click('#cian-form button[type=submit]')]);
    return fs.readFileSync(await file.path(),'utf8');
  };
  const sample=await cianFile();
  if(output)fs.writeFileSync(output+'.cian.xml',sample);
  assert.equal(cianWrites,0);
  assert.equal((sample.match(/<object>/g)||[]).length,158);
  assert.equal((sample.match(/<FlatRoomsCount>9</g)||[]).length,4);
  assert.equal((sample.match(/<IsDefault>true</g)||[]).length,158);
  assert(!sample.includes('/media/projects/orion/images/'));
  await page.click('#cian-publish');
  await page.locator('#cian-link').waitFor();
  assert.equal(writes,0);
  assert.equal(cianWrites,1);
  await page.locator('#cian-form [name=complex]').fill('12345');
  await page.selectOption('#cian-form [name=cards]','include');
  await page.click('#cian-plan-first');
  await page.click('#cian-save');
  await page.click('#platform-realty');
  assert.equal(await page.locator('#yrl-form [name=complex]').inputValue(),'4002877');
  await page.click('#platform-cian');
  const alternate=await cianFile();
  assert(alternate.includes('<JKSchema><Id>12345</Id>'));
  assert(alternate.includes('/media/projects/orion/images/'));
  assert.equal((alternate.match(/<IsDefault>true</g)||[]).length,158);
  assert.equal((alternate.match(/<LayoutPhoto><FullUrl>[^<]+<\/FullUrl><IsDefault>false/g)||[]).length,158);
  await page.click('#platform-realty');
  const file=await download();
  if (output) await file.saveAs(output);
  const data=fs.readFileSync(await file.path(),'utf8');
  assert.equal((data.match(/<offer /g)||[]).length,158);
  assert.equal((data.match(/<studio>/g)||[]).length,4);
  assert.equal((data.match(/<rooms>/g)||[]).length,154);
  assert.equal((data.match(/<yandex-house-id>/g)||[]).length,102);
  assert(!data.includes('<building-state>'));
  assert(data.includes('<kitchen-space><value>8.58</value>'));
  assert(data.includes('/projects/orion/images/'));
  const checkGallery = async (input,output) => page.evaluate(({input,output})=>{
    const parse = text => new DOMParser().parseFromString(text,'application/xml');
    const ads = [...parse(input).querySelectorAll('Ad')];
    const offers = [...parse(output).querySelectorAll('offer')];
    return ads.length === offers.length && ads.every((ad,i)=>{
      const urls = [...ad.querySelectorAll('Image')].map(img=>img.getAttribute('url'));
      const out = [...offers[i].querySelectorAll('image')].map(img=>img.textContent);
      return JSON.stringify(urls) === JSON.stringify(out) &&
        offers[i].querySelector('is-image-order-change-allowed')?.textContent === 'false' &&
        offers[i].querySelector('price value').textContent === ad.querySelector('Price').textContent;
    });
  },{input,output});
  assert(await checkGallery(xml,data));
  await page.click('#yrl-plan-first');
  const reordered = await download();
  if (output) await reordered.saveAs(output+'.plan-first.xml');
  const withPlan = fs.readFileSync(await reordered.path(),'utf8');
  const galleries = text => text.split('</offer>').slice(0,-1).map(s=>s.match(/<image\b[^>]*>[^<]*<\/image>/g));
  const expected = galleries(data).map(images=>images.sort((a,b)=>Number(b.includes('tag="plan"'))-Number(a.includes('tag="plan"'))));
  assert.equal(expected.filter(images=>images[0].includes('tag="plan"')).length,158);
  assert.deepEqual(galleries(withPlan),expected);
  assert.equal(writes,0);
  assert(await page.locator('#yrl-links').isHidden());
  await page.click('#yrl-publish');
  await page.locator('#yrl-link').waitFor();
  assert.equal(writes,1);
  assert.equal(payload.source_etag,'"abc"');
  assert.equal(payload.revision,'');
  assert.deepEqual(galleries(payload.xml),expected);
  if(output)fs.writeFileSync(output+'.request.json',JSON.stringify(payload));
  const url=await page.locator('#yrl-link').getAttribute('href');
  assert.equal(url,api+'projects/orion/yandex-realty.xml');
  await page.click('[data-view=dashboard]');
  await page.click('[data-view=platforms]');
  await page.locator('#yrl-form').waitFor();
  assert.match(await page.locator('#yrl-plan-first').innerText(),/Вернуть/);
  assert(data.includes('<renovation>без отделки</renovation>'));
  assert(data.includes('<window-view>во двор и на улицу</window-view>'));
  assert(!data.includes('<rutube-video-review-url>'));
  const empty=page.locator('#yrl-form input[name=house]:placeholder-shown');
  await empty.fill('123456');
  await page.click('#platform-direct');
  assert(await page.locator('#yrl-form').isHidden());
  assert(page.url().endsWith('#platforms'));
  await page.click('#platform-realty');
  assert.equal(await page.locator('#yrl-form input[name=house]').evaluateAll(nodes=>nodes.some(n=>n.value==='123456')),true);
  for(const stage of await page.locator('#yrl-form select[name=stage]').all())await stage.selectOption('unfinished');
  await page.click('#yrl-save');
  await page.click('[data-view=dashboard]');
  await page.click('[data-view=platforms]');
  await page.locator('#yrl-form').waitFor();
  assert.match(await page.locator('#yrl-report').innerText(),/заполнены/);
  const second=fs.readFileSync(await (await download()).path(),'utf8');
  assert.deepEqual(galleries(second),expected);
  assert.equal((second.match(/<building-state>unfinished/g)||[]).length,158);
  assert.equal((second.match(/<yandex-house-id>123456/g)||[]).length,56);
  assert.equal(writes,1);
  await page.click('#yrl-publish');
  await page.waitForFunction(()=>!document.querySelector('#yrl-publish').disabled);
  assert.equal(writes,2);
  assert.equal(payload.revision,'1');
  assert.equal(await page.locator('#yrl-link').getAttribute('href'),url);
  // Change the published selection while the export form is already open.
  sourceXml = xml.replace(/<Ad>[\s\S]*?<\/Ad>/,'').replace(/<Images>[\s\S]*?<\/Images>/,
    '<Images><Image url="https://example.test/second.jpg"/><Image url="https://example.test/promo-new.jpg"/></Images>');
  const changed=fs.readFileSync(await (await download()).path(),'utf8');
  assert.deepEqual(galleries(changed)[0].map(s=>s.match(/>([^<]+)/)[1]),['https://example.test/second.jpg','https://example.test/promo-new.jpg']);
  assert.equal((changed.match(/<offer /g)||[]).length,157);
  assert(!changed.split('</offer>')[0].includes('tag="plan"'));
  sourceXml=xml;
  await page.click('#yrl-plan-first');
  assert(await checkGallery(xml,fs.readFileSync(await (await download()).path(),'utf8')));
  await page.setViewportSize({width:390,height:844});
  await page.click('#platform-cian');
  await page.locator('#cian-form').waitFor();
  assert.equal(await page.locator('#cian-form [name=complex]').inputValue(),'12345');
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  if(output)await page.locator('#view-platforms').screenshot({path:output+'.cian-mobile.png'});
  await page.click('#platform-direct');
  assert.equal(await page.locator('[role=tabpanel]:visible').count(),1);
  if (output) await page.locator('#view-platforms').screenshot({path:output+'.mobile.png'});
  await page.click('#platform-realty');
  assert(await page.locator('#yrl-form').isVisible());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  sourceXml=xml.replace(/<Id>\d+<\/Id>/,'<Id>unknown</Id>');
  await page.evaluate(()=>window.FeedRealty.open('orion','https://feed-api.indigo-dm.ru/data/projects/orion/avito.xml'));
  assert.match(await msg.textContent(),/unknown/);
  assert(await page.locator('#yrl-form').isVisible());
  const demo = JSON.parse(fs.readFileSync(path.join(__dirname,'assets/orion-yrl.json'),'utf8'));
  demo.defaults={name:'Тестовый объект',city:'Тестовый город',region:'Область',complex:'555',address:'Улица'};
  demo.dates=Object.fromEntries(Object.keys(demo.sections).map(s=>[s,{year:'2030',quarter:'2'}]));
  Object.assign(otherStatus,{mapping:demo,locked:true,mapping_etag:'test-revision'});
  sourceXml=xml;
  await page.evaluate(()=>window.FeedRealty.open('novyy-gorizont','https://feed-api.indigo-dm.ru/data/projects/orion/avito.xml'));
  assert.equal(await page.locator('#yrl-form [name=name]').inputValue(),'Тестовый объект');
  assert.equal(await page.locator('#yrl-form [name=phone]').inputValue(),'');
  assert.equal(await page.locator('#yrl-form [name=year]').first().inputValue(),'2030');
  assert(await page.locator('#platform-url').isDisabled());
  await page.fill('#yrl-form [name=phone]','+71234567890');
  await page.fill('#yrl-form [name=company]','Тест');
  const demoXml=fs.readFileSync(await (await download()).path(),'utf8');
  assert(demoXml.includes('<building-name>Тестовый объект</building-name>'));
  assert(!demoXml.includes('<locality-name>Ростов-на-Дону</locality-name>'));
  assert.deepEqual(errors,[]);
  console.log('YRL UI OK');
  await browser.close();
}
const instance = new Module(filename,module);
instance.filename=filename;
instance.paths=Module._nodeModulePaths(__dirname);
instance._compile(source+'await ('+test.toString()+')(page,browser,errors);})().catch(e=>{console.error(e);process.exit(1)});',filename);
