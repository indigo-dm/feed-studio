const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({headless:true, executablePath:process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' : undefined});
  try {
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort('blockedbyclient'));
    await page.setContent('<!doctype html>');
    await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,'yandex-feed.js'),'utf8')});
    const report = await page.evaluate(() => {
      const api = FEED_STUDIO_YANDEX;
      let checks = 0;
      function check(value, message) {checks++; if (!value) throw new Error(message);}
      function xml(ids = ['00123','456']) {
        const documentXml = new DOMParser().parseFromString('<Ads/>','application/xml');
        ids.forEach(id => {
          const ad = documentXml.createElement('Ad');
          const values = {Id:id,Rooms:'Студия',Square:'42.22',Floor:'12',Price:'12500000.50',NewDevelopmentId:'77',ApartmentNumber:'12/3',Description:'<p>Текст, "кавычки" &amp; символы</p><p>Новая строка<br>с описанием</p><script>hidden</script>'};
          Object.entries(values).forEach(([name,value]) => {const node=documentXml.createElement(name);node.textContent=value;ad.appendChild(node);});
          const images = documentXml.createElement('Images');
          ['https://example.test/branded.png','https://example.test/source.jpg'].forEach(url=>{const image=documentXml.createElement('Image');image.setAttribute('url',url);images.appendChild(image);});
          ad.appendChild(images); documentXml.documentElement.appendChild(ad);
        });
        return new XMLSerializer().serializeToString(documentXml);
      }
      const source = xml();
      const options = {urlTemplate:'https://example.test/flats/{id}?house={house_id}&number={apartment_number}',projectName:'ЖК Тест'};
      const result = api.generate(source,options);
      check(result.offers === 2, 'Wrong offer count');
      check(source === xml(), 'Source was modified');
      check(!result.csv.startsWith('\ufeff'), 'Unexpected BOM');
      for (const bad of ['', 'javascript:alert(1)','ftp://example.test/a','https://{id}.example.test','https://example.test/{unknown}','https://example.test/{id','https://example.test:bad/a','https://user:pass@example.test/a','https://example.test/a b']) {
        let rejected = false;try{api.validateTemplate(bad);}catch{rejected=true;}check(rejected,'Invalid URL accepted: '+bad);
      }
      for (const sourceXml of ['<Ads/>','not XML','<offers/>','<!DOCTYPE Ads><Ads/>',xml(['same','same']),source.replace('<ApartmentNumber>12/3</ApartmentNumber>',''),source.replace('<Price>12500000.50</Price>','<Price>NaN</Price>')]) {
        let rejected = false;try{api.generate(sourceXml,options);}catch{rejected=true;}check(rejected,'Invalid offers accepted');
      }
      check(api.generate(source.replaceAll('<Price>12500000.50</Price>',''),options).offers === 2, 'Optional price incorrectly required');
      const large = api.generate(xml(Array.from({length:1000},(_,i)=>String(i))),{...options,urlTemplate:'https://zhk-orion.ru/'});
      check(large.offers === 1000,'Thousand-lot export truncated');
      const existing = 'Квартира-студия, 42.22 м², 12 этаж';
      const doc = new DOMParser().parseFromString(source,'application/xml');
      doc.querySelectorAll('Ad').forEach(ad=>{const title=doc.createElement('Title');title.textContent=existing;ad.appendChild(title);ad.querySelector('Description').textContent=existing;});
      const complete = api.generate(new XMLSerializer().serializeToString(doc),options).csv;
      check((complete.match(/Квартира-студия/g)||[]).length===4, 'Existing details duplicated');
      const missing = api.generate(source.replaceAll('<Rooms>Студия</Rooms>','').replaceAll('<Floor>12</Floor>','').replaceAll('<Square>42.22</Square>',''),options);
      check(missing.csv.includes('RUB,,,'), 'Missing values fabricated');
      return {checks, csv:result.csv, largeCsv:large.csv};
    });
    const parsed = spawnSync(process.env.PYTHON || 'python',['-c',
      'import sys,json,csv,io;d=json.load(sys.stdin);r=list(csv.DictReader(io.StringIO(d["csv"])));assert list(r[0])==["ID","URL","Image","Title","Description","Price","Currency","custom_label_0","custom_label_1","custom_label_2"];assert r[0]["ID"]=="00123";assert r[0]["URL"]=="https://example.test/flats/00123?house=77&number=12%2F3";assert r[0]["Image"]=="https://example.test/branded.png";assert r[0]["Description"]=="Текст, "+chr(34)+"кавычки"+chr(34)+" & символы"+chr(10)+"Новая строка"+chr(10)+"с описанием"+chr(10)*2+"Квартира-студия, 42,22 м², 12 этаж";assert r[0]["Price"]=="12500000.50" and r[0]["Currency"]=="RUB";assert r[0]["custom_label_0"]=="Комнат: Студия" and r[0]["custom_label_1"]=="Этаж: 12" and r[0]["custom_label_2"]=="Площадь: 42,22 м²";assert all(x in r[0]["Title"] for x in ("Квартира-студия","42,22 м²","12 этаж"));large=list(csv.DictReader(io.StringIO(d["largeCsv"])));assert [x["ID"] for x in large]==[str(i) for i in range(1000)];print("CSV parsed independently: 1000 lots")'
    ],{input:JSON.stringify(report),encoding:'utf8'});
    assert.equal(parsed.status,0,parsed.stderr);
    console.log(JSON.stringify({ok:true,browser_checks:report.checks,standard_csv_parser:true,lots:1000}));
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
