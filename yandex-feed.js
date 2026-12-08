(function () {
  'use strict';

  var FIELDS = ['ID', 'URL', 'Image', 'Title', 'Description', 'Price', 'Currency'];
  var TOKENS = ['id', 'house_id', 'apartment_number'];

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

  function generate(xml, options) {
    var template = validateTemplate(options.urlTemplate);
    if (/<!DOCTYPE/i.test(xml)) throw new Error('Исходящий XML содержит неподдерживаемый DOCTYPE.');
    var documentXml = new DOMParser().parseFromString(xml, 'application/xml');
    if (documentXml.querySelector('parsererror') || documentXml.documentElement.localName !== 'Ads') throw new Error('Не удалось прочитать опубликованный XML-фид.');
    var ads = Array.from(documentXml.documentElement.children).filter(function (node) { return node.localName === 'Ad'; });
    if (!ads.length) throw new Error('В опубликованном фиде нет предложений для выгрузки.');
    var rows = [];
    var issues = [];
    var seen = new Set();
    ads.forEach(function (ad) {
      var id = text(ad, 'Id');
      var values = { id: id, house_id: text(ad, 'NewDevelopmentId'), apartment_number: text(ad, 'ApartmentNumber') };
      var messages = [];
      if (!id || seen.has(id)) messages.push('отсутствует или повторяется ID лота');
      seen.add(id);
      var url = template.replace(/\{([^{}]+)\}/g, function (match, token) {
        if (!values[token]) messages.push('нет значения для {' + token + '}');
        return encodeURIComponent(values[token]);
      });
      var images = child(ad, 'Images');
      var image = images && Array.from(images.children).filter(function (node) { return node.localName === 'Image'; }).map(function (node) { return node.getAttribute('url') || node.textContent.trim(); }).find(function (value) {
        try { return /^https?:$/.test(new URL(value).protocol); } catch (error) { return false; }
      });
      if (!image) messages.push('нет ссылки на изображение');
      var price = text(ad, 'Price');
      if (price && (!/^\d+(?:\.\d+)?$/.test(price) || !Number.isFinite(Number(price)) || Number(price) <= 0)) messages.push('некорректная цена');
      if (messages.length) { issues.push({ id: id, messages: messages }); return; }
      var rooms = text(ad, 'Rooms');
      var title = ['0', 'Студия'].indexOf(rooms) >= 0 ? 'Квартира-студия' : rooms ? rooms + '-комнатная квартира' : 'Квартира';
      var area = text(ad, 'Square').replace('.', ',');
      title = text(ad, 'Title') || title + (area ? ', ' + area + ' м²' : '') + ' — ' + options.projectName;
      rows.push([id, new URL(url).href, image, title, plainText(text(ad, 'Description')), price, price ? 'RUB' : '']);
    });
    if (issues.length) {
      var error = new Error('Не удалось сформировать фид: проверьте ' + issues.length + ' предложений.');
      error.issues = issues;
      throw error;
    }
    return { csv: [FIELDS].concat(rows).map(function (row) { return row.map(csvCell).join(','); }).join('\r\n') + '\r\n', offers: rows.length };
  }

  window.FEED_STUDIO_YANDEX = { generate: generate, validateTemplate: validateTemplate };
}());
