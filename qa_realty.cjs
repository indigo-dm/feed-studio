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
  await page.route('https://feed-api.indigo-dm.ru/yandex-realty?project=orion',r=>{
    if (r.request().method()==='POST') {
      payload=r.request().postDataJSON();
      const rev=String(++writes);
      published={configured:true,url:api+'projects/orion/yandex-realty.xml',settings:payload.settings,generated_at:new Date().toISOString(),
        revision:rev,manual_revision:rev,offers:payload.offers,source_fresh:true};
    }
    return r.fulfill({headers,json:published});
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
  assert.match(await msg.innerText(),/Орион/);
  await page.selectOption('#project-select','orion');
  await page.waitForFunction(()=>document.querySelector('#yrl-message').textContent.includes('158') || document.querySelector('#yrl-message').textContent.includes('остановлена'));
  console.log(await msg.innerText(),await page.locator('#yrl-report').textContent());
  await page.locator('#yrl-form').waitFor();
  if (output) await page.locator('#view-platforms').screenshot({path:output+'.png'});
  const download=async()=>{
    const [file]=await Promise.all([page.waitForEvent('download'),page.click('#yrl-form button[type=submit]')]);
    return file;
  };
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
  const empty=page.locator('input[name=house]:placeholder-shown');
  await empty.fill('123456');
  await page.click('#platform-direct');
  assert(await page.locator('#yrl-form').isHidden());
  assert(page.url().endsWith('#platforms'));
  await page.click('#platform-realty');
  assert.equal(await page.locator('input[name=house]').evaluateAll(nodes=>nodes.some(n=>n.value==='123456')),true);
  for(const stage of await page.locator('select[name=stage]').all())await stage.selectOption('unfinished');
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
  await page.click('#platform-direct');
  assert.equal(await page.locator('[role=tabpanel]:visible').count(),1);
  if (output) await page.locator('#view-platforms').screenshot({path:output+'.mobile.png'});
  await page.click('#platform-realty');
  assert(await page.locator('#yrl-form').isVisible());
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  sourceXml=xml.replace(/<Id>\d+<\/Id>/,'<Id>unknown</Id>');
  await page.evaluate(()=>window.FeedRealty.open('orion','https://feed-api.indigo-dm.ru/data/projects/orion/avito.xml'));
  assert.match(await msg.textContent(),/unknown/);
  assert(await page.locator('#yrl-form').isHidden());
  assert.deepEqual(errors,[]);
  console.log('YRL UI OK');
  await browser.close();
}
const instance = new Module(filename,module);
instance.filename=filename;
instance.paths=Module._nodeModulePaths(__dirname);
instance._compile(source+'await ('+test.toString()+')(page,browser,errors);})().catch(e=>{console.error(e);process.exit(1)});',filename);
