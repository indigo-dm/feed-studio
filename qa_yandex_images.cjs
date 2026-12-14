const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require('playwright');
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:1000}});
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFElEQVR42mNkYGD4z8DAwMDAxAADAAwBAQDJxQ8AAAAASUVORK5CYII=','base64');
    const counts={},requests=[];let active=0,maximum=0;
    const root='http://localhost';
    await page.route('**/*',async route=>{
      const url=new URL(route.request().url());requests.push(url.href);
      if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html>'});
      if(!url.pathname.startsWith('/media/'))return route.abort();
      counts[url.pathname]=(counts[url.pathname] || 0)+1;
      if(url.pathname.endsWith('/stall.png')&&counts[url.pathname]===1)return;
      active++;maximum=Math.max(maximum,active);
      await new Promise(resolve=>setTimeout(resolve,30));
      const incomplete=url.pathname.endsWith('/partial.png')&&counts[url.pathname]===1;
      try{return await route.fulfill({status:url.pathname.endsWith('/missing.png')?404:200,contentType:'image/png',body:incomplete?png.subarray(0,png.length-12):png});}
      finally{active--;}
    });
    await page.goto(root);
    const html=fs.readFileSync(path.join(__dirname,'index.html'),'utf8').replace(/<script\b[^>]*>[\s\S]*?<\/script>/g,'').replace(/<link\b[^>]*>/g,'');
    await page.setContent(html);await page.addStyleTag({content:fs.readFileSync(path.join(__dirname,'app.css'),'utf8')});
    await page.evaluate(root=>{window.FEED_STUDIO_RUNTIME={serviceRoot:root};document.getElementById('yandex-export-modal').classList.remove('hidden');},root);
    await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,'yandex-feed.js'),'utf8')});
    await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,'yandex-editor.js'),'utf8')});
    const partialAccepted=await page.evaluate(async data=>{
      const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(data),c=>c.charCodeAt(0))],{type:'image/png'}));
      const img=new Image();img.src=url;try{await img.decode();return img.naturalWidth>0;}finally{URL.revokeObjectURL(url);}
    },png.subarray(0,png.length-12).toString('base64'));
    assert.equal(partialAccepted,true,'Regression fixture must be accepted by native Chrome despite missing IEND');
    const inventory={items:[
      {id:'1',thumbnail:root+'/media/thumb.png',card_version:'v1',feed_images:[{id:'brand-card',url:'https://indigo-feed-studio-gateway.pages.dev/media/full.png'}]},
      {id:'2',feed_images:[{id:'photo',url:'https://indigo-feed-studio-gateway.pages.dev/media/partial.png'}]},
      {id:'3',thumbnail:root+'/media/missing.png',feed_images:[{id:'brand-card',url:'https://indigo-feed-studio-gateway.pages.dev/media/fallback.png'}]},
      {id:'4',feed_images:[{id:'photo',url:'https://indigo-feed-studio-gateway.pages.dev/media/stall.png'}]}
    ]};
    const xml='<Ads>'+inventory.items.map(i=>'<Ad><Id>'+i.id+'</Id><Rooms>1</Rooms><Images><Image url="'+i.feed_images[0].url+'"/></Images></Ad>').join('')+'</Ads>';
    await page.evaluate(({xml,inventory})=>FEED_STUDIO_YANDEX_EDITOR.open({},inventory,async()=>({xml,inventory,sourceEtag:'v1'}),()=>{},async()=>({})),{xml,inventory});
    await page.locator('#yandex-lots').scrollIntoViewIfNeeded();
    await page.waitForFunction(()=>['1','2','3'].every(id=>document.querySelector('[data-yandex-lot="'+id+'"] .yandex-image-preview')?.dataset.state==='ready'));
    assert.equal(counts['/media/full.png'],undefined,'Brand tile downloaded full PNG despite available thumbnail');
    assert.equal(counts['/media/partial.png'],2,'Partial PNG was not rejected and retried');
    assert.equal(counts['/media/missing.png'],3,'Missing thumbnail did not use bounded retries');
    assert.equal(counts['/media/fallback.png'],1,'Full image fallback unavailable');
    await page.waitForFunction(()=>document.querySelector('[data-yandex-lot="4"] .yandex-image-preview')?.dataset.state==='ready',null,{timeout:15000});
    assert.equal(counts['/media/stall.png'],2,'Stalled request did not retry after timeout');
    assert.ok(maximum<=4,'More than four simultaneous image transfers');
    const selected=await page.evaluate(()=>FEED_STUDIO_YANDEX_EDITOR.settings());assert.deepEqual(selected.images,{});
    assert.ok(requests.filter(url=>url.includes('/media/')).every(url=>url.startsWith(root+'/media/')));
    console.log(JSON.stringify({ok:true,truncated_png_native_decode_reproduced:true,incomplete_retried:true,thumbnail:true,original_fallback:true,stalled_request_retried:true,bounded_concurrency:true,feed_selection_unchanged:true}));
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
