// Orion Realty: local preview and explicit publication have separate lifecycles.
(function () {
  'use strict';
  function mount(channel) {
  const cian = channel === 'cian' ? window.CianExport : null;
  const ns = 'http://webmaster.yandex.ru/schemas/feed/realty/2010-06';
  const defaults = cian ? cian.defaults : {
    complex: '4002877', address: 'пр. Стачки 231/2', company: 'СК "Максимум"',
    phone: '+7 (863) 333-20-02', website: 'https://максимум-ск.рф/', mail: 'info@максимум-ск.рф'
  };
  const stages = {'':'Уточнить', unfinished:'Строится', built:'Построен, не сдан', 'hand-over':'Сдан'};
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
    if (cian) return cian.prepare(xml,mapping);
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
      fields(put(offer,'location'), {country:'Россия','locality-name':'Ростов-на-Дону',
        region:'Ростовская область',district:'Советский район',address:settings.address});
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
        floor:f.Floor,'floors-total':f.Floors,'building-name':'Орион','yandex-building-id':settings.complex,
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
    active.planFirst = saved?.planFirst ?? Boolean(cian);
    for (const [key,value] of Object.entries(defaults)) form.elements.namedItem(key).value = saved?.[key] ?? value;
    const container = byId('yrl-sections');
    container.replaceChildren();
    for (const section of Object.keys(mapping.sections).sort()) {
      const group = document.createElement('fieldset');
      group.dataset.section = section;
      group.innerHTML = cian ? '<legend></legend><label>ID корпуса<input name="house" inputmode="numeric" pattern="[1-9][0-9]{0,17}" placeholder="Уточнить"></label>' : '<legend></legend>' +
        '<label>ID корпуса<input name="house" inputmode="numeric" pattern="[1-9][0-9]*" placeholder="Уточнить"></label>' +
        '<label>Стадия строительства<select name="stage"></select></label>' +
        '<label>Год сдачи<input name="year" type="number" min="1900" max="2200" required></label>' +
        '<label>Квартал<select name="quarter"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>';
      if (!cian) for (const [value,name] of Object.entries(stages)) group.querySelector('select').add(new Option(name,value));
      const initial = {house:mapping.sections[section],stage:'',year:'2028',quarter:'1'};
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
    message.textContent = 'ЖК Орион · квартир: ' + data.lots.length + ' · студий: ' +
      data.lots.filter(lot=>lot.studio).length + ' · групп по секциям: ' + data.counts.size;
    summary();
  }

  const publish = byId('yrl-publish');
  const statusBox = byId('yrl-status');
  const link = byId('yrl-link');
  async function api(session, body) {
    const root = window.FEED_STUDIO_RUNTIME?.serviceRoot;
    const token = window.FEED_STUDIO_CREDENTIAL?.get();
    if (!token || !root) throw Error('Для работы со ссылкой войдите в Feed Studio повторно.');
    const response = await fetch(root.replace(/\/$/,'')+(cian ? '/cian-feed' : '/yandex-realty')+'?project=orion',{
      cache:'no-store',signal:AbortSignal.any([session.controller.signal,AbortSignal.timeout(body?60000:15000)]),
      headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},
      method:body?'POST':'GET',body:body?JSON.stringify(body):undefined
    });
    const result = await response.json();
    if (!response.ok || typeof result.configured !== 'boolean') throw Error(result.error || 'Сервис ссылок недоступен.');
    return result;
  }

  function showStatus(session, status) {
    session.status = status;
    byId('yrl-links').hidden = !status.configured;
    publish.textContent = status.configured ? 'Обновить фид по ссылке' : 'Сформировать по ссылке';
    if (!status.configured) {
      statusBox.textContent = 'Ссылка появится после первого формирования.';
      return;
    }
    link.href = link.textContent = status.url;
    const stamp = new Date(status.generated_at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow'});
    statusBox.textContent = 'Квартир: '+status.offers+' · '+stamp+' МСК · '+
      (status.source_fresh ? 'Фид актуален' : 'По ссылке доступна предыдущая версия. '+(status.error || 'Данные объекта изменились.'));
  }
  byId('yrl-copy').onclick = async () => {
    const button = byId('yrl-copy');
    try { await navigator.clipboard.writeText(link.href); button.textContent='Скопировано'; }
    catch { button.textContent='Выделите ссылку вручную'; }
    setTimeout(()=>{button.textContent='Копировать ссылку';},2000);
  };

  async function open(slug, url) {
    active?.controller.abort();
    const session = active = {controller:new AbortController(),key:(cian ? 'feedStudioCian:v1:' : 'feedStudioRealty:v1:')+slug};
    form.hidden = true;
    byId('yrl-public').hidden = slug!=='orion';
    byId('yrl-links').hidden = true;
    link.removeAttribute('href');
    link.textContent = '';
    statusBox.textContent = 'Проверяем состояние ссылки…';
    publish.disabled = true;
    errorBox.hidden = true;
    form.querySelector('[type=submit]').disabled = false;
    if (slug !== 'orion') {
      message.textContent = 'Выгрузка доступна для ЖК «Орион». Выберите его в меню объектов.';
      return;
    }
    message.textContent = 'Сопоставляем квартиры с данными '+(cian?'Циан':'Яндекс Недвижимости')+'…';
    const load = async path => {
      const response = await fetch(path,{signal:AbortSignal.any([session.controller.signal,AbortSignal.timeout(30000)]),cache:'no-store'});
      if (!response.ok) throw Error('Не удалось получить данные. HTTP ' + response.status);
      return response;
    };
    const statusRequest = api(session).then(status=>{
      if (session === active) showStatus(session,status);
    }).catch(error=>{
      if (session === active) statusBox.textContent = 'Не удалось проверить ссылку. '+error.message;
    });
    try {
      const [xml,mapping] = await Promise.all([load(url).then(r=>r.text()),
        load('assets/orion-'+channel+'.json').then(r=>r.json()),statusRequest]);
      if (session !== active) return;
      session.refresh = async () => {
        const response = await load(url);
        const etag = (response.headers.get('ETag') || '').replace(/^W\//,'');
        return {...prepare(await response.text(),mapping),etag};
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
      const xml = build(data.lots,settings);
      if (!permanent) return download(xml);
      if (!data.etag) throw Error('Не удалось определить версию фида объекта.');
      const status = await api(session,{settings,xml,source_etag:data.etag,offers:data.lots.length,revision:session.status.revision || ''});
      if (session !== active) return;
      showStatus(session,status);
      byId('yrl-store').textContent = JSON.stringify(settings)===JSON.stringify(readSettings()) ?
        'Настройки применены к постоянной ссылке' : 'Есть изменения после формирования';
      if (!form.closest('[role=tabpanel]').hidden && form.closest('.view.active')) byId('yrl-public').scrollIntoView({block:'center'});
    } catch (error) {
      if (active !== session) return;
      errorBox.textContent = 'Файл не сформирован. ' + error.message;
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
    link.download = cian ? 'orion-cian-test.xml' : 'orion-yandex-realty-test.xml';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  return {open};
  }
  window.FeedRealty = mount('yrl');
  if (window.CianExport) window.FeedCian = mount('cian');
  else document.getElementById('cian-message').textContent = 'Не удалось загрузить модуль Циан. Обновите страницу.';
}());
