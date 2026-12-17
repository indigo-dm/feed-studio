(function(){
  'use strict';
  const defaults={complex:'120954',name:'Орион',address:'г.Ростов-на-Дону, пр. Стачки 231/2',
    latitude:'47.21079017953647',longitude:'39.61928308530068',developer:'234194',company:'СК "Максимум"',
    developerPhone:'+78633332002',site:'максимум-ск.рф',phone:'+78633332638',cards:'hide',unitList:'',registry:''};
  const field=id=>document.getElementById('domclick-'+id);
  // Only Feed Studio media is served through the VPS for Domclick.
  const mediaUrl = url => url.replace(/^https?:\/\/indigo-feed-studio-gateway\.pages\.dev(?=\/media\/)/i,'https://feed-api.indigo-dm.ru');
  function prepare(xml,mapping,slug) {
    const counts=new Map(),lots=[],seen=new Set();
    for(const {id,fields:f,gallery} of window.FEED_STUDIO_YANDEX.records(xml)){
      const source=mapping.lots[id];
      const row=source && {...source,plan:mediaUrl(source.plan || '')};
      const section=slug==='orion'?'Орион':row?.section;
      if(!row || seen.has(row.id)) throw Error('Проверьте соответствие квартиры '+id);
      seen.add(row.id);
      counts.set(section,(counts.get(section)||0)+1);
      const urls=[...new Set(gallery.map(i=>mediaUrl(i.url)))];
      const card=u=>new URL(u).pathname.startsWith('/media/projects/'+slug+'/images/');
      lots.push({row,f,section,slug,studio:f.Rooms==='Студия',plans:urls.filter(u=>card(u)||u===row.plan),
        photos:urls.filter(u=>!card(u)&&u!==row.plan)});
    }
    if(!lots.length) throw Error('Нет опубликованных квартир.');
    return {lots,counts};
  }
  function ids(input){
    const map={};
    for(const line of input.split(/\r?\n/)){
      if(!line.trim() || /^flat_id[\s;,]/i.test(line)) continue;
      const cells=line.split(/[;\t]/).map(v=>v.trim().replace(/^"|"$/g,''));
      if(cells.length===4 && !cells[3]) continue;
      const pair=cells.length===4?[cells[0],cells[3]]:line.trim().split(/[\s;,]+/);
      if(pair.length!==2 || !/^\d+$/.test(pair[0]) || !/^[\p{L}\d._/-]{1,100}$/u.test(pair[1]) || map[pair[0]])
        throw Error('Проверьте пару flat_id и domrf_id в строке «'+line.slice(0,60)+'».');
      map[pair[0]]=pair[1];
    }
    return map;
  }
  function parseRegistry(raw){
    const index=new Map(),seen=new Set();
    for(const [i,line] of raw.split(/\r?\n/).entries()){
      if(!line.trim() || /^"?domrf_id"?[;\t]/i.test(line.trim())) continue;
      const cells=line.split(/[;\t]/).map(v=>v.trim().replace(/^"|"$/g,''));
      const [id,size='',floor,number=id.split('/').at(-1),section='']=cells;
      const area=size.replace(',','.');
      const key=section+'\t'+number;
      if(cells.length<3||cells.length>5||!number||!/^([1-9]\d*)\/\d+\/\d+$/.test(id)||
         !/^\d+(\.\d+)?$/.test(area)||!(+area>0)||!/^[1-9]\d*$/.test(floor)||seen.has(id)||index.has(key))
        throw Error('Ошибка или повтор в реестре ДОМ.РФ, строка '+(i+1)+'.');
      seen.add(id);
      index.set(key,{id,area:+area,floor});
    }
    return index;
  }
  function bindRegistry(session){
    const input=field('import'), box=field('form').elements.registry;
    input.value='';
    input.onchange=async()=>{
      const file=input.files[0];
      if(!file) return;
      try{
        if(file.size>250000) throw Error('Слишком большой реестр ДОМ.РФ.');
        const raw=(await file.text()).trim();
        if(session.controller.signal.aborted) return;
        if(!parseRegistry(raw).size) throw Error('Реестр пуст.');
        box.value=raw;
        box.dispatchEvent(new Event('input',{bubbles:true}));
      }catch(e){field('registry-info').textContent='Импорт отменён. '+e.message;}
      finally{input.value='';}
    };
  }
  function resolveUnit(index,r,f,manual){
    if(manual[r.id]) return manual[r.id];
    const hit=index.get(r.section+'\t'+r.number)||index.get('\t'+r.number);
    const source=r.domrf||f.DomRfId;
    if(!hit) return source;
    const delta=Math.abs(hit.area-Number(f.Square?.replace(',','.')));
    if(hit.floor!==f.Floor||!(delta<=0.01000001)||source&&source!==hit.id)
      throw Error('Несовпадение данных ДОМ.РФ для квартиры '+r.number+'. Проверьте этаж, площадь и ID.');
    return hit.id;
  }
  function inspect(lots,s){
    const units=ids(s.unitList), groups=new Map(), used=new Set(), registry=parseRegistry(s.registry||"");
    let photos,missing=0,bad=0;
    for(const {row:r,f,section,slug,studio,plans,photos:gallery} of lots){
      const sec=s.sections[section],key=sec.house||'section:'+section;
      if(!groups.has(key)){
        if(!sec.house) bad++;
        groups.set(key,{name:section,sec,floors:slug==='orion'?'20':f.Floors,numbers:new Set(),flats:[]});
      }
      const g=groups.get(key),unit=resolveUnit(registry,r,f,units);
      if(g.name!==section) g.name=s.name;
      if(['stage','year','quarter'].some(k=>sec[k]!==g.sec[k])) throw Error('Разные сроки или стадии у корпуса '+key);
      if(g.numbers.has(r.number)) throw Error('Повтор номера квартиры '+r.number+' в корпусе '+key);
      g.floors=String(Math.max(+g.floors,+f.Floors));
      g.numbers.add(r.number);
      if(!unit) missing++;
      else if(used.has(unit)) throw Error('Повторяется ID помещения '+unit);
      else used.add(unit);
      const images=plans.filter(u=>u===r.plan||s.cards==='include');
      if(s.planFirst) images.sort((a,b)=>Number(b===r.plan)-Number(a===r.plan));
      if(!images.length) throw Error('Нет опубликованной планировки квартиры '+r.number);
      const room=studio?'0':f.Rooms,area=(f.Square||'').replace(',','.');
      if(!/^[0-5]$/.test(room)||!Number(area)||Number(area)<=0||![f.Price,f.Floor,f.Floors].every(v=>/^[1-9]\d*$/.test(v))
          ||+f.Price<1500000||+f.Floor>+f.Floors) throw Error('Проверьте цену, площадь, комнатность и этаж квартиры '+r.number);
      g.flats.push({r,f,room,unit,images,area});
      photos=photos?photos.filter(u=>gallery.includes(u)):gallery;
    }
    return {groups,missing,bad,photos,units,registry};
  }
  function summary(s,lots){
    const report=field('report');
    field('plan-first').textContent=s.planFirst?'Вернуть порядок объекта':'Поставить планировку первой картинкой';
    field('plan-first').hidden=s.cards!=='include';
    field('template').onclick=()=>{
      let existing,registry;
      try {({units:existing,registry}=inspect(lots,s));} catch(e){report.textContent=e.message;return;}
      const rows=lots.map(({row,f})=>[row.id,row.number,row.section,resolveUnit(registry,row,f,existing)||''].join(';'));
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob(['\ufeffflat_id;apartment;section;domrf_id\r\n'+rows.join('\r\n')],{type:'text/csv;charset=utf-8'}));
      a.download=lots[0].slug+'-domclick-ids.csv';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
    };
    field('registry-info').textContent='';
    report.classList.add('yrl-warning');
    try{
      const {missing,bad,photos,registry,groups}=inspect(lots,s);
      field('registry-info').textContent='В реестре ДОМ.РФ — '+registry.size+'. Корпусов в XML — '+groups.size+'. Сверяем номер, этаж и площадь с допуском 0,01 м².';
      field('gallery').textContent='Общих фотографий ЖК: '+photos.length+'. Квартир с планировками: '+lots.length+'.';
      const actions=[];
      if(bad) actions.push('Укажите недостающие ID в разделе «Корпуса и сроки сдачи» выше.');
      if(missing) actions.push('Без ID ДОМ.РФ — '+missing+' из '+lots.length+' квартир. Обновите реестр или укажите ID вручную.');
      report.textContent=actions.length ? actions.join(' ')+' Пока можно скачать пробный XML.' :
        'ID указаны для всех квартир ('+lots.length+' из '+lots.length+') и корпусов. Ничего заполнять не нужно.';
      report.classList.toggle('yrl-warning',!!(bad||missing));
    } catch(e){report.textContent=e.message;field('gallery').textContent='';}
  }
  function build(lots,s,permanent){
    const {groups,missing,bad,photos,units}=inspect(lots,s);
    if(permanent&&(missing||bad)) throw Error('Заполните ID корпусов и помещений ДОМ.РФ. Подробности указаны в разделе идентификаторов.');
    s.ids=units;
    const doc=document.implementation.createDocument(null,'complexes');
    const add=(parent,key,fields={})=>{
      const el=doc.createElement(key);parent.appendChild(el);
      for(const [k,v] of Object.entries(fields)) if(v) add(el,k).textContent=v;
      return el;
    };
    const jk=add(doc.documentElement,'complex',{id:s.complex,name:s.name,latitude:s.latitude,longitude:s.longitude,address:s.address});
    if(photos.length){
      const gallery=add(jk,'images');
      photos.forEach(u=>add(gallery,'image').textContent=u);
    }
    const buildings=add(jk,'buildings');
    const size=v=>+String(v||'').replace(',','.')>0?String(v).replace(',','.'):'';
    for(const {name,sec,floors,flats} of groups.values()){
      const b=add(buildings,'building',{id:sec.house,name,floors,building_state:sec.stage,built_year:sec.year,ready_quarter:sec.quarter});
      const list=add(b,'flats');
      for(const {r,f,room,unit,images,area} of flats){
        const flat=add(list,'flat',{flat_id:r.id,apartment:r.number,domrf_id:unit,floor:f.Floor,room});
        const plans=add(flat,'plans');
        images.forEach(u=>add(plans,'plan').textContent=u);
        const ren=(f.Decoration||'').toLowerCase();
        const fields={description:window.FEED_STUDIO_YANDEX.plainText(f.Description||''),
          renovation:['без отделки','черновая','предчистовая','чистовая'].includes(ren)?ren:'',
          price:f.Price,area,living_area:size(f.LivingSpace||r.living),kitchen_area:size(f.KitchenSpace||r.kitchen),housing_type:'0'};
        for(const [k,v] of Object.entries(fields)) if(v) add(flat,k).textContent=v;
      }
    }
    if(s.phone) add(jk,'sales_info',{sales_phone:s.phone});
    add(jk,'developer',{id:s.developer,name:s.company,phone:s.developerPhone,site:s.site});
    const xml='<?xml version="1.0" encoding="UTF-8"?>\n'+new XMLSerializer().serializeToString(doc).replaceAll('<flat>','\n<flat>');
    if(new TextEncoder().encode(xml).length>10000000) throw Error('XML Домклика больше 10 МБ.');
    return xml;
  }
  window.DomclickExport={defaults,prepare,summary,build,bindRegistry};
}());
