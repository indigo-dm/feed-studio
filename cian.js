(function () {
  'use strict';
  const defaults = {name:'Орион',complex:'',phone:'+78633332002',address:'Ростов-на-Дону, пр. Стачки 231/2',cards:'hide'};
  const area = value => String(value || '').replace(',','.');
  const positive = v => /^\d+(\.\d+)?$/.test(v) && Number(v)>0;
  const branded = (url,lotProject) => new URL(url).pathname.startsWith('/media/projects/'+lotProject+'/images/');
  function prepare(xml,mapping,project) {
    const lots=[], counts=new Map(), seen=new Set(), errors=[];
    for (const {id,ad,fields:f,gallery} of window.FEED_STUDIO_YANDEX.records(xml)) {
      const row=mapping.lots[id];
      if (!row || row.number!==f.ApartmentNumber || seen.has(row.id)) {
        errors.push('Проверьте соответствие ID Циан для лота '+id);
        continue;
      }
      seen.add(row.id);
      const studio=f.Rooms==='Студия' || f.Rooms==='0';
      const rooms=studio?'9':f.Rooms==='Свободная планировка'?'7':/^[1-9]\d*$/.test(f.Rooms)?String(Math.min(6,Number(f.Rooms))):'';
      const square=area(f.Square), living=area(f.LivingSpace||row.living), kitchen=area(f.KitchenSpace||row.kitchen);
      const description=window.FEED_STUDIO_YANDEX.plainText(f.Description||'');
      if (!rooms || !positive(square) || ![f.Floor,f.Floors,f.Price].every(v=>/^[1-9]\d*$/.test(v)) ||
          +f.Floor>+f.Floors || [living,kitchen].some(v=>v&&!positive(v)) ||
          +living + +kitchen >= +square) errors.push('Кв. '+row.number+' — проверьте площади, этаж, цену и комнаты');
      if (Array.from(description).length<15 || Array.from(description).length>3000)
        errors.push('Кв. '+row.number+' — описание должно содержать от 15 до 3000 символов');
      const options=Array.from(ad.querySelectorAll('BalconyOrLoggiaMulti > Option'),v=>v.textContent.trim());
      const outdoor=(kind,value)=>options.length ? (options.includes(kind)?value||'1':'') : value;
      const urls=[...new Set(gallery.map(image=>image.url))];
      const plan=urls.includes(row.plan)?row.plan:'';
      counts.set(row.section,(counts.get(row.section)||0)+1);
      lots.push({project,row,f,studio,rooms,square,living,kitchen,description,plan,photos:urls.filter(u=>u!==plan),
        balconies:outdoor('Балкон',row.balconies),loggias:outdoor('Лоджия',row.loggias)});
    }
    if (errors.length) throw Error('Сборка остановлена. '+errors.slice(0,5).join('. '));
    if (!lots.length) throw Error('Нет опубликованных квартир.');
    return {lots,counts};
  }
  function gallery(lot,settings) {
    const photos=lot.photos.filter(u=>settings.cards==='include'||!branded(u,lot.project));
    return photos.slice(0,lot.plan?49:50);
  }
  function summary(settings,lots) {
    const report=document.getElementById('cian-report');
    const missing=lots.filter(l=>!settings.sections[l.row.section].house).length;
    const warnings=[];
    if (!settings.complex) warnings.push('Не указан ID ЖК.');
    if (missing) warnings.push('Без ID корпуса: '+missing+' из '+lots.length+'.');
    report.textContent=warnings.join(' ') || 'ID ЖК и корпусов заполнены.';
    report.classList.toggle('yrl-warning',!!warnings.length);
    const plans=lots.filter(l=>l.plan).length;
    const total=lots.reduce((n,l)=>n+gallery(l,settings).length,plans);
    document.getElementById('cian-gallery').textContent='Изображений: '+total+' · планировок: '+plans+
      '. В начале галереи — '+(settings.planFirst?'планировка':'фото объекта')+' при наличии. До 50 изображений на квартиру.';
    document.getElementById('cian-plan-first').textContent=settings.planFirst?'Поставить фото объекта первым':'Поставить планировку первой картинкой';
  }
  function build(lots,s) {
    const doc=document.implementation.createDocument(null,'feed');
    function put(parent,name,value) {
      const el=doc.createElement(name);
      if (value!==undefined) el.textContent=value;
      parent.appendChild(el);
      return el;
    }
    function fields(parent,values) {
      for (const [k,v] of Object.entries(values)) if (v) put(parent,k,v);
    }
    const root=doc.documentElement;
    put(root,'feed_version','2');
    for (const lot of lots) {
      const {row,f,rooms,square,description,plan,living,kitchen,balconies,loggias}=lot;
      const photos=gallery(lot,s);
      if (!plan && !photos.length) throw Error('Кв. '+row.number+' — нет доступных изображений.');
      const object=put(root,'object');
      fields(object,{Category:'newBuildingFlatSale',ExternalId:row.id,Description:description,Address:s.address,FlatRoomsCount:rooms});
      fields(put(put(object,'Phones'),'PhoneSchema'),{CountryCode:'+7',Number:s.phone.slice(2)});
      fields(object,{TotalArea:square,FloorNumber:f.Floor});
      const jk=put(object,'JKSchema');
      fields(jk,{Id:s.complex,Name:s.name});
      const house=put(jk,'House');
      fields(house,{Id:s.sections[row.section].house,Name:row.section});
      put(put(house,'Flat'),'FlatNumber',row.number);
      fields(object,{LivingArea:living,KitchenArea:kitchen,LoggiasCount:loggias});
      const first=!!plan && (s.planFirst || !photos.length);
      if (plan) fields(put(object,'LayoutPhoto'),{FullUrl:plan,IsDefault:String(first)});
      if (photos.length) {
        const list=put(object,'Photos');
        photos.forEach((url,i)=>fields(put(list,'PhotoSchema'),{FullUrl:url,IsDefault:String(!first && i===0)}));
      }
      fields(object,{BalconiesCount:balconies});
      fields(put(object,'Building'),{Name:row.section,FloorsCount:f.Floors});
      fields(put(object,'BargainTerms'),{Price:f.Price,Currency:'rur'});
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n'+new XMLSerializer().serializeToString(doc)
      .replaceAll('<object>','\n  <object>').replace('</feed>','\n</feed>');
  }
  window.CianExport={defaults,prepare,summary,build};
}());
