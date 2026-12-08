(function () {
  'use strict';
  var api = window.FEED_STUDIO_YANDEX;
  var draft, snapshot, all = [], page = 0, active = '', load, chessboard, sequence = 0, loading = false;
  var $ = function (id) {return document.getElementById(id);};
  var names = {Rooms:'Комнатность',plan_id:'Планировка',house_id:'Дом',Floor:'Этаж',Square:'Площадь, м²',Price:'Цена, ₽',Decoration:'Отделка',ApartmentNumber:'Номер квартиры',NewDevelopmentId:'ID новостройки'};
  var ops = {eq:'Равно',neq:'Не равно',contains:'Содержит',gte:'Не меньше',lte:'Не больше',in:'Одно из (через ;)'};
  function option(value,label) {var node=document.createElement('option');node.value=value;node.textContent=label;return node;}
  function settings() {return api.normalizeSettings(draft);}
  function eligible(ignoreIds) {return all.filter(function (record) {return api.matches(record,settings(),ignoreIds);});}
  function report(error) {$('yandex-export-status').textContent=error.message;}
  function renderConditions(inventory) {
    var root=$('yandex-conditions');root.replaceChildren();
    var fields = Object.keys(names);
    (inventory.items || []).forEach(function (item) {(item.source_tags || []).forEach(function (tag) {if (fields.indexOf(tag)<0 && tag!=='Images') fields.push(tag);});});
    all.forEach(function (record) {Object.keys(record.fields).forEach(function (key) {if(fields.indexOf(key)<0)fields.push(key);});});
    draft.conditions.forEach(function (rule,index) {
      var row=document.createElement('div');row.className='yandex-condition';
      var field=document.createElement('select');field.setAttribute('aria-label','Параметр условия');
      if (fields.indexOf(rule.field)<0) fields.push(rule.field);
      fields.forEach(function (key) {field.appendChild(option(key,names[key] || key));});field.value=rule.field;
      var op=document.createElement('select');op.setAttribute('aria-label','Сравнение');Object.keys(ops).forEach(function (key) {op.appendChild(option(key,ops[key]));});op.value=rule.op;
      var useSelect=['plan_id','house_id'].indexOf(rule.field)>=0 && ['eq','neq'].indexOf(rule.op)>=0;
      var input=document.createElement(useSelect?'select':'input');input.setAttribute('aria-label','Значение условия');input.placeholder='Значение';input.maxLength=7500;
      var list=document.createElement('datalist');list.id='yandex-values-'+index;if(!useSelect)input.setAttribute('list',list.id);
      var values=new Map();
      (inventory.items || []).forEach(function (item) {
        var value=rule.field==='plan_id' || rule.field==='house_id' ? item[rule.field] : (item.feed_parameters || {})[rule.field] || (item.source_values || {})[rule.field];
        if (value==null || typeof value==='object') return;value=String(value);
        values.set(value,rule.field==='plan_id' ? (item.rooms || 'Студия')+' комн. · '+item.area+' м²' : rule.field==='house_id' ? (item.house || value) : value);
      });
      if(useSelect)input.appendChild(option('','Выберите значение'));
      if(useSelect && rule.value && !values.has(rule.value))input.appendChild(option(rule.value,'Сохранённое значение (сейчас отсутствует)'));
      values.forEach(function (label,value) {(useSelect?input:list).appendChild(option(value,label));});input.value=rule.value;
      field.addEventListener('change',function () {rule.field=field.value;rule.value='';renderConditions(inventory);page=0;renderLots();});
      op.addEventListener('change',function () {rule.op=op.value;renderConditions(inventory);page=0;renderLots();});
      input.addEventListener(useSelect?'change':'input',function () {rule.value=input.value;page=0;renderLots();});
      var remove=document.createElement('button');remove.type='button';remove.className='button button-secondary';remove.textContent='Убрать';remove.addEventListener('click',function () {draft.conditions.splice(index,1);renderConditions(inventory);page=0;renderLots();});
      row.append(field,op,input,list,remove);root.appendChild(row);
    });
  }
  function closeGallery(lotId) {
    if($('yandex-image-picker').open)$('yandex-image-picker').close();
    active='';renderLots();
    var tile=Array.from($('yandex-lots').children).find(function (node) {return node.dataset.yandexLot===lotId;});
    if(tile){tile.focus({preventScroll:true});tile.scrollIntoView({block:'center',inline:'nearest'});}
  }
  function renderGallery(record) {
    var root=$('yandex-image-gallery');root.replaceChildren();
    var picker=$('yandex-image-picker');
    if (!record) {if(picker.open)picker.close();return;}
    var heading=document.createElement('div');heading.className='yandex-picker-heading';root.appendChild(heading);
    var title=document.createElement('h3');title.id='yandex-image-picker-title';title.textContent='Выбор изображения · '+(record.fields.ApartmentNumber?'кв. '+record.fields.ApartmentNumber+' · ':'')+'ID '+record.id;heading.appendChild(title);
    var close=document.createElement('button');close.type='button';close.className='button button-secondary';close.textContent='Закрыть выбор изображений';close.addEventListener('click',function () {closeGallery(record.id);});heading.appendChild(close);
    var note=document.createElement('p');note.textContent='Выберите одну картинку для этой квартиры. После выбора окно закроется, и новая картинка появится в карточке лота.';root.appendChild(note);
    var reset=document.createElement('button');reset.type='button';reset.className='button button-secondary';reset.textContent='Использовать первое изображение автоматически';reset.addEventListener('click',function () {delete draft.images[record.id];closeGallery(record.id);});root.appendChild(reset);
    var gallery=document.createElement('div');gallery.className='yandex-image-options';root.appendChild(gallery);
    var selected;try {selected=api.selectedImage(record,settings());} catch (_) {}
    record.gallery.forEach(function (image,index) {
      var button=document.createElement('button');button.type='button';button.className='yandex-image-choice'+(selected && selected.url===image.url?' selected':'');button.setAttribute('aria-pressed',String(Boolean(selected && selected.url===image.url)));
      var img=document.createElement('img');img.src=image.url;img.alt='Изображение '+(index+1);img.loading='lazy';
      var label=document.createElement('span');label.textContent='Изображение '+(index+1)+(image.id==='brand-card'?' · брендированная карточка':'');button.append(img,label);
      button.addEventListener('click',function () {draft.images[record.id]={id:image.id,url:image.url};closeGallery(record.id);});gallery.appendChild(button);
    });
    if(!picker.open){picker.showModal();picker.scrollTop=0;close.focus({preventScroll:true});}
  }
  function renderLots() {
    var root=$('yandex-lots');root.replaceChildren();$('yandex-image-gallery').replaceChildren();
    $('yandex-exact-count').textContent=draft.include_ids.length?'Точный выбор: '+draft.include_ids.length+' квартир':'Без ограничения по ID';
    $('yandex-clear-selection').disabled=!draft.include_ids.length;
    if (!snapshot) {$('yandex-selection-count').textContent='Загрузите опубликованную выборку для проверки условий и выбора изображений.';return;}
    var selected;
    try {selected=eligible();} catch (error) {$('yandex-selection-count').textContent=error.message;return;}
    var query=$('yandex-lot-search').value.trim().toLowerCase();
    var visible=selected.filter(function (r) {return !query || (r.id+' '+(r.fields.ApartmentNumber || '')).toLowerCase().indexOf(query)>=0;});
    var pages=Math.max(1,Math.ceil(visible.length/20));page=Math.min(page,pages-1);
    $('yandex-selection-count').textContent='Подходят: '+selected.length+' из '+all.length+'. Индивидуально выбрано изображений: '+Object.keys(draft.images).filter(function (id) {return selected.some(function (r) {return r.id===id;});}).length+'.';
    $('yandex-page-number').textContent=(page+1)+' / '+pages;$('yandex-page-prev').disabled=page===0;$('yandex-page-next').disabled=page===pages-1;
    visible.slice(page*20,page*20+20).forEach(function (record) {
      var button=document.createElement('button');button.type='button';button.className='yandex-lot-tile'+(active===record.id?' selected':'');button.dataset.yandexLot=record.id;
      var image, error='';try {image=api.selectedImage(record,settings());} catch (e) {error=e.message;}
      if (image) {var img=document.createElement('img');img.src=image.url;img.alt='';img.loading='lazy';button.appendChild(img);}
      var label=document.createElement('span');label.textContent=(record.fields.ApartmentNumber?'Кв. '+record.fields.ApartmentNumber+' · ':'')+'ID '+record.id+' · '+(record.fields.Rooms || 'Студия')+' комн. · '+(record.fields.Square || '—')+' м²'+(draft.images[record.id]?' · свой выбор':' · первое изображение')+(error?' · Требуется выбрать изображение':'');button.appendChild(label);
      button.addEventListener('click',function () {active=record.id;renderLots();});root.appendChild(button);
    });
    renderGallery(selected.find(function (record) {return record.id===active;}));
  }
  async function refresh() {
    if (loading) return false;
    var current=++sequence;loading=true;$('yandex-preview-selection').disabled=true;
    try {var data=await load();if(current!==sequence)return false;snapshot=data;inventory=data.inventory;all=api.records(data.xml,data.inventory);renderConditions(inventory);page=0;renderLots();return true;}
    catch(error) {if(current===sequence)report(error);return false;}
    finally {if(current===sequence){loading=false;$('yandex-preview-selection').disabled=false;}}
  }
  var inventory;
  function open(value,items,loader,openChessboard) {
    ++sequence;loading=false;snapshot=null;all=[];page=0;active='';draft=api.normalizeSettings(value);inventory=items;load=loader;chessboard=openChessboard;
    $('yandex-lot-search').value='';$('yandex-preview-selection').disabled=false;renderConditions(inventory);renderLots();
  }
  $('yandex-add-condition').addEventListener('click',function () {draft.conditions.push({field:'Rooms',op:'eq',value:''});renderConditions(inventory);});
  $('yandex-preview-selection').addEventListener('click',refresh);
  $('yandex-lot-search').addEventListener('input',function () {page=0;renderLots();});
  $('yandex-page-prev').addEventListener('click',function () {page--;renderLots();});$('yandex-page-next').addEventListener('click',function () {page++;renderLots();});
  $('yandex-clear-selection').addEventListener('click',function () {draft.include_ids=[];page=0;renderLots();});
  $('yandex-open-chessboard').addEventListener('click',async function () {try {settings();if(!snapshot && !(await refresh()))return;chessboard();}catch(error){report(error);}});
  $('yandex-image-picker').addEventListener('keydown',function (event) {if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeGallery(active);}});
  $('yandex-image-picker').addEventListener('cancel',function (event) {event.preventDefault();closeGallery(active);});
  $('yandex-image-picker').addEventListener('click',function (event) {var rect=this.getBoundingClientRect();if(event.target===this && (event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom))closeGallery(active);});
  window.FEED_STUDIO_YANDEX_EDITOR={open:open,settings:settings,candidates:function () {return eligible(true).map(function (r) {return Object.assign({},r.item || {},{id:r.id,rooms:r.fields.Rooms,area:r.fields.Square,floor:r.fields.Floor,source_values:r.fields});});},selectedIds:function () {return draft.include_ids.slice();},applyIds:function (ids) {draft.include_ids=ids;page=0;renderLots();}};
}());
