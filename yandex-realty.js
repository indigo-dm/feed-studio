// Local Orion pilot. This module has no publication or settings API.
(function () {
  'use strict';
  const ns = 'http://webmaster.yandex.ru/schemas/feed/realty/2010-06';
  const defaults = {
    complex: '4002877', address: 'пр. Стачки 231/2', company: 'СК "Максимум"',
    phone: '+7 (863) 333-20-02', website: 'https://максимум-ск.рф/', mail: 'info@максимум-ск.рф'
  };
  const stages = {'':'Уточнить', unfinished:'Строится', built:'Построен, не сдан', 'hand-over':'Сдан'};
  const byId = id => document.getElementById(id);
  const form = byId('yrl-form');
  const message = byId('yrl-message');
  const report = byId('yrl-report');
  byId('platform-realty').onclick = event => {
    event.preventDefault();
    message.closest('article').scrollIntoView({block:'start'});
  };
  let active;

  function prepare(xml, mapping) {
    const records = window.FEED_STUDIO_YANDEX.records(xml);
    if (!records.length) throw Error('Нет опубликованных квартир.');
    const seen = new Set();
    const counts = new Map();
    const issues = [];
    const lots = [];
    for (const {id,fields:f,gallery} of records) {
      const row = mapping.lots[id];
      if (!row || row.number !== f.ApartmentNumber || seen.has(row.id)) {
        issues.push('Проверьте соответствие ID Авито и Яндекса для лота ' + id);
        continue;
      }
      seen.add(row.id);
      if (!gallery.some(x => x.url === row.plan)) {
        issues.push('Кв. ' + row.number + ' — исходная планировка отсутствует в галерее');
        continue;
      }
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
      const images = new Set([row.plan]);
      // Exclude the branded Avito card, keep the published gallery order otherwise.
      for (const {url} of gallery) {
        if (!new URL(url).pathname.includes('/projects/orion/images/')) images.add(url);
      }
      counts.set(row.section, (counts.get(row.section) || 0) + 1);
      lots.push({row, f, square, living, kitchen, studio, images,
        description: window.FEED_STUDIO_YANDEX.plainText(f.Description || '').slice(0,10000)});
    }
    if (issues.length) throw Error('Сборка остановлена. Проблемных лотов: ' + issues.length + '. ' + issues.slice(0,5).join('. '));
    return {lots, counts};
  }

  function build(lots, settings) {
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
    for (const {row,f,square,living,kitchen,studio,images,description} of lots) {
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
      for (const url of images) {
        const image = put(offer,'image',url);
        if (url === row.plan) image.setAttribute('tag','plan');
      }
      fields(offer, {description,'new-flat':'да',studio:studio?'1':'',rooms:studio?'':f.Rooms,
        floor:f.Floor,'floors-total':f.Floors,'building-name':'Орион','yandex-building-id':settings.complex,
        'yandex-house-id':section.house,'building-section':row.section,'built-year':section.year,
        'ready-quarter':section.quarter,'building-state':section.stage,'ceiling-height':f.CeilingHeight});
    }
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(doc)
      .replaceAll('<offer ', '\n  <offer ').replace('</realty-feed>', '\n</realty-feed>');
  }

  function readSettings() {
    const result = {sections:{}};
    for (const key of Object.keys(defaults)) result[key] = form.elements.namedItem(key).value.trim();
    for (const group of form.querySelectorAll('fieldset')) {
      result.sections[group.dataset.section] = Object.fromEntries(
        Array.from(group.elements, el => [el.name,el.value.trim()]));
    }
    return result;
  }

  function summary() {
    const settings = readSettings();
    const warnings = [];
    for (const [key,label] of [['house','Нет ID корпуса'],['stage','Не указана стадия строительства']]) {
      let count = 0;
      for (const [section,n] of active.data.counts) if (!settings.sections[section][key]) count += n;
      if (count) warnings.push(label + ' — ' + count + ' из ' + active.data.lots.length + '.');
    }
    report.textContent = warnings.length ? warnings.join(' ') + ' Пустые теги будут пропущены. Файл требует уточнений.' :
      'ID и стадии заполнены. После скачивания проверьте файл в Яндекс Вебмастере.';
    report.classList.toggle('yrl-warning',!!warnings.length);
    return settings;
  }

  function render(data, mapping, saved) {
    for (const [key,value] of Object.entries(defaults)) form.elements.namedItem(key).value = saved?.[key] ?? value;
    const container = byId('yrl-sections');
    container.replaceChildren();
    for (const section of [...data.counts.keys()].sort()) {
      const group = document.createElement('fieldset');
      group.dataset.section = section;
      group.innerHTML = '<legend></legend>' +
        '<label>ID корпуса<input name="house" inputmode="numeric" pattern="[1-9][0-9]*" placeholder="Уточнить"></label>' +
        '<label>Стадия строительства<select name="stage"></select></label>' +
        '<label>Год сдачи<input name="year" type="number" min="1900" max="2200" required></label>' +
        '<label>Квартал<select name="quarter"><option>1</option><option>2</option><option>3</option><option>4</option></select></label>';
      group.querySelector('legend').textContent = section + ' · ' + data.counts.get(section) + ' кв.';
      for (const [value,name] of Object.entries(stages)) group.querySelector('select').add(new Option(name,value));
      const initial = {house:mapping.sections[section],stage:'',year:'2028',quarter:'1'};
      for (const field of group.elements) field.value = saved?.sections?.[section]?.[field.name] ?? initial[field.name];
      container.appendChild(group);
    }
    message.textContent = 'ЖК Орион · квартир: ' + data.lots.length + ' · студий: ' +
      data.lots.filter(lot=>lot.studio).length + ' · групп по секциям: ' + data.counts.size;
    form.hidden = false;
    summary();
  }

  async function open(slug, url) {
    active?.controller.abort();
    const session = active = {controller:new AbortController(),key:'feedStudioRealty:v1:'+slug};
    form.hidden = true;
    if (slug !== 'orion') {
      message.textContent = 'Пробная выгрузка доступна для ЖК «Орион». Выберите его в меню объектов.';
      return;
    }
    message.textContent = 'Сопоставляем квартиры с данными Яндекс Недвижимости…';
    const load = async path => {
      const response = await fetch(path,{signal:session.controller.signal,cache:'no-store'});
      if (!response.ok) throw Error('Не удалось получить данные. HTTP ' + response.status);
      return response;
    };
    try {
      const [xml,mapping] = await Promise.all([load(url).then(r=>r.text()),
        load('assets/orion-yrl.json').then(r=>r.json())]);
      if (session !== active) return;
      session.data = prepare(xml,mapping);
      let saved;
      try { saved = JSON.parse(localStorage.getItem(session.key)); } catch (_) {}
      byId('yrl-store').textContent = saved ? 'Восстановлены настройки этого браузера' : 'Настройки хранятся только в этом браузере';
      render(session.data,mapping,saved);
    } catch (error) {
      if (session === active) message.textContent = error.message;
    }
  }

  form.addEventListener('input', () => {
    summary();
    byId('yrl-store').textContent = 'Изменения не сохранены';
  });
  byId('yrl-save').onclick = () => {
    if (!form.reportValidity()) return;
    try {
      localStorage.setItem(active.key,JSON.stringify(readSettings()));
      byId('yrl-store').textContent = 'Сохранено в этом браузере';
    } catch (_) { byId('yrl-store').textContent = 'Браузер не разрешил сохранение'; }
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (form.hidden || !active?.data) return;
    const xml = build(active.data.lots,summary());
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([xml],{type:'application/xml;charset=utf-8'}));
    link.download = 'orion-yandex-realty-test.xml';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  };
  window.FeedRealty = {open};
}());
