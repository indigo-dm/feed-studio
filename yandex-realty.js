// Realty: local preview and explicit publication have separate lifecycles.
(function () {
  'use strict';
  function mount(channel) {
  const dom = channel==='domclick' ? window.DomclickExport : null;
  const cian = channel === 'cian' ? window.CianExport : null;
  const ns = 'http://webmaster.yandex.ru/schemas/feed/realty/2010-06';
  const defaults = dom ? dom.defaults : cian ? cian.defaults : {
    name:'Орион',city:'Ростов-на-Дону',region:'Ростовская область',district:'Советский район',complex: '4002877', address: 'пр. Стачки 231/2', company: 'СК "Максимум"',
    phone: '+7 (863) 333-20-02', website: 'https://максимум-ск.рф/', mail: 'info@максимум-ск.рф'
  };
  const stages = dom ? {'':'Уточнить',unfinished:'Строится',built:'Построен, не сдан',hand_over:'Сдан в эксплуатацию',ready:'Построен и сдан'} : {'':'Уточнить', unfinished:'Строится', built:'Построен, не сдан', 'hand-over':'Сдан'};
  const byId = id => document.getElementById(id.replace(/^yrl-/,channel+'-'));
  const form = byId('yrl-form');
  const message = byId('yrl-message');
  const report = byId('yrl-report');
  const errorBox = byId('yrl-error');
  let active;

  function characteristics(ad, f) {
    const options = name => Array.from(ad.querySelectorAll(name + ' > Option'),
      node => node.textContent.trim().toLowerCase().replaceAll('ё','е'));
    const one = (values, allowed) => values.length === 1 && allowed.includes(values[0]) ? values[0] : '';
    const view = options('ViewFromWindows');
    const lifts = [f.PassengerElevator, f.CargoElevator];
    return {
      renovation: one([(f.Decoration || '').toLowerCase()], ['без отделки','черновая','чистовая','предчистовая','под ключ']),
      balcony: one(options('BalconyOrLoggiaMulti'), ['балкон','лоджия']),
      'bathroom-unit': one(options('BathroomMulti'), ['совмещенный','раздельный']),
      'window-view': view.includes('во двор') && view.includes('на улицу') ? 'во двор и на улицу' :
        one(view, ['во двор','на улицу']),
      lift: lifts.some(n => Number(n) > 0) ? '1' : lifts.every(n => n === '0') ? '0' : ''
    };
  }

  function prepare(xml, mapping) {
    active.skipped = [];
    const tree = new DOMParser().parseFromString(xml,'application/xml');
    if (tree.documentElement.tagName!=='Ads' || tree.querySelector('parsererror')) throw Error('Некорректный XML объекта.');
    for (const ad of tree.querySelectorAll('Ads > Ad')) {
      const field = name=>ad.querySelector(name)?.textContent.trim();
      const id=field('Id'), row=mapping.lots[id];
      if (!row || row.number!==field('ApartmentNumber') || row.floor &&
          (row.floor!==field('Floor') || Number(row.square.replace(',','.'))!==Number((field('Square')||'').replace(',','.')))) {
        if(dom && row) throw Error('Изменились характеристики квартиры '+id+'. Проверьте соответствие.');
        active.skipped.push(id);
        ad.remove();
      }
    }
    if (active.skipped.length) {
      if (!tree.querySelector('Ad')) throw Error('Нет подтверждённых соответствий. ID: '+active.skipped.slice(0,8).join(', '));
      xml=new XMLSerializer().serializeToString(tree);
    }
    if (dom) return dom.prepare(xml,mapping,active.slug);
    if (cian) return cian.prepare(xml,mapping,active.slug);
    const records = window.FEED_STUDIO_YANDEX.records(xml);
    if (!records.length) throw Error('Нет опубликованных квартир.');
    const seen = new Set();
    const counts = new Map();
    const issues = [];
    const lots = [];
    for (const {id,ad,fields:f,gallery} of records) {
      const row = mapping.lots[id];
      if (!row || row.number !== f.ApartmentNumber || seen.has(row.id)) {
        issues.push('Проверьте соответствие ID Авито и Яндекса для лота ' + id);
        continue;
      }
      seen.add(row.id);
      const studio = f.Rooms === 'Студия';
      const valid = value => /^\d+(?:\.\d+)?$/.test(value) && Number(value) > 0;
      const area = value => String(value || '').replace(',', '.');
      const square = area(f.Square);
      const kitchen = area(f.KitchenSpace || row.kitchen);
      const living = area(f.LivingSpace || row.living);
      if (!valid(square) || !valid(f.Price) || !valid(f.Floor) || !valid(f.Floors) ||
          (!studio && !/^[1-9]\d*$/.test(f.Rooms)) || [living,kitchen].some(v => v && !valid(v))) {
        issues.push('Кв. ' + row.number + ' — проверьте цену, площади, этаж и комнатность');
        continue;
      }
      // The published XML already applies exclusions, custom ordering and versioned promo cards.
      // The crosswalk supplies identifiers only, never additional offers or hidden images.
      const images = gallery.map(image => image.url);
      counts.set(row.section, (counts.get(row.section) || 0) + 1);
      lots.push({row, f, square, living, kitchen, studio, images, extra:characteristics(ad,f),
        description: window.FEED_STUDIO_YANDEX.plainText(f.Description || '').slice(0,10000)});
    }
    if (issues.length) throw Error('Сборка остановлена. Проблемных лотов: ' + issues.length + '. ' + issues.slice(0,5).join('. '));
    return {lots, counts};
  }

  function build(lots, settings) {
    if (cian) return cian.build(lots,settings);
    const doc = document.implementation.createDocument(ns, 'realty-feed');
    const root = doc.documentElement;
    function put(parent, name, value) {
      const node = doc.createElementNS(ns, name);
      if (value !== undefined) node.textContent = value;
      parent.appendChild(node);
      return node;
    }
    function fields(node, values) {
      for (const [key,value] of Object.entries(values)) if (value) put(node,key,value);
    }
    put(root,'generation-date',new Date().toISOString().replace(/\.\d+Z$/, '+00:00'));
    for (const {row,f,square,living,kitchen,studio,images,description,extra} of lots) {
      const section = settings.sections[row.section];
      const offer = put(root,'offer');
      offer.setAttribute('internal-id',row.id);
      fields(offer, {type:'продажа','creation-date':row.created,'property-type':'жилая',
        category:'квартира','deal-status':'продажа от застройщика'});
      fields(put(offer,'location'), {country:'Россия','locality-name':settings.city,
        region:settings.region,district:settings.district,address:settings.address});
      fields(put(offer,'price'), {value:f.Price,currency:'RUB'});
      fields(put(offer,'sales-agent'), {category:'developer',phone:settings.phone,
        organization:settings.company,url:settings.website,email:settings.mail});
      for (const [name,value] of [['area',square],['living-space',living],['kitchen-space',kitchen]]) {
        if (value) fields(put(offer,name), {value,unit:'кв. м'});
      }
      const position = settings.planFirst ? images.indexOf(row.plan) : -1;
      const ordered = position > 0 ? [row.plan, ...images.slice(0,position), ...images.slice(position+1)] : images;
      for (const url of ordered) {
        const image = put(offer,'image',url);
        if (url === row.plan) image.setAttribute('tag','plan');
      }
      if (images.length) put(offer,'is-image-order-change-allowed','false');
      // Webmaster's Realty schema rejects rutube-video-review-url.
      fields(offer, {...extra,description,'new-flat':'да',studio:studio?'1':'',rooms:studio?'':f.Rooms,
        floor:f.Floor,'floors-total':f.Floors,'building-name':settings.name,'yandex-building-id':settings.complex,
        'yandex-house-id':section.house,'building-section':row.section,'built-year':section.year,
        'ready-quarter':section.quarter,'building-state':section.stage,'ceiling-height':f.CeilingHeight});
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(doc)
      .replaceAll('<offer ', '\n  <offer ').replace('</realty-feed>', '\n</realty-feed>');
  }

  function readSettings() {
    const result = {sections:{},planFirst:active.planFirst};
    for (const key of Object.keys(defaults)) result[key] = form.elements.namedItem(key).value.trim();
    for (const group of form.querySelectorAll('fieldset')) {
      result.sections[group.dataset.section] = Object.fromEntries(
        Array.from(group.elements, el => [el.name,el.value.trim()]));
    }
    return result;
  }

  function summary() {
    const settings = readSettings();
    if (dom) return dom.summary(settings,active.data.lots);
    if (cian) return cian.summary(settings,active.data.lots);
    const warnings = [];
    for (const [key,label] of [['house','Нет ID корпуса'],['stage','Не указана стадия строительства']]) {
      let count = 0;
      for (const [section,n] of active.data.counts) if (!settings.sections[section][key]) count += n;
      if (count) warnings.push(label + ' — ' + count + ' из ' + active.data.lots.length + '.');
    }
    report.textContent = warnings.length ? warnings.join(' ') + ' Пустые теги будут пропущены. Файл требует уточнений.' :
      'ID и стадии заполнены. После скачивания проверьте файл в Яндекс Вебмастере.';
    report.classList.toggle('yrl-warning',!!warnings.length);
    const lots = active.data.lots;
    const missing = lots.filter(lot => !lot.images.includes(lot.row.plan)).length;
    const later = lots.filter(lot => lot.images.indexOf(lot.row.plan) > 0).length;
    byId('yrl-plan-first').textContent = settings.planFirst ? 'Вернуть порядок изображений объекта' : 'Поставить планировку первой картинкой';
    byId('yrl-gallery').textContent = 'Изображений в выгрузке: ' + lots.reduce((n,lot)=>n+lot.images.length,0) +
      (settings.planFirst ? '. Только в YRL исходная планировка будет первой у ' + (lots.length-missing) + ' из ' + lots.length + ' квартир. Порядок остальных изображений сохранён.' :
        '. Порядок сохранён как в фиде объекта.' +
        (later ? ' Яндекс рекомендует ставить планировку первой. У ' + later + ' квартир исходная планировка стоит дальше в галерее.' : '')) +
      (missing ? ' Без исходной планировки: ' + missing + '. Скрытые фото не возвращаем.' : '');
    return settings;
  }

  function render(data, mapping, saved) {
    active.planFirst = saved?.planFirst ?? Boolean(cian||dom);
    for (const [key,value] of Object.entries(defaults)) form.elements.namedItem(key).value = saved?.[key] ??
        (active.slug==='orion'||key==='cards' ? value : mapping.defaults?.[key] || '');
    if(dom) dom.bindRegistry(active);
    const container = byId('yrl-sections');
    container.replaceChildren();
    for (const section of (dom && active.slug==='orion' ? ['Орион'] : Object.keys(mapping.sections).sort())) {
      const group = document.createElement('fieldset');
      group.dataset.section = section;
      group.innerHTML = cian ? '<legend></legend><label>ID корпуса<input name="house" inputmode="numeric" pattern="[1-9][0-9]{0,17}" placeholder="Уточнить"></label>' : '<legend></legend>' +
        '<label>ID корпуса<input name="house" inputmode="numeric" pattern="[1-9][0-9]*" placeholder="Уточнить"></label>' +
        '<label>Стадия строительства<select name="stage"></select></label>' +
        '<label>Год сдачи<input name="year" type="number" min="1900" max="2200" required></label>' +
        '<label>Квартал<select name="quarter"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>';
      if (!cian) for (const [value,name] of Object.entries(stages)) group.querySelector('select').add(new Option(name,value));
      const initial = {house:dom && active.slug==='orion'?'182449':mapping.sections[section],stage:'',year:active.slug==='orion'?'2028':'',quarter:'1',...mapping.dates?.[section]};
      for (const field of group.elements) field.value = saved?.sections?.[section]?.[field.name] ?? initial[field.name];
      container.appendChild(group);
    }
    form.hidden = false;
    updateCounts(data);
  }

  function updateCounts(data) {
    for (const group of form.querySelectorAll('fieldset')) {
      const section = group.dataset.section;
      group.querySelector('legend').textContent = section + ' · ' + (data.counts.get(section) || 0) + ' кв.';
    }
    message.textContent = form.elements.namedItem('name').value+' · квартир: ' + data.lots.length + ' · студий: ' +
      data.lots.filter(lot=>lot.studio).length + (dom?' · групп выгрузки: ':' · групп по секциям: ') + data.counts.size;
    if (active.skipped.length) message.textContent+=' · В ожидании сопоставления: '+active.skipped.length+
      ' (ID: '+active.skipped.slice(0,8).join(', ')+(active.skipped.length>8?'…':'')+').';
    message.classList.toggle('yrl-warning',!!active.skipped.length);
    summary();
  }

  const publish = byId('yrl-publish');
  const statusBox = byId('yrl-status');
  const link = byId('yrl-link');
  async function api(session, body) {
    const root = window.FEED_STUDIO_RUNTIME?.serviceRoot;
    const token = window.FEED_STUDIO_CREDENTIAL?.get();
    if (!token || !root) throw Error('Для работы со ссылкой войдите в Feed Studio повторно.');
    const primary = root.replace(/\/$/,'');
    const mirror = 'https://indigo-feed-studio-gateway.pages.dev';
    const path = (dom ? '/domclick-feed' : cian ? '/cian-feed' : '/yandex-realty')+'?project='+encodeURIComponent(session.slug);
    const payload = body && JSON.stringify(body);
    const signal = session.controller.signal;
    async function send(host, write=false) {
      signal.throwIfAborted();
      let response, result;
      try {
        response = await fetch(host+path,{
          redirect:'error',cache:'no-store',signal:AbortSignal.any([signal,AbortSignal.timeout(write?60000:15000)]),
          headers:{Authorization:'Bearer '+token,...(write?{'Content-Type':'application/json'}:{})},
          method:write?'POST':'GET',body:write?payload:undefined
        });
        result = await response.json();
      } catch {
        signal.throwIfAborted();
      }
      if (response?.ok && typeof result?.configured==='boolean') return result;
      if (response && !response.ok && response.status<500)
        throw Error(result?.error || 'Сервис вернул HTTP '+response.status+'.');
      throw Object.assign(Error('Сервис ссылок временно недоступен.'),{transport:true});
    }
    try { return await send(primary,!!body); }
    catch (error) {
      if (!error.transport || primary!=='https://feed-api.indigo-dm.ru' || body?.action) throw error;
    }
    if (!body) return send(mirror);
    // A lost response can follow a successful write. Reconcile before replaying the same CAS.
    const uncertain = Object.assign(Error('Не удалось подтвердить сохранение. Откройте раздел заново и проверьте состояние ссылки.'),{uncertain:true});
    for (let attempt=0;attempt<2;attempt++) {
      let current;
      try { current = await send(mirror); }
      catch { signal.throwIfAborted(); throw uncertain; }
      if ((current.revision||'')!==body.revision) {
        if (current.configured && current.source_fresh && current.manual_revision &&
            current.manual_revision!==session.status?.manual_revision && current.offers===body.offers &&
            JSON.stringify(current.settings)===JSON.stringify(body.settings)) return current;
        throw Error('Фид уже обновился. Откройте раздел заново.');
      }
      if ((current.mapping_etag||'')!==body.mapping_etag) throw Error('Соответствия изменились. Откройте раздел заново.');
      if (attempt) throw uncertain;
      try { return await send(mirror,true); }
      catch (error) { if (!error.transport) throw error; }
    }
  }

  function showStatus(session, status) {
    session.status = status;
    session.version=status.mapping_etag || '';
    if (status.skipped?.length) status.error='Пропущено: '+status.skipped.length+'. Проверьте соответствия и секции.';
    byId('yrl-links').hidden = !status.configured;
    publish.textContent = status.configured ? 'Обновить фид по ссылке' : 'Сформировать по ссылке';
    if (!status.configured) {
      statusBox.textContent = 'Ссылка появится после первого формирования.';
      return;
    }
    link.href = link.textContent = status.url;
    const stamp = new Date(status.generated_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'});
    statusBox.textContent = 'Квартир: '+status.offers+' · '+stamp+' МСК · '+
      (status.source_fresh ? (status.error || 'Фид актуален') : 'По ссылке доступна предыдущая версия. '+(status.error || 'Данные объекта изменились.'));
  }
  byId('yrl-copy').onclick = async () => {
    const button = byId('yrl-copy');
    try { await navigator.clipboard.writeText(link.href); button.textContent='Скопировано'; }
    catch { button.textContent='Выделите ссылку вручную'; }
    setTimeout(()=>{button.textContent='Копировать ссылку';},2000);
  };

  const sourceBox=byId('platform-sources'), sourceInput=byId('platform-url'), sourceInfo=byId('source-info');
  function sources() {
    if (!active || form.closest('[role=tabpanel]').hidden) return;
    const session=active, config=session.config;
    sourceBox.open=!!config && !config.base;
    sourceInput.value=config?.base ? config.base+(dom?'domclick':cian?'cian':'yandex')+'.xml' : '';
    sourceInput.disabled=!config || !!config.locked;
    byId('source-save').hidden=sourceInput.disabled;
    const labels={yrl:'Яндекс Недвижимость',cian:'Циан',domclick:'Домклик'};
    sourceInfo.textContent=!config ? 'Проверяем настройки…' : !config.base ? 'Источник для этого объекта ещё не задан.' :
      Object.keys(config.pending||{}).length ? 'Ожидают сопоставления · '+Object.entries(config.pending).map(([k,v])=>
        labels[k]+': '+v.length+(config.failures?.includes(k)?' (источник недоступен)':'')).join(' · ') :
        'Сопоставление выполняется при обновлении объекта.';
    byId('source-settings').onsubmit=async e=>{
      e.preventDefault();
      if (session!==active || !config || config.locked) return;
      const match=sourceInput.value.trim().match(/^(https:\/\/[a-z0-9-]+\.abc-dev\.ru\/feed\/complex\/[1-9]\d*\/)(?:avito|cian|yandex|domclick)\.xml$/);
      if (!match) {sourceInfo.textContent='Ссылка не подходит для автосопоставления. Проверьте источник и адрес XML-фида объекта.';return;}
      const button=byId('source-save');
      button.disabled=true;
      try {
        await api(session,{action:'source',base:match[1],mapping_etag:session.version});
        if (session!==active) return;
        for (const mod of [window.FeedRealty,window.FeedCian,window.FeedDomclick]) mod?.invalidate(session.slug);
        await open(session.slug,session.url);
        if (!form.closest('[role=tabpanel]').hidden) {
          sourceBox.open=true;
          sourceInfo.textContent='Источник сохранён. Обновите исходный фид объекта или дождитесь обновления по расписанию, затем откройте «Площадки» заново.';
        }
      } catch(error) {
        if (session===active && !form.closest('[role=tabpanel]').hidden) sourceInfo.textContent='Не удалось сохранить источник. '+error.message;
      } finally {button.disabled=false;}
    };
  }
  function invalidate(slug) {
    if(active?.slug===slug) active.stale=true;
  }
  async function open(slug, url) {
    active?.controller.abort();
    const session = active = {slug,url,controller:new AbortController(),key:(dom ? 'feedStudioDomclick:v1:' : cian ? 'feedStudioCian:v1:' : 'feedStudioRealty:v1:')+slug};
    form.hidden = true;
    byId('yrl-public').hidden = true;
    sources();
    byId('yrl-links').hidden = true;
    link.removeAttribute('href');
    link.textContent = '';
    statusBox.textContent = 'Проверяем состояние ссылки…';
    publish.disabled = true;
    errorBox.hidden = true;
    form.querySelector('[type=submit]').disabled = false;
    byId('platform-sources').hidden=false;
    message.textContent = 'Сопоставляем квартиры с данными '+(dom?'Домклика':cian?'Циан':'Яндекс Недвижимости')+'…';
    const load = async path => {
      const response = await fetch(path,{signal:AbortSignal.any([session.controller.signal,AbortSignal.timeout(30000)]),cache:'no-store'});
      if (!response.ok) throw Error('Не удалось получить данные. HTTP ' + response.status);
      return response;
    };
    const statusRequest = api(session).then(status=>{
      if (session === active) {
        session.config=status;
        sources();
        showStatus(session,status);
      }
    }).catch(error=>{
      if (session === active) statusBox.textContent = 'Не удалось проверить ссылку. '+error.message;
    });
    try {
      await statusRequest;
      if (session!==active) return;
      const mapping=session.config?.mapping || (slug==='orion' ? await load('assets/orion-'+channel+'.json').then(r=>r.json()) : null);
      if (session!==active) return;
      if (!session.config && !form.closest('[role=tabpanel]').hidden) sourceInfo.textContent=statusBox.textContent;
      if (!mapping || !Object.keys(mapping.lots).length) {
        message.textContent=!session.config ? statusBox.textContent : session.config.base ?
          'Ожидаем сопоставления. Обновите исходный фид и откройте раздел заново.' :
          'Укажите ссылку на исходный фид в настройках автосопоставления выше.';
        return;
      }
      byId('yrl-public').hidden=false;
      if(dom && slug==='orion') session.registry=await load('assets/orion-domrf.csv').then(r=>r.text());
      const xml=await load(url).then(r=>r.text());
      if (session!==active) return;
      session.refresh = async () => {
        const response = await load(url);
        const etag = (response.headers.get('ETag') || '').replace(/^W\//,'');
        const fresh=await response.text();
        if (session!==active) throw Error('Объект изменился.');
        return {...prepare(fresh,mapping),etag};
      };
      session.data = prepare(xml,mapping);
      let saved;
      try { saved = JSON.parse(localStorage.getItem(session.key)); } catch (_) {}
      const remote = session.status;
      publish.disabled = !remote;
      if (remote?.configured && saved?.revision !== remote.manual_revision) {
        saved = remote.settings;
        byId('yrl-store').textContent = 'Загружены настройки постоянной ссылки';
      } else {
        byId('yrl-store').textContent = saved ? 'Восстановлены настройки этого браузера' : 'Локальные изменения не обновляют ссылку';
      }
      if(dom && slug==='orion') saved={...saved,registry:saved?.registry || session.registry};
      render(session.data,mapping,saved);
    } catch (error) {
      if (session === active) message.textContent = error.message;
    }
  }

  byId('yrl-plan-first').onclick = () => {
    active.planFirst = !active.planFirst;
    summary();
    byId('yrl-store').textContent = 'Изменения не сохранены';
  };
  form.addEventListener('input', () => {
    summary();
    byId('yrl-store').textContent = 'Изменения не сохранены';
  });
  byId('yrl-save').onclick = () => {
    if (!form.reportValidity()) return;
    try {
      localStorage.setItem(active.key,JSON.stringify({...readSettings(),revision:active.status?.manual_revision || ''}));
      byId('yrl-store').textContent = 'Сохранено в этом браузере';
    } catch (_) { byId('yrl-store').textContent = 'Браузер не разрешил сохранение'; }
  };
  form.onsubmit = event => { event.preventDefault(); generate(false); };
  publish.onclick = () => generate(true);
  async function generate(permanent) {
    if (form.hidden || !active?.data || !form.reportValidity()) return;
    const session = active;
    const submit = form.querySelector('[type=submit]');
    if (submit.disabled) return;
    submit.disabled = true;
    publish.disabled = true;
    if (permanent) publish.textContent = 'Формируем…';
    errorBox.hidden = true;
    try {
      const data = await session.refresh();
      if (active !== session || !form.closest('.view.active') || !form.reportValidity()) return;
      session.data = data;
      updateCounts(data);
      const settings = readSettings();
      const xml = dom ? dom.build(data.lots,settings,permanent) : build(data.lots,settings);
      if (!permanent) return download(xml);
      if (!data.etag) throw Error('Не удалось определить версию фида объекта.');
      const status = await api(session,{settings,xml,mapping_etag:session.version,source_etag:data.etag,offers:data.lots.length,revision:session.status.revision || ''});
      if (session !== active) return;
      showStatus(session,status);
      if(dom) delete settings.ids;
      byId('yrl-store').textContent = JSON.stringify(settings)===JSON.stringify(readSettings()) ?
        'Настройки применены к постоянной ссылке' : 'Есть изменения после формирования';
      if (!form.closest('[role=tabpanel]').hidden && form.closest('.view.active')) byId('yrl-public').scrollIntoView({block:'center'});
    } catch (error) {
      if (active !== session) return;
      errorBox.textContent = error.uncertain ? error.message : 'Файл не сформирован. ' +
        (error.message==='Failed to fetch' ? 'Не удалось загрузить данные объекта. Повторите попытку.' : error.message);
      errorBox.hidden = false;
    } finally {
      if (active === session) {
        submit.disabled = false;
        publish.disabled = !session.status;
        publish.textContent = session.status?.configured ? 'Обновить фид по ссылке' : 'Сформировать по ссылке';
      }
    }
  };
  function download(xml) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([xml],{type:'application/xml;charset=utf-8'}));
    link.download = active.slug+(dom ? '-domclick-test.xml' : cian ? '-cian-test.xml' : '-yandex-realty-test.xml');
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  return {open,invalidate,sources:()=>active?.stale ? open(active.slug,active.url) : sources()};
  }
  if(window.DomclickExport) window.FeedDomclick=mount('domclick');
  window.FeedRealty = mount('yrl');
  if (window.CianExport) window.FeedCian = mount('cian');
  else document.getElementById('cian-message').textContent = 'Не удалось загрузить модуль Циан. Обновите страницу.';
}());
