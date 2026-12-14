(function () {
  'use strict';
  var api = window.FEED_STUDIO_YANDEX;
  var draft, snapshot, all = [], page = 0, active = '', load, chessboard, sequence = 0, loading = false;
  var persist, editRevision=0;
  var $ = function (id) {return document.getElementById(id);};
  var names = {Rooms:'Комнатность',plan_id:'Планировка',house_id:'Дом',Floor:'Этаж',Square:'Площадь, м²',Price:'Цена, ₽',Decoration:'Отделка',ApartmentNumber:'Номер квартиры',NewDevelopmentId:'ID новостройки'};
  var ops = {eq:'Равно',neq:'Не равно',contains:'Содержит',gte:'Не меньше',lte:'Не больше',in:'Одно из (через ;)'};
  function option(value,label) {var node=document.createElement('option');node.value=value;node.textContent=label;return node;}
  function settings() {return api.normalizeSettings(draft);}
  function eligible(ignoreIds) {return all.filter(function (record) {return api.matches(record,settings(),ignoreIds);});}
  function report(error) {$('yandex-export-status').textContent=error.message;}
  function changed() {
    renderLots();
    var value,current=++editRevision,opened=sequence;
    try {value=settings();} catch (_) {$('yandex-draft-status').textContent='Заполните условие — выборка обновится автоматически.';return;}
    if(!persist)return;
    $('yandex-draft-status').textContent='Сохраняем настройки выборки…';
    persist(value).then(function () {if(opened===sequence && current===editRevision)$('yandex-draft-status').textContent='Настройки выборки сохранены. Для обновления фида нажмите «Сформировать и скачать CSV».';},function () {if(opened===sequence && current===editRevision)$('yandex-draft-status').textContent='Выборка сохранена в этом браузере; сервер временно недоступен. Повторите изменение или формирование.';});
  }
  function previewUrl(value) {
    try {
      var url=new URL(value);
      var root=new URL((window.FEED_STUDIO_RUNTIME || {}).serviceRoot || 'https://feed-api.indigo-dm.ru');
      if(url.pathname.indexOf('/media/')===0 && ['indigo-feed-studio-gateway.pages.dev','indigo-feed-studio-upload.indigo-dm-tech.workers.dev','origin-feed-api.indigo-dm.ru'].indexOf(url.hostname)>=0) return root.origin+url.pathname+url.search;
    } catch (_) {}
    return value;
  }
  var imageQueue=[], activeImageLoads=0;
  var imageObserver=null,observedImages=new Map();
  function deferImage(wrap,start) {
    observedImages.forEach(function (_,node) {if(!node.isConnected){imageObserver.unobserve(node);observedImages.delete(node);}});
    if(!window.IntersectionObserver){setTimeout(start,0);return;}
    if(!imageObserver)imageObserver=new IntersectionObserver(function (entries) {entries.forEach(function (entry) {if(entry.isIntersecting){var task=observedImages.get(entry.target);imageObserver.unobserve(entry.target);observedImages.delete(entry.target);if(task)task();}});});
    observedImages.set(wrap,start);imageObserver.observe(wrap);
  }
  function queueImage(task) {
    imageQueue.push(task);
    function drain() {while(activeImageLoads<4 && imageQueue.length){activeImageLoads++;Promise.resolve().then(imageQueue.shift()).catch(function () {}).finally(function () {activeImageLoads--;drain();});}}
    drain();
  }
  function completeImage(bytes) {
    if(bytes.length>=8 && bytes[0]===137 && bytes[1]===80 && bytes[2]===78 && bytes[3]===71) {
      var end=[0,0,0,0,73,69,78,68,174,66,96,130];
      return bytes.length>=20 && end.every(function (value,index) {return bytes[bytes.length-12+index]===value;});
    }
    if(bytes.length>=12 && String.fromCharCode.apply(null,bytes.slice(0,4))==='RIFF' && String.fromCharCode.apply(null,bytes.slice(8,12))==='WEBP')return new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,true)+8===bytes.length;
    if(bytes.length>=2 && bytes[0]===255 && bytes[1]===216)return bytes.length>=4 && bytes[bytes.length-2]===255 && bytes[bytes.length-1]===217;
    return bytes.length>0;
  }
  function recordPreview(record,image) {
    if(image.id==='brand-card' && record.item && (record.item.thumbnail || record.item.image)) {
      var url=record.item.thumbnail || record.item.image;
      return url+(url.indexOf('?')>=0?'&':'?')+'v='+encodeURIComponent(record.item.card_version || snapshot.sourceEtag || 'current');
    }
    return image.url;
  }
  function imagePreview(value,alt,fallback) {
    var wrap=document.createElement('span');wrap.className='yandex-image-preview';
    var img=document.createElement('img');img.alt=alt;img.decoding='async';img.classList.add('hidden');
    var pending=document.createElement('span');pending.className='yandex-image-pending';pending.textContent='Загрузка…';
    var retry=document.createElement('span');retry.className='yandex-image-retry hidden';retry.textContent='Не удалось загрузить. Повторить';retry.setAttribute('role','button');retry.tabIndex=0;
    var attempts=0, timer=null, source=previewUrl(value), backup=previewUrl(fallback || value), generation=0;
    var service=new URL((window.FEED_STUDIO_RUNTIME || {}).serviceRoot || 'https://feed-api.indigo-dm.ru');
    var managed;try {managed=new URL(source).origin===service.origin && new URL(source).pathname.indexOf('/media/')===0;}catch(_){managed=false;}
    img.dataset.previewSrc=source;
    function failed(current) {
      if(current!==generation)return;
      img.classList.add('hidden');
      if(attempts<2){timer=setTimeout(function () {attempts++;start();},attempts?900:350);return;}
      if(backup!==source){source=backup;attempts=0;img.dataset.previewSrc=source;start();return;}
      pending.classList.add('hidden');retry.classList.remove('hidden');wrap.dataset.state='failed';
    }
    function start() {
      if(timer)clearTimeout(timer);
      var current=++generation;
      queueImage(async function () {
        if(!wrap.isConnected || current!==generation)return;
        wrap.dataset.state='loading';retry.classList.add('hidden');pending.classList.remove('hidden');img.classList.add('hidden');
        var target=source+(attempts?(source.indexOf('?')>=0?'&':'?')+'feed_studio_image_retry='+Date.now()+'-'+attempts:'');
        var controller=new AbortController(),blobUrl=null, timeout;
        try {
          var deadline=new Promise(function (_,reject) {timeout=setTimeout(function () {controller.abort();reject(new Error('image_timeout'));},10000);});
          await Promise.race([deadline,(async function () {
            if(managed){
              var response=await fetch(target,{signal:controller.signal,cache:'no-store'});
              if(!response.ok)throw new Error('image_http');
              var bytes=new Uint8Array(await response.arrayBuffer());
              if(!completeImage(bytes))throw new Error('image_incomplete');
              if(current!==generation || !wrap.isConnected)return;
              blobUrl=URL.createObjectURL(new Blob([bytes],{type:response.headers.get('Content-Type') || 'application/octet-stream'}));
            }
            img.src=blobUrl || target;
            await img.decode();
          })()]);
          if(current!==generation || !wrap.isConnected)return;
          img.classList.remove('hidden');pending.classList.add('hidden');wrap.dataset.state='ready';
        }catch(_){failed(current);}
        finally{clearTimeout(timeout);if(blobUrl)URL.revokeObjectURL(blobUrl);}
      });
    }
    function manual(event){event.preventDefault();event.stopPropagation();attempts=0;start();}
    retry.addEventListener('click',manual);retry.addEventListener('keydown',function (event) {if(event.key==='Enter'||event.key===' ')manual(event);});
    wrap.append(img,pending,retry);
    deferImage(wrap,start);
    return wrap;
  }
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
      field.addEventListener('change',function () {rule.field=field.value;rule.value='';renderConditions(inventory);page=0;changed();});
      op.addEventListener('change',function () {rule.op=op.value;renderConditions(inventory);page=0;changed();});
      input.addEventListener(useSelect?'change':'input',function () {rule.value=input.value;page=0;changed();});
      var remove=document.createElement('button');remove.type='button';remove.className='button button-secondary';remove.textContent='Убрать';remove.addEventListener('click',function () {draft.conditions.splice(index,1);renderConditions(inventory);page=0;changed();});
      row.append(field,op,input,list,remove);root.appendChild(row);
    });
  }
  function closeGallery(lotId,save) {
    if($('yandex-image-picker').open)$('yandex-image-picker').close();
    active='';if(save)changed();else renderLots();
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
    var reset=document.createElement('button');reset.type='button';reset.className='button button-secondary';reset.textContent='Использовать первое изображение автоматически';reset.addEventListener('click',function () {delete draft.images[record.id];closeGallery(record.id,true);});root.appendChild(reset);
    var gallery=document.createElement('div');gallery.className='yandex-image-options';root.appendChild(gallery);
    var selected;try {selected=api.selectedImage(record,settings());} catch (_) {}
    record.gallery.forEach(function (image,index) {
      var button=document.createElement('button');button.type='button';button.className='yandex-image-choice'+(selected && selected.url===image.url?' selected':'');button.setAttribute('aria-pressed',String(Boolean(selected && selected.url===image.url)));
      var img=imagePreview(recordPreview(record,image),'Изображение '+(index+1),image.url);
      var label=document.createElement('span');label.textContent='Изображение '+(index+1)+(image.id==='brand-card'?' · брендированная карточка':'');button.append(img,label);
      button.addEventListener('click',function () {draft.images[record.id]={id:image.id,url:image.url};closeGallery(record.id,true);});gallery.appendChild(button);
    });
    if(!picker.open){picker.showModal();picker.scrollTop=0;close.focus({preventScroll:true});}
  }
  function renderLots() {
    var root=$('yandex-lots');root.replaceChildren();$('yandex-image-gallery').replaceChildren();
    $('yandex-exact-count').textContent=draft.include_ids.length?'Точный выбор: '+draft.include_ids.length+' квартир':'Без ограничения по ID';
    $('yandex-clear-selection').disabled=!draft.include_ids.length;
    if (!snapshot) {$('yandex-selection-count').textContent=loading?'Загружаем опубликованные лоты…':'Не удалось загрузить лоты. Нажмите «Обновить выборку».';return;}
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
      if (image) button.appendChild(imagePreview(recordPreview(record,image),'',image.url));
      var label=document.createElement('span');label.textContent=(record.fields.ApartmentNumber?'Кв. '+record.fields.ApartmentNumber+' · ':'')+'ID '+record.id+' · '+(record.fields.Rooms || 'Студия')+' комн. · '+(record.fields.Square || '—')+' м²'+(draft.images[record.id]?' · свой выбор':' · первое изображение')+(error?' · Требуется выбрать изображение':'');button.appendChild(label);
      button.addEventListener('click',function () {active=record.id;renderLots();});root.appendChild(button);
    });
    renderGallery(selected.find(function (record) {return record.id===active;}));
  }
  async function refresh() {
    if (loading) return false;
    var current=++sequence;loading=true;$('yandex-preview-selection').disabled=true;
    try {var data=await load();if(current!==sequence)return false;snapshot=data;inventory=data.inventory;all=api.records(data.xml,data.inventory);renderConditions(inventory);page=0;renderLots();return true;}
    catch(error) {if(current===sequence){loading=false;renderLots();report(error);}return false;}
    finally {if(current===sequence){loading=false;$('yandex-preview-selection').disabled=false;}}
  }
  var inventory;
  function open(value,items,loader,openChessboard,saveSelection) {
    ++sequence;loading=false;snapshot=null;all=[];page=0;active='';draft=api.normalizeSettings(value);inventory=items;load=loader;chessboard=openChessboard;persist=saveSelection;
    $('yandex-draft-status').textContent='Последняя выборка восстановлена. Изменения сохраняются автоматически.';
    $('yandex-lot-search').value='';$('yandex-preview-selection').disabled=false;renderConditions(inventory);refresh();renderLots();
  }
  $('yandex-add-condition').addEventListener('click',function () {draft.conditions.push({field:'Rooms',op:'eq',value:''});renderConditions(inventory);changed();});
  $('yandex-preview-selection').addEventListener('click',refresh);
  $('yandex-lot-search').addEventListener('input',function () {page=0;renderLots();});
  $('yandex-page-prev').addEventListener('click',function () {page--;renderLots();});$('yandex-page-next').addEventListener('click',function () {page++;renderLots();});
  $('yandex-clear-selection').addEventListener('click',function () {draft.include_ids=[];page=0;changed();});
  $('yandex-open-chessboard').addEventListener('click',async function () {try {settings();if(!snapshot && !(await refresh()))return;chessboard();}catch(error){report(error);}});
  $('yandex-image-picker').addEventListener('keydown',function (event) {if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeGallery(active);}});
  $('yandex-image-picker').addEventListener('cancel',function (event) {event.preventDefault();closeGallery(active);});
  $('yandex-image-picker').addEventListener('click',function (event) {var rect=this.getBoundingClientRect();if(event.target===this && (event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom))closeGallery(active);});
  window.FEED_STUDIO_YANDEX_EDITOR={open:open,settings:settings,candidates:function () {return eligible(true).map(function (r) {return Object.assign({},r.item || {},{id:r.id,rooms:r.fields.Rooms,area:r.fields.Square,floor:r.fields.Floor,source_values:r.fields});});},selectedIds:function () {return draft.include_ids.slice();},applyIds:function (ids) {draft.include_ids=ids;page=0;changed();}};
}());
