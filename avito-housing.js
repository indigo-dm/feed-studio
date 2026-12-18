/* Avito's public directory. Only the manager's explicit choices enter settings. */
(function () {
  'use strict';
  var norm = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim();
  var title = s => norm(s).replace(/^(жк|жилой комплекс) /, '');
  var has = (text, word) => !!word && (' ' + text + ' ').includes(' ' + word + ' ');
  var esc = s => String(s || '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  var directory, pending, inventory, groups, currentQuery = '', ranked = new Map(), active, page = 0;
  var pageSize = 12;
  function index(data) {
    if (!data.rows || !data.rows.length) throw Error('Пустой справочник');
    var byId = new Map();
    var rows = data.rows.map(([id, name, city, region, address, developer, houses]) => {
      if (![id, ...houses.map(h => h[0])].every(value => /^[1-9]\d{0,17}$/.test(value))) throw Error('Некорректный ID');
      var row = {id, name, city, region, address, developer, houses,
        label: title(name), place: norm(city), firm: norm(developer), street: addressKey(address),
        search: norm([name, city, region, address, developer].join(' '))};
      byId.set(id, row);
      houses.forEach(h => byId.set(h[0], row));
      return row;
    });
    return {rows, byId, date: data.date};
  }
  function addressKey(s) {
    return norm(s).split(' ').filter(x => !['ул','улица','д','дом','г','город','проспект','пер'].includes(x)).join(' ');
  }
  function candidates(project, item, query) {
    var values = item.source_values || {}, src = String(item.house_id || '');
    var cityAddress = norm([values.Region, values.City, values.Address].join(' '));
    var name = title(project), company = norm(values.Developer || values.CompanyName), address = addressKey(values.Address);
    var cacheKey = JSON.stringify([name, src, cityAddress, company, query]);
    if (ranked.has(cacheKey)) return ranked.get(cacheKey);
    var found = [];
    var exact = directory.byId.get(src || query);
    var rows = exact ? [exact] : directory.rows;
    var words = norm(query).split(' ').filter(Boolean);
    for (var row of rows) {
      if (src && directory.byId.has(src) && directory.byId.get(src) !== row) continue;
      if (!exact && words.length && !words.every(w => row.search.includes(w))) continue;
      var reasons = [], score = 0;
      if (src && src === row.id) { score += 100; reasons.push('ID ЖК'); }
      if (name && name === row.label) { score += 40; reasons.push('название'); }
      else if (name.length >= 4 && has(row.label, name)) { score += 12; reasons.push('часть названия'); }
      if (has(cityAddress, row.place)) { score += 30; reasons.push('город'); }
      if (company && row.firm === company) { score += 25; reasons.push('застройщик'); }
      if (address && (score || /\d/.test(row.address)) && has(address, row.street)) {
        score += 35; reasons.push('адрес');
      }
      if (score || words.length || exact) found.push({row, score, reasons});
    }
    found.sort((a,b) => b.score - a.score);
    var results = found.slice(0, 40);
    ranked.set(cacheKey, results);
    return results;
  }
  function suggest(row, group, address) {
    if (!row.houses.length) return row.id;
    if (row.houses.length === 1) return row.houses[0][0];
    var qualifiers = {
      section: /(?:секция|секц)\.?\s*([0-9]+(?:[.,][0-9]+)?[а-яa-z]?)/i,
      entrance: /подъезд\s*№?\s*(\d+)/i,
      building: /(?:корпус|корп|дом|литер|строение)\.?\s*№?\s*([0-9]+[а-яa-z]?|[а-я])(?:\s|$|,|\))/i,
      stage: /(\d+)\s*(?:этап|очередь)/i
    };
    var matches = row.houses.filter(h => {
      var evidence = false;
      for (var key of Object.keys(qualifiers)) {
        if (!group[key]) continue;
        var match = h[1].match(qualifiers[key]) || h[2].match(qualifiers[key]);
        if (!match) continue;
        if (norm(match[1]) !== norm(group[key])) return false;
        evidence = true;
      }
      return evidence || (/\d/.test(h[2]) && has(addressKey(address), addressKey(h[2])) &&
        !row.houses.some(other => other !== h && has(addressKey(other[2]), addressKey(h[2]))));
    });
    return matches.length === 1 ? matches[0][0] : '';
  }
  function collect(items) {
    var map = new Map(), unresolved = [], supplied = 0;
    for (var item of items) {
      var group = item.housing_group || {}, src = String(item.house_id || '');
      var known = directory.byId.get(src);
      if (src && (!known || known.id !== src || !known.houses.length)) {
        if (!known) unresolved.push(item.id); else supplied++;
        continue;
      }
      if (!group.key) { unresolved.push(item.id); continue; }
      if (!map.has(group.key)) map.set(group.key, []);
      map.get(group.key).push(item);
    }
    return {map, unresolved, supplied};
  }
  function groupLabel(item) {
    var g = item.housing_group, v = item.source_values || {};
    return [v.Region, v.City, v.Address, v.Developer || v.CompanyName, g.entrance && 'подъезд ' + g.entrance, item.house_id && 'ЖК ' + item.house_id, g.stage && 'этап ' + g.stage,
      g.building && 'корпус ' + g.building, g.section && 'секция ' + g.section,
      g.plan && 'план ' + g.plan.split('/').pop().slice(-8)].filter(Boolean).join(' · ') || 'Нет адреса и признаков корпуса';
  }
  function renderGroup(ctx, key, lots) {
    var {state, commit, manual} = ctx, item = lots[0], g = item.housing_group;
    var saved = (state.parameterSettings.housing_map || {})[key];
    var options = candidates(state.project.name || inventory.project, item, currentQuery);
    if (saved && !currentQuery && !options.some(o => o.row.id === saved.development_id)) {
      var prior = directory.byId.get(saved.development_id);
      if (prior) options = [{row:prior, reasons:['ранее подтверждено']}].concat(options);
    }
    var card = document.createElement('article');
    card.className = 'housing-row';
    var manualCount = lots.filter(manual).length;
    var existing = item.avito_section && item.avito_section.housing_id;
    card.innerHTML = '<strong>' + esc(groupLabel(item)) + '</strong>' +
      '<details><summary>Квартир в группе — ' + lots.length + (manualCount ? ' · ручных назначений — ' + manualCount : '') +
      '</summary><small>' + lots.map(l => esc((l.source_values || {}).ApartmentNumber || 'ID ' + l.id)).join(', ') + '</small></details>' +
      '<div class="housing-current"></div><label class="field"><span>ЖК в справочнике Авито</span><select data-development></select></label>' +
      '<small data-reason></small><label class="field"><span>Корпус · NewDevelopmentId</span><select data-house></select></label>' +
      '<small data-help></small><div class="housing-actions"><button type="button" class="button button-primary">Подтвердить соответствие</button></div>';
    var dev = card.querySelector('[data-development]'), house = card.querySelector('[data-house]');
    var btn = card.querySelector('button'), status = card.querySelector('.housing-current');
    status.textContent = saved ? 'Подтверждено · ID ' + saved.housing_id : existing ? 'Настроено для объекта · ID ' + existing : 'Соответствие не подтверждено';
    if (saved) {
      var remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'button button-secondary'; remove.textContent = 'Снять привязку';
      remove.onclick = () => commit(key, null);
      btn.after(remove);
    }
    dev.add(new Option(options.length ? 'Выберите ЖК' : 'Совпадений нет. Уточните поиск', ''));
    options.forEach(({row:r}) => dev.add(new Option([r.name,r.city,r.region,r.address,r.developer,r.id].filter(Boolean).join(' · '),r.id)));
    var first = options[0];
    if (saved && !currentQuery) dev.value = saved.development_id;
    else if (first && (first.row.id === item.house_id || first.row.id === currentQuery ||
        (first.score >= 40 && (!options[1] || first.score > options[1].score)))) dev.value = first.row.id;
    function populate() {
      var choice = options.find(o => o.row.id === dev.value), r = choice && choice.row;
      var help = card.querySelector('[data-help]');
      card.querySelector('[data-reason]').textContent = choice ?
        [r.city, r.address, r.developer, choice.reasons.length ? 'Совпадает: ' + choice.reasons.join(', ') : 'Выбрано вручную'].filter(Boolean).join(' · ') : '';
      house.replaceChildren(new Option('Выберите корпус', ''));
      help.textContent = '';
      if (r) {
        var houses = r.houses.length ? r.houses : [[r.id,'Без отдельных корпусов',r.address]];
        houses.forEach(h => house.add(new Option([h[1],h[2],h[0]].filter(Boolean).join(' · '),h[0])));
        var suggested = suggest(r, g, (item.source_values || {}).Address);
        var proposal = saved && saved.development_id === r.id ? saved.housing_id :
          houses.some(h => h[0] === currentQuery) ? currentQuery : suggested;
        house.value = proposal || '';
        if (houses.length > 1 && !(g.building || g.section || g.plan || g.stage || g.entrance || suggested)) {
          help.textContent = 'В фиде нет признаков для разделения корпусов. Назначьте ID точной выборке через шахматку или отдельной квартире ниже.';
          house.disabled = true;
        } else {
          house.disabled = false;
          help.textContent = proposal ? 'Проверьте адрес и ID перед подтверждением.' : 'Автоматически определить корпус не удалось. Выберите его вручную.';
        }
      }
      update();
    }
    function update() {
      btn.disabled = !dev.value || !house.value || house.disabled || !!(saved && saved.housing_id === house.value);
    }
    dev.onchange = populate;
    house.onchange = update;
    btn.onclick = () => {
      if (btn.disabled || inventory !== state.inventory) return;
      commit(key, {development_id: dev.value, housing_id: house.value});
    };
    populate();
    return card;
  }
  function directoryFailure() {
    var root = active.root;
    root.innerHTML = '<p class="helper">Справочник недоступен. Сохранённые соответствия продолжают действовать. Можно скачать XML по ссылке выше и открыть его здесь. Файл останется в браузере.</p>' +
      '<div class="housing-actions"><button type="button" class="button button-secondary">Повторить поиск</button>' +
      '<label class="field"><span>Справочник Авито · XML</span><input type="file" accept=".xml"></label></div><p role="status"></p>';
    root.querySelector('button').onclick = draw;
    root.querySelector('input').onchange = async function () {
      var file = this.files[0];
      if (!file) return;
      try {
        if (file.size > 40000000) throw Error();
        var text = await file.text();
        if (!this.isConnected) return;
        if (/<!doctype/i.test(text)) throw Error();
        var doc = new DOMParser().parseFromString(text, 'application/xml');
        if (doc.querySelector('parsererror')) throw Error();
        var attr = (el, name) => el.getAttribute(name) || '';
        var rows = Array.from(doc.querySelectorAll('Developments > Region > City > Object'), obj => {
          var city = obj.parentElement;
          var houses = Array.from(obj.children).filter(el => el.tagName === 'Housing')
            .map(h => [attr(h,'id'),attr(h,'name'),attr(h,'address')]);
          return [attr(obj,'id'),attr(obj,'name'),attr(city,'name'),attr(city.parentElement,'name'),
            attr(obj,'address'), attr(obj,'developer'),houses];
        });
        directory = index({date:'локального файла', rows});
        draw();
      } catch {
        if (this.isConnected) root.querySelector('[role=status]').textContent = 'Не удалось прочитать справочник. Выберите XML новостроек Авито.';
      }
    };
  }
  async function fetchDirectory() {
    var controller = new AbortController();
    var timer;
    function watch() {
      clearTimeout(timer);
      timer = setTimeout(() => controller.abort(), 30000);
    }
    watch();
    try {
      var response = await fetch('avito-directory.json', {cache:'no-cache', signal:controller.signal});
      if (!response.ok) throw Error('Справочник недоступен');
      if (!response.body || !response.body.getReader) return await response.json();
      var reader = response.body.getReader(), chunks = [], bytes = 0, last = 0;
      while (true) {
        var part = await reader.read();
        if (part.done) break;
        if (!part.value.length) continue;
        watch();
        chunks.push(part.value);
        bytes += part.value.length;
        if (bytes - last >= 100000) {
          var status = active.root.querySelector('[data-directory-loading]');
          if (status) status.textContent = 'Загружаем справочник Авито… Получено ' +
            (bytes / 1000000).toFixed(1).replace('.', ',') + ' МБ';
          last = bytes;
        }
      }
      return await new Response(new Blob(chunks)).json();
    } finally {
      clearTimeout(timer);
    }
  }

  function draw() {
    var {root, state, commit} = active;
    if (inventory !== state.inventory) return;
    if (!directory) {
      root.innerHTML = '<p class="helper" data-directory-loading>Ищем ЖК в справочнике Авито…</p>';
      if (!pending) {
        pending = fetchDirectory()
          .then(data => { directory = index(data); draw(); })
          .catch(() => {
            pending = null;
            directoryFailure();
          });
      }
      return;
    }
    if (!groups) groups = collect(inventory.items);
    var saved = state.parameterSettings.housing_map || {};
    root.innerHTML = '<p class="helper">Справочник Авито от ' + esc(directory.date) + ' · групп для сверки — ' + groups.map.size +
      ' · с ID из фида — ' + groups.supplied + '</p>';
    if (groups.unresolved.length) {
      var note = document.createElement('p');
      note.className = 'helper';
      note.textContent = 'Требуют проверки — ' + groups.unresolved.length + ' (ID лотов: ' + groups.unresolved.slice(0, 10).join(', ') + (groups.unresolved.length > 10 ? '…' : '') + '). Неизвестный ID, противоречивые признаки или данные старой сборки. Обновите исходный фид либо задайте ID вручную.';
      root.appendChild(note);
    }
    if (groups.map.size) {
      var controls = document.createElement('div');
      controls.innerHTML = '<p class="helper">Проверьте предложенные корпуса. Подтверждение охватывает и новые квартиры с теми же признаками. У отдельной квартиры и массового правила приоритет выше. Чтобы обновить XML, нажмите «Применить к фиду».</p>' +
        '<form class="housing-actions"><label class="field"><span>Поиск в справочнике Авито</span><input type="search" placeholder="Название ЖК, город, адрес, застройщик или ID"></label>' +
        '<button class="button button-secondary">Найти</button><button type="button" class="button button-secondary">Автопоиск</button></form>';
      var input = controls.querySelector('input');
      input.value = currentQuery;
      controls.querySelector('form').onsubmit = e => { e.preventDefault(); currentQuery = input.value.trim(); ranked.clear(); draw(); };
      controls.querySelector('[type=button]').onclick = () => { currentQuery = ''; ranked.clear(); draw(); };
      root.appendChild(controls);
      Array.from(groups.map).slice(page * pageSize, (page + 1) * pageSize)
        .forEach(([key, lots]) => root.appendChild(renderGroup(active, key, lots)));
      if (groups.map.size > pageSize) {
        var pager = document.createElement('div');
        pager.className = 'housing-actions';
        pager.innerHTML = '<button type="button" class="button button-secondary">Предыдущие группы</button>' +
          '<span>' + (page + 1) + ' / ' + Math.ceil(groups.map.size / pageSize) + '</span>' +
          '<button type="button" class="button button-secondary">Следующие группы</button>';
        pager.firstElementChild.disabled = page === 0;
        pager.lastElementChild.disabled = (page + 1) * pageSize >= groups.map.size;
        pager.firstElementChild.onclick = () => { page--; draw(); root.scrollIntoView(); };
        pager.lastElementChild.onclick = () => { page++; draw(); root.scrollIntoView(); };
        root.appendChild(pager);
      }
    }
    Object.keys(saved).filter(key => !groups.map.has(key)).forEach(key => {
      var line = document.createElement('p');
      line.textContent = 'Сейчас нет подходящих квартир для ID ' + saved[key].housing_id + '. ';
      var button = document.createElement('button');
      button.type = 'button'; button.className = 'button button-secondary'; button.textContent = 'Снять привязку';
      button.onclick = () => commit(key, null);
      line.appendChild(button); root.appendChild(line);
    });
  }
  window.AvitoHousing = {
    render(ctx) {
      if (inventory !== ctx.state.inventory) {
        inventory = ctx.state.inventory;
        groups = null;
        page = 0;
        currentQuery = '';
        ranked.clear();
      }
      active = ctx;
      draw();
    }
  };
}());
