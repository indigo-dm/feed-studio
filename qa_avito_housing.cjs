// Offline test: no app credentials, ad data or network requests.
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({channel: process.env.CHROME_CHANNEL || 'chrome'});
  try {
    const page = await browser.newPage();
    const data = {date:'2026-12-18', rows:[
      ['1','ЖК «Семья»','Ростов-на-Дону','','Штахановского, 16','',[]],
      ['2','ЖК «Семья»','Азов','','ул. Ленина','РСК',[
        ['11','2 этап (Секция 1)','Ленина, 279, секц. 1'],
        ['12','2 этап (Секция 2)','Ленина, 279, секц. 2'],
        ['13','1 этап (лит. Г)','Ленина, 279']]],
      ['3','ЖК «Парк»','Азов','','Тестовая, 12','',[]]
    ]};
    await page.route('**/*', route => route.request().isNavigationRequest()
      ? route.fulfill({contentType:'text/html', body:'<main></main>'})
      : route.fulfill({json:data}));
    await page.goto('http://localhost/');
    await page.addScriptTag({path:path.join(__dirname,'avito-housing.js')});
    await page.evaluate(() => {
      const root = document.querySelector('main');
      window.commits = [];
      window.load = (name, address, group, id='') => {
        const item = {house_id:id, source_values:{Address:address}, housing_group:group};
        const state = {project:{name}, parameterSettings:{}, inventory:{items:[item]}};
        window.AvitoHousing.render({root, state, manual:()=>false, commit:(...args)=>commits.push(args)});
      };
      load('ЖК Семья','Азов, Ленина, 279',{key:'a',section:'2'});
    });
    const dev = page.locator('[data-development]'), house = page.locator('[data-house]');
    const confirm = page.locator('.housing-row button').first();
    assert.equal(await dev.inputValue(), '2');
    assert.equal(await house.inputValue(), '12');
    assert.deepEqual(await page.evaluate(()=>commits), []);
    await confirm.click();
    assert.deepEqual(await page.evaluate(()=>commits), [['a',{development_id:'2',housing_id:'12'}]]);
    await page.evaluate(()=>load('ЖК Семья','',{key:'b'}));
    assert.equal(await dev.inputValue(),'');
    await page.evaluate(()=>load('ЖК Семья','Азов, Ленина, 279',{key:'b'},'2'));
    assert.equal(await house.isDisabled(), true);
    assert.equal(await confirm.isDisabled(), true);
    await page.evaluate(()=>load('ЖК Семья','Азов',{key:'c'},'12'));
    assert.equal(await dev.count(),0);
    await page.evaluate(()=>load('ЖК Семья','Азов',{conflict:true}));
    assert.equal(await dev.count(),0);
    await page.evaluate(()=>load('ЖК Парк','Азов',{key:'d'}));
    assert.equal(await house.inputValue(),'3');
    await page.locator('input').fill('12');
    await page.getByText('Найти',{exact:true}).click();
    assert.equal(await dev.inputValue(),'');
    await dev.selectOption('2');
    assert.equal(await confirm.isDisabled(),true);
    assert.equal(await page.evaluate(()=>commits.length),1);
    console.log('Avito housing UI passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
