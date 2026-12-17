(function () {
  'use strict';

  var FIELDS = ['ID', 'URL', 'Image', 'Title', 'Description', 'Price', 'Currency', 'custom_label_0', 'custom_label_1', 'custom_label_2'];
  var TOKENS = ['id', 'house_id', 'apartment_number'];

  function normalizeSettings(value) {
    var source = value == null ? {} : value;
    if (typeof source !== 'object' || Array.isArray(source)) throw new Error('Некорректные условия Яндекса.');
    var conditions = source.conditions === undefined ? [] : source.conditions;
    var ids = source.include_ids === undefined ? [] : source.include_ids;
    var images = source.images === undefined ? {} : source.images;
    if (!Array.isArray(conditions) || !Array.isArray(ids) || !images || typeof images !== 'object' || Array.isArray(images)) throw new Error('Некорректные условия Яндекса.');
    conditions = conditions.map(function (rule) {
      if (!rule || typeof rule.field !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(rule.field) || ['eq','neq','contains','gte','lte','in'].indexOf(rule.op) < 0 || typeof rule.value !== 'string' || !rule.value.trim()) throw new Error('Заполните все условия отбора.');
      if (['gte','lte'].indexOf(rule.op) >= 0 && !/^-?\d+(?:[.,]\d+)?$/.test(rule.value.trim())) throw new Error('Для сравнения укажите число.');
      return {field:rule.field,op:rule.op,value:rule.value.trim()};
    });
    var cleanImages = Object.create(null);
    Object.keys(images).forEach(function (id) {
      var ref = images[id];
      if (!id || !ref || typeof ref.id !== 'string' || typeof ref.url !== 'string' || !/^https?:\/\//.test(ref.url)) throw new Error('Некорректный выбор изображения.');
      cleanImages[id] = {id:ref.id,url:ref.url};
    });
    if (ids.some(function (id) {return typeof id !== 'string' || !id;})) throw new Error('Некорректный выбор квартир.');
    var result = {conditions:conditions,include_ids:Array.from(new Set(ids)),images:cleanImages};
    if (new TextEncoder().encode(JSON.stringify(result)).byteLength > 1024 * 1024) throw new Error('Настройки Яндекса превышают 1 МБ.');
    return result;
  }

  function matches(record, settings, ignoreIds) {
    if (!ignoreIds && settings.include_ids.length && settings.include_ids.indexOf(record.id) < 0) return false;
    return settings.conditions.every(function (rule) {
      var actual = String(record.fields[rule.field] == null ? '' : record.fields[rule.field]).trim();
      if (rule.op === 'eq') return actual === rule.value;
      if (rule.op === 'neq') return actual !== rule.value;
      if (rule.op === 'contains') return actual.toLowerCase().indexOf(rule.value.toLowerCase()) >= 0;
      if (rule.op === 'in') return rule.value.split(';').map(function (v) {return v.trim();}).indexOf(actual) >= 0;
      if (!/^-?\d+(?:[.,]\d+)?$/.test(actual)) return false;
      return rule.op === 'gte' ? Number(actual.replace(',','.')) >= Number(rule.value.replace(',','.')) : Number(actual.replace(',','.')) <= Number(rule.value.replace(',','.'));
    });
  }

  function records(xml, inventory) {
    if (/<!DOCTYPE/i.test(xml)) throw new Error('Исходящий XML содержит неподдерживаемый DOCTYPE.');
    var documentXml = new DOMParser().parseFromString(xml, 'application/xml');
    if (documentXml.querySelector('parsererror') || documentXml.documentElement.localName !== 'Ads') throw new Error('Не удалось прочитать опубликованный XML-фид.');
    var items = new Map((inventory && inventory.items || []).map(function (item) {return [String(item.id),item];}));
    return Array.from(documentXml.documentElement.children).filter(function (node) {return node.localName === 'Ad';}).map(function (ad) {
      var id = text(ad,'Id');
      var item = items.get(id);
      var fields = {};
      Array.from(ad.children).filter(function (node) {return !node.children.length;}).forEach(function (node) {fields[node.localName] = node.textContent.trim();});
      if (item) {fields.plan_id = String(item.plan_id || ''); fields.house_id = String(item.house_id || '');}
      var imageNode = child(ad,'Images');
      var gallery = (imageNode ? Array.from(imageNode.children) : []).filter(function (node) {return node.localName === 'Image';}).map(function (node) {return node.getAttribute('url') || node.textContent.trim();}).filter(function (url) {try {return /^https?:$/.test(new URL(url).protocol);} catch (_) {return false;}}).map(function (url) {
        var image = item && (item.feed_images || []).find(function (entry) {return entry.url === url;});
        return {url:url,id:image ? String(image.id) : ''};
      });
      return {id:id,ad:ad,fields:fields,item:item,gallery:gallery};
    });
  }

  function selectedImage(record, settings) {
    var ref = settings.images[record.id];
    if (!ref) return record.gallery[0];
    var image = ref.id ? record.gallery.find(function (entry) {return entry.id === ref.id;}) : record.gallery.find(function (entry) {return entry.url === ref.url;});
    if (!image) throw new Error('Выбранное изображение больше не входит в опубликованную галерею. Выберите другое.');
    return image;
  }

  function validateTemplate(value) {
    var template = String(value || '').trim();
    if (!template) throw new Error('Укажите URL страницы предложения.');
    var tokens = template.match(/\{[^{}]*\}/g) || [];
    if (tokens.some(function (token) { return TOKENS.indexOf(token.slice(1, -1)) < 0; }) || /[{}]/.test(template.replace(/\{[^{}]*\}/g, ''))) {
      throw new Error('В ссылке поддерживаются только {id}, {house_id}, {apartment_number}.');
    }
    try {
      var url = new URL(template.replace(/\{[^{}]*\}/g, '1'));
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || /\s/.test(template) || template.length > 2048 || template.split('://')[1].split(/[/?#]/)[0].indexOf('{') >= 0) throw new Error('URL');
    } catch (error) {
      throw new Error('Укажите полный HTTP(S) URL страницы на вашем сайте.');
    }
    return template;
  }

  function child(parent, name) {
    return Array.from(parent.children).find(function (node) { return node.localName === name; });
  }

  function text(parent, name) {
    var node = child(parent, name);
    return node ? node.textContent.trim() : '';
  }

  function plainText(value) {
    var template = document.createElement('template');
    template.innerHTML = value;
    template.content.querySelectorAll('script,style').forEach(function (node) { node.remove(); });
    template.content.querySelectorAll('br').forEach(function (node) { node.replaceWith(document.createTextNode('\n')); });
    template.content.querySelectorAll('p,div,li').forEach(function (node) { node.appendChild(document.createTextNode('\n')); });
    return template.content.textContent.split(/\r?\n/).map(function (line) { return line.replace(/\s+/g, ' ').trim(); }).filter(Boolean).join('\n');
  }

  function csvCell(value) {
    var cell = String(value);
    return /[",\r\n]/.test(cell) ? '"' + cell.replace(/"/g, '""') + '"' : cell;
  }

  function withDetails(value, details, separator) {
    function normalized(text) { return text.toLowerCase().replace(/,/g, '.').replace(/\s/g, ''); }
    var existing = normalized(value);
    var missing = details.filter(function (detail) {
      if (!detail) return false;
      var needle = normalized(detail);
      var start = existing.indexOf(needle);
      while (start >= 0) {
        if (start === 0 || !/[0-9]/.test(existing[start - 1])) return false;
        start = existing.indexOf(needle, start + 1);
      }
      return true;
    });
    return value + (value && missing.length ? separator : '') + missing.join(', ');
  }

  function generate(xml, options) {
    var template = validateTemplate(options.urlTemplate);
    var settings = normalizeSettings(options.settings);
    if (!options.inventory && (settings.conditions.some(function (r) {return ['plan_id','house_id'].indexOf(r.field) >= 0;}) || Object.values(settings.images).some(function (r) {return r.id;}))) throw new Error('Для условий или изображений нужен опубликованный каталог квартир.');
    var selected = records(xml,options.inventory).filter(function (record) {return matches(record,settings);});
    if (!selected.length) throw new Error('Нет предложений, подходящих под заданные условия.');
    var rows = [];
    var issues = [];
    var seen = new Set();
    selected.forEach(function (record) {
      var ad = record.ad;
      var id = text(ad, 'Id');
      var values = { id: id, house_id: text(ad, 'NewDevelopmentId'), apartment_number: text(ad, 'ApartmentNumber') };
      var messages = [];
      if (!id || seen.has(id)) messages.push('отсутствует или повторяется ID лота');
      seen.add(id);
      var url = template.replace(/\{([^{}]+)\}/g, function (match, token) {
        if (!values[token]) messages.push('нет значения для {' + token + '}');
        return encodeURIComponent(values[token]);
      });
      var image;
      try {var chosen = selectedImage(record,settings);image = chosen && chosen.url;} catch (error) {messages.push(error.message);}
      if (!image) messages.push('нет ссылки на изображение');
      var price = text(ad, 'Price');
      if (price && (!/^\d+(?:\.\d+)?$/.test(price) || !Number.isFinite(Number(price)) || Number(price) <= 0)) messages.push('некорректная цена');
      if (messages.length) { issues.push({ id: id, messages: messages }); return; }
      var rooms = text(ad, 'Rooms');
      var title = ['0', 'Студия'].indexOf(rooms) >= 0 ? 'Квартира-студия' : rooms ? rooms + '-комнатная квартира' : 'Квартира';
      var area = text(ad, 'Square').replace('.', ',');
      title = text(ad, 'Title') || title + (area ? ', ' + area + ' м²' : '') + ' — ' + options.projectName;
      var floor = text(ad, 'Floor');
      var roomName = ['0', 'Студия'].indexOf(rooms) >= 0 ? 'Квартира-студия' : rooms ? rooms + '-комнатная квартира' : '';
      var details = [roomName, area ? area + ' м²' : '', floor ? floor + ' этаж' : ''];
      rows.push([id, new URL(url).href, image, withDetails(title, details, ' · '), withDetails(plainText(text(ad, 'Description')), details, '\n\n'), price, price ? 'RUB' : '', rooms ? 'Комнат: ' + rooms : '', floor ? 'Этаж: ' + floor : '', area ? 'Площадь: ' + area + ' м²' : '']);
    });
    if (issues.length) {
      var error = new Error('Не удалось сформировать фид: проверьте ' + issues.length + ' предложений.');
      error.issues = issues;
      throw error;
    }
    return { csv: [FIELDS].concat(rows).map(function (row) { return row.map(csvCell).join(','); }).join('\r\n') + '\r\n', offers: rows.length };
  }

  window.FEED_STUDIO_YANDEX = { plainText:plainText, generate:generate, validateTemplate:validateTemplate, normalizeSettings:normalizeSettings, records:records, matches:matches, selectedImage:selectedImage };
}());
