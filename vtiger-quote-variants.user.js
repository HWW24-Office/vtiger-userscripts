// ==UserScript==
// @name         VTiger Quote Laufzeitvarianten
// @namespace    hw24.vtiger.quote.variants
// @version      1.0.4
// @description  Angebotsvarianten mit Produktlaufzeit, EK und dem VK der Quote erstellen
// @updateURL    https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/vtiger-quote-variants.user.js
// @downloadURL  https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/vtiger-quote-variants.user.js
// @match        https://vtiger.hardwarewartung.com/index.php*
// @grant        none
// @noframes
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';

  const S = value => String(value ?? '').trim();
  const norm = value => S(value).replace(/\s+/g, ' ').toLowerCase();
  const IDENTITY = ['name', 'vendor', 'sla', 'country', 'manufacturer', 'category'];
  const roundMoney = value => Math.round((value + Number.EPSILON) * 100) / 100;

  function monthsValue(value) {
    const match = S(value).match(/^(\d{1,3})(?:[.,]0+)?(?:\s*(?:months?|monate?))?$/i);
    if (!match || Number(match[1]) < 1) throw new Error('Ungültige Produktlaufzeit: ' + S(value));
    return Number(match[1]);
  }

  // Keine stillschweigende Interpretation von z.B. "1.000" ohne bekanntes Dezimalzeichen.
  function moneyValue(raw, decimal = '') {
    // Detailansichten hängen z.B. " €" an; Edit-Felder enthalten meist nur die Zahl.
    // Genau eine Währungsangabe am Anfang oder Ende entfernen, keine Zeichen mitten im Betrag.
    const currency = '(?:\\p{Sc}|EUR|USD|GBP|CHF|CAD|AUD|JPY|CNY|SEK|NOK|DKK|PLN|CZK|HUF|RON)';
    let value = S(raw).replace(new RegExp(`^${currency}\\s*|\\s*${currency}$`, 'iu'), '')
      .replace(/[\s\u00a0\u202f']/g, '');
    if (!/^[+]?\d[\d.,]*$/.test(value)) throw new Error('Ungültiger Preis: ' + raw);
    if (decimal === ',' || decimal === '.') {
      const grouping = decimal === ',' ? '.' : ',';
      const parts = value.split(decimal);
      if (parts.length > 2 || (parts[1] !== undefined && !/^\d+$/.test(parts[1]))) throw new Error('Ungültiger Preis: ' + raw);
      const integer = parts[0];
      if (integer.includes(grouping)) {
        const groups = integer.replace(/^\+/, '').split(grouping);
        if (!/^\d{1,3}$/.test(groups[0]) || groups.slice(1).some(g => !/^\d{3}$/.test(g))) throw new Error('Ungültige Preisgruppierung: ' + raw);
      }
      value = integer.split(grouping).join('') + (parts[1] === undefined ? '' : '.' + parts[1]);
    } else if (value.includes('.') && value.includes(',')) {
      return moneyValue(value, value.lastIndexOf('.') > value.lastIndexOf(',') ? '.' : ',');
    } else if (/[.,]/.test(value)) {
      const pieces = value.split(/[.,]/);
      if (pieces.length !== 2 || pieces[1].length === 3) throw new Error('Dezimalzeichen für Preis "' + raw + '" nicht eindeutig. Bitte im Dialog auswählen.');
      value = value.replace(',', '.');
    }
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) throw new Error('Ungültiger Preis: ' + raw);
    return number;
  }

  function moneyText(value, decimal) {
    if (!Number.isFinite(value) || value < 0) throw new Error('Berechneter Preis ist ungültig.');
    return roundMoney(value).toFixed(2).replace('.', decimal === ',' ? ',' : '.');
  }

  function scalePrice(price, from, to) {
    const result = roundMoney(price * monthsValue(to) / monthsValue(from));
    if (!Number.isFinite(result) || result < 0) throw new Error('Berechneter Preis ist ungültig.');
    return result;
  }

  function sameProduct(a, b) {
    return IDENTITY.every(key => a[key] !== undefined && b[key] !== undefined && norm(a[key]) === norm(b[key]));
  }

  function candidateChoice(candidates) {
    if (!candidates.length) return 'clone';
    return new Set(candidates.map(p => roundMoney(p.cost))).size === 1
      ? [...candidates].sort((a, b) => Number(a.id) - Number(b.id))[0].id : '';
  }

  function parseDate(value) {
    const match = S(value).match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if (!match) return null;
    const date = new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]));
    return date.getFullYear() === Number(match[3]) && date.getMonth() === Number(match[2]) - 1 && date.getDate() === Number(match[1]) ? date : null;
  }

  function adjustDescription(description, months, updateDates) {
    if (!updateDates) return { text: description, note: 'Service-Daten beibehalten' };
    const startLine = description.match(/^[ \t]*Service[ \t]*Start[ \t]*:[ \t]*([^\r\n]*)/im);
    const start = startLine && parseDate(startLine[1]);
    if (!start) return { text: description, note: 'Kein gültiger Service Start: Daten beibehalten' };
    const end = new Date(start);
    end.setMonth(end.getMonth() + months);
    end.setDate(end.getDate() - 1);
    const formatted = `${String(end.getDate()).padStart(2, '0')}.${String(end.getMonth() + 1).padStart(2, '0')}.${end.getFullYear()}`;
    const rx = /(^[ \t]*Service[ \t]*(?:Ende|End)[ \t]*:[ \t]*)[^\r\n]*/gim;
    const text = rx.test(description)
      ? description.replace(rx, (_, label) => label + formatted)
      : description + '\nService Ende: ' + formatted;
    return { text, note: 'Service Ende: ' + formatted };
  }

  function detailField(doc, names, labels = []) {
    let field;
    for (const name of names) {
      field = doc.getElementById('Products_detailView_fieldValue_' + name);
      if (field) break;
    }
    if (!field) {
      const label = [...doc.querySelectorAll('[id^="Products_detailView_fieldLabel_"]')]
        .find(el => labels.includes(norm(el.textContent).replace(/[:*]+$/, '').trim()));
      if (label) field = doc.getElementById(label.id.replace('fieldLabel', 'fieldValue'));
    }
    if (!field) return undefined;
    const value = field.querySelector('.value') || field;
    return S(value.textContent);
  }

  function readProduct(doc, id, decimal) {
    const get = (names, labels) => detailField(doc, names, labels);
    const product = {
      id: String(id),
      name: get(['productname'], ['product name', 'produktname']),
      vendor: get(['vendor_id'], ['vendor name', 'vendor', 'anbieter', 'lieferant']),
      sla: get([], ['sla', 'service level agreement']),
      country: get([], ['country', 'land']),
      manufacturer: get(['manufacturer'], ['manufacturer', 'hersteller']),
      category: get(['productcategory'], ['product category', 'produktkategorie'])
    };
    for (const key of IDENTITY) {
      if (product[key] === undefined || (key === 'name' && !product[key])) throw new Error(`Produkt ${id}: Feld "${key}" konnte nicht gelesen werden.`);
    }
    product.months = monthsValue(get(['cf_1203'], ['duration in months', 'duration', 'laufzeit']));
    product.cost = moneyValue(get(['purchase_cost'], ['purchase cost', 'einkaufspreis', 'ek']), decimal);
    const listPrice = get(['cf_2205'], ['listenpreis', 'list price']);
    if (listPrice === undefined) throw new Error(`Produkt ${id}: Listenpreis-Kennzeichen fehlt.`);
    if (!/^(?:yes|ja|1|true|on|✓|✔|no|nein|0|false|off|—|-)?$/i.test(listPrice)) throw new Error(`Produkt ${id}: Listenpreis-Kennzeichen nicht erkennbar: ${listPrice}`);
    product.listPrice = /^(?:yes|ja|1|true|on|✓|✔)$/i.test(listPrice);
    return product;
  }

  function readSearchPage(doc) {
    const container = doc.querySelector('.listViewPageDiv, #listViewContent, #listview-table, table.listview-table');
    if (!container) throw new Error('Produktsuche lieferte keine erkennbare VTiger-Liste (Anmeldung/Berechtigung prüfen).');
    const ids = [...new Set([...doc.querySelectorAll('tr.listViewEntries[data-id]')].map(row => row.getAttribute('data-id')))];
    if (ids.some(id => !/^\d+$/.test(id))) throw new Error('Produktsuche: ungültige Produkt-ID.');
    const next = doc.querySelector('#nextPageButton');
    const nextExists = doc.querySelector('#nextPageExists, input[name="nextPageExists"]');
    let more = ids.length > 0;
    if (nextExists && /^(true|false|0|1)$/i.test(nextExists.value)) more = /^(true|1)$/i.test(nextExists.value);
    else if (next) more = !(next.disabled || next.classList.contains('disabled') || next.parentElement?.classList.contains('disabled'));
    if (!ids.length && more) throw new Error('Produktsuche: Seitennavigation und Ergebnisliste widersprechen sich.');
    return { ids, more };
  }

  function allProductsViewId(doc) {
    for (const el of doc.querySelectorAll('#customFilter option, select[name="viewname"] option, [data-filter-id], a.filterName')) {
      const label = norm(el.getAttribute('data-filter-name') || el.getAttribute('title') || el.querySelector('.filterName')?.textContent || el.textContent);
      if (!['all', 'alle', 'all products', 'alle produkte'].includes(label)) continue;
      const href = el.getAttribute('href');
      const id = el.getAttribute('data-filter-id') || el.getAttribute('value')
        || (href ? new URL(href, 'https://vtiger.invalid/').searchParams.get('viewname') : '');
      if (/^\d+$/.test(id || '')) return id;
    }
    throw new Error('Der Produktfilter „All/Alle“ konnte nicht ermittelt werden. Die Listenpreis-Suche wird nicht mit einem möglicherweise eingeschränkten Filter ausgeführt.');
  }

  function productFingerprint(product, target) {
    return JSON.stringify([product.id, ...IDENTITY.map(key => norm(product[key])), product.months, product.cost, product.listPrice, target]);
  }

  function assertNewProduct(product, source, target) {
    if (product.id === source.id || !sameProduct(product, source) || product.months !== target
      || roundMoney(product.cost) !== scalePrice(source.cost, source.months, target) || product.listPrice !== source.listPrice) {
      throw new Error(`Produkt ${product.id} entspricht nicht der geplanten Kopie von Produkt ${source.id}.`);
    }
  }

  // Node-Tests verwenden dieselben Funktionen wie das Userscript.
  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = { monthsValue, moneyValue, moneyText, scalePrice, sameProduct, candidateChoice, parseDate, adjustDescription,
      detailField, readProduct, readSearchPage, allProductsViewId, productFingerprint, assertNewProduct };
    return;
  }

  if (window.top !== window.self || document.getElementById('hw24-quote-variants')) return;
  const params = new URLSearchParams(location.search);
  if (params.get('module') !== 'Quotes' || !['Edit', 'Detail'].includes(params.get('view'))) return;

  const fire = field => ['input', 'change', 'blur'].forEach(type => field.dispatchEvent(new Event(type, { bubbles: true })));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const quoteId = params.get('record');
  let busy = false;
  let applied = false;
  let allProductsView = '';
  const productWorkers = new Set();

  function closeProductWorker(worker) {
    try {
      if (!worker.win.closed) worker.win.close();
      if (worker.win.closed) productWorkers.delete(worker);
    } catch (error) { console.warn('[HW24 Varianten] Arbeitsfenster konnte nicht geschlossen werden:', error); }
  }

  function urlFor(module, view, record, duplicate = false) {
    const url = new URL('index.php', location.href);
    url.search = new URLSearchParams({ module, view, record, app: params.get('app') || 'MARKETING', ...(duplicate ? { isDuplicate: 'true' } : {}) }).toString();
    return url;
  }

  function element(tag, text, parent) {
    const el = document.createElement(tag);
    if (text !== undefined) el.textContent = text;
    parent?.appendChild(el);
    return el;
  }

  function button(text, parent, handler) {
    const el = element('button', text, parent);
    el.type = 'button';
    el.onclick = handler;
    return el;
  }

  function getDecimal(win = window) {
    try {
      const value = win.app?.getUserPreferences?.('currency_decimal_separator');
      if (value === '.' || value === ',') return value;
    } catch { /* Der Dialog erlaubt die explizite Auswahl. */ }
    const value = win.document.querySelector('[name="currency_decimal_separator"], #currency_decimal_separator')?.value;
    return value === '.' || value === ',' ? value : '';
  }

  function inferQuoteDecimal(form) {
    const separators = new Set([...form.querySelectorAll('#lineItemTab input[name^="listPrice"]')]
      .map(field => S(field.value).match(/([.,])\d{1,2}$/)?.[1]).filter(Boolean));
    if (separators.size > 1) throw new Error('Unterschiedliche Preisformate im Angebot. Bitte das Dezimalzeichen auswählen.');
    if (!separators.size) throw new Error('Das Dezimalzeichen ist nicht erkennbar. Bitte im Dialog Komma oder Punkt auswählen.');
    return [...separators][0];
  }

  async function fetchDoc(url) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(url, { credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) throw new Error(`VTiger-Abruf fehlgeschlagen: HTTP ${response.status}`);
      return new DOMParser().parseFromString(await response.text(), 'text/html');
    } finally { clearTimeout(timeout); }
  }

  async function fetchProduct(id, decimal) {
    if (!/^\d+$/.test(S(id))) throw new Error('Keine gültige Produkt-ID: ' + id);
    return readProduct(await fetchDoc(urlFor('Products', 'Detail', id)), id, decimal);
  }

  async function findCandidates(source, target, decimal, report, cache) {
    const matches = [];
    const seen = new Set();
    if (!allProductsView) {
      const listURL = new URL('index.php', location.href);
      listURL.search = new URLSearchParams({ module: 'Products', view: 'List' }).toString();
      allProductsView = allProductsViewId(await fetchDoc(listURL));
    }
    for (let page = 1; page <= 200; page++) {
      report(`Listenpreis-Suche: ${source.name}, Seite ${page} …`);
      const url = new URL('index.php', location.href);
      url.search = new URLSearchParams({ module: 'Products', view: 'List', viewname: allProductsView, page: String(page),
        search_params: JSON.stringify([[['productname', 'e', source.name], ['cf_1203', 'e', String(target)]]]) }).toString();
      const result = readSearchPage(await fetchDoc(url));
      for (const id of result.ids) {
        if (seen.has(id)) throw new Error('Produktsuche wiederholt Ergebnisse. Es wird kein Produkt auf Basis einer unvollständigen Suche erstellt.');
        seen.add(id);
        if (!cache.has(id)) cache.set(id, await fetchProduct(id, decimal));
        const candidate = cache.get(id);
        if (candidate.listPrice && candidate.months === target && sameProduct(source, candidate)) matches.push(candidate);
      }
      if (!result.more) return matches;
    }
    throw new Error('Produktsuche umfasst mehr als 200 Seiten. Suche konnte nicht vollständig abgeschlossen werden.');
  }

  function duplicateForm(doc, module) {
    const form = doc.querySelector('form#EditView, form[name="EditView"]');
    if (!form) throw new Error(`${module}: VTiger-Bearbeitungsformular nicht gefunden.`);
    const record = form.querySelector('[name="record"]');
    if (!record || !['', '0'].includes(S(record.value))) throw new Error(`${module}: Formular ist keine neue Kopie. Bestehende Datensätze werden nicht überschrieben.`);
    if (form.querySelector('[name="module"]')?.value !== module) throw new Error('Unerwartetes VTiger-Modul im Formular.');
    return form;
  }

  function quoteRows(form) {
    return [...form.querySelectorAll('#lineItemTab tr.lineItemRow[id^="row"], #lineItemTab tr.inventoryRow')]
      .filter(row => row.querySelector('input[name^="hdnProductId"]')?.value && !row.classList.contains('deleted'));
  }

  function quoteVersionField(form) {
    const matches = new Set();
    const isVersion = text => ['quoteversion', 'angebotsversion'].includes(norm(text).replace(/[\s_:*\-]/g, ''));
    const add = field => {
      if (field && form.contains(field) && field.matches('input:not([type="checkbox"]):not([type="radio"]), select')) matches.add(field);
    };
    for (const field of form.querySelectorAll('input, select')) {
      if (isVersion(field.name) || isVersion(field.getAttribute('data-label')) || isVersion(field.getAttribute('aria-label'))) add(field);
    }
    for (const label of form.querySelectorAll('label, .fieldLabel')) {
      if (!isVersion(label.textContent)) continue;
      add(label.control);
      if (label.htmlFor) add(form.ownerDocument.getElementById(label.htmlFor));
      const cell = label.closest('td');
      const container = cell?.nextElementSibling || label.nextElementSibling;
      if (container?.matches('input, select')) add(container);
      else if (container) {
        const fields = container.querySelectorAll('input:not([type="hidden"]), select');
        if (fields.length === 1) add(fields[0]);
      }
    }
    if (matches.size !== 1) throw new Error('Das Feld „Quote Version“ konnte nicht eindeutig erkannt werden. Bitte Feldname/HTML des Eingabefelds bereitstellen.');
    const field = [...matches][0];
    if (field.disabled || (field.tagName === 'SELECT' && ![...field.options].some(option => option.value === '0'))) {
      throw new Error('Das Feld „Quote Version“ kann nicht auf 0 gesetzt werden.');
    }
    return field;
  }

  function quoteCostFields(row, number) {
    // VTiger kann Stück-EK (nur id) und Positions-EK (name) getrennt halten.
    const keyMatches = (field, display = false) => [field.name, field.id].some(key =>
      (display ? /^(?:purchase_?cost|hdnPurchaseCost)\d*_display$/i : /^(?:purchase_?cost|hdnPurchaseCost)\d*$/i).test(key || ''));
    const inputs = [...row.querySelectorAll('input')].filter(field => keyMatches(field));
    const storage = inputs.filter(field => field.name);
    const unitFields = inputs.filter(field => !field.name);
    const unit = unitFields[0] || null;
    const displays = [...row.querySelectorAll('[id], input[name], span.purchaseCost')]
      .filter(field => keyMatches(field, true) || field.matches('span.purchaseCost'));
    if (!storage.length || storage.some(field => field.disabled)
      || unitFields.length > 1 || (unit && (unit.disabled || !storage.some(field => field.name === unit.id)))) {
      throw new Error(`Position ${number}: Das speicherbare Purchase-Cost-Feld konnte nicht erkannt werden. Bitte Feldname/HTML des EK-Felds bereitstellen.`);
    }
    return { storage, displays, unit };
  }

  function captureRows(form, decimal) {
    const rows = quoteRows(form);
    if (!rows.length) throw new Error('Keine Produktpositionen in der Angebotskopie gefunden.');
    return rows.map((row, index) => {
      const idField = row.querySelector('input[name^="hdnProductId"]');
      const type = row.querySelector('input[name^="lineItemType"]')?.value;
      if (type && type !== 'Products') throw new Error(`Position ${index + 1} ist kein Produkt. Service-Positionen werden noch nicht unterstützt.`);
      const price = row.querySelector('input[name^="listPrice"]');
      const quantity = row.querySelector('input[name^="qty"]');
      const name = row.querySelector('input[id^="productName"], input[name^="productName"]');
      const description = row.querySelector('textarea[name*="comment"], textarea[id^="comment"]');
      if (!price || !quantity || !name || !description) throw new Error(`Position ${index + 1}: benötigte Angebotsfelder fehlen.`);
      const cost = quoteCostFields(row, index + 1);
      const oldCost = moneyValue((cost.unit || cost.storage[0]).value, decimal);
      const costQuantity = cost.unit ? moneyValue(quantity.value, decimal) : null;
      const expectedStoredCost = cost.unit ? roundMoney(oldCost * costQuantity) : oldCost;
      if (cost.storage.some(field => roundMoney(moneyValue(field.value, decimal)) !== roundMoney(expectedStoredCost))) {
        throw new Error(`Position ${index + 1}: Purchase Cost passt nicht zu Stück-EK × Menge. Bitte die Positionswerte prüfen.`);
      }
      const fields = [...row.querySelectorAll('input, textarea, select')];
      const snapshot = fields.map(field => ({ field, value: field.value, checked: field.checked }));
      return { row, number: index + 1, id: S(idField.value), idField, price, quantity, name, description,
        oldPrice: moneyValue(price.value, decimal), cost, oldCost, costQuantity, snapshot };
    });
  }

  function assertUnchanged(form, lines) {
    duplicateForm(document, 'Quotes');
    const current = quoteRows(form);
    if (current.length !== lines.length || lines.some((line, index) => current[index] !== line.row
      || !line.row.isConnected || line.snapshot.some(s => s.field.value !== s.value || s.field.checked !== s.checked))) {
      throw new Error('Die Angebotspositionen wurden zwischenzeitlich geändert. Bitte die Vorschau neu erstellen.');
    }
  }

  function journalFor(target) {
    let job = new URLSearchParams(location.search).get('hw24VariantJob');
    if (!job) {
      job = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
      const url = new URL(location.href);
      url.searchParams.set('hw24VariantJob', job);
      history.replaceState(history.state, '', url);
    }
    const key = `hw24-quote-variant:${quoteId}:${job}:${target}`;
    let entries;
    try { entries = JSON.parse(sessionStorage.getItem(key) || '{}'); }
    catch { throw new Error('Der gespeicherte Variantenfortschritt ist nicht lesbar. Bitte den Vorgang prüfen.'); }
    return {
      get: fingerprint => entries[fingerprint],
      set(fingerprint, value) { entries[fingerprint] = value; sessionStorage.setItem(key, JSON.stringify(entries)); },
      checkBaseline(lines) {
        const baseline = JSON.stringify(lines.map(line => line.snapshot.map(s => [s.field.name || s.field.id, s.value, s.checked ?? null])));
        if (entries.applied && entries.baseline !== baseline) throw new Error('Diese Variante wurde bereits übernommen und die Positionen entsprechen nicht mehr dem Ausgangsstand. Eine erneute Preisumrechnung wird verhindert. Für eine weitere Variante das Ausgangsangebot neu duplizieren.');
        entries.baseline = baseline;
        sessionStorage.setItem(key, JSON.stringify(entries));
      },
      finish() { entries.applied = true; sessionStorage.setItem(key, JSON.stringify(entries)); }
    };
  }

  async function cloneProduct(source, target, decimal, worker, journal, report) {
    const fingerprint = productFingerprint(source, target);
    const previous = journal.get(fingerprint);
    if (previous) {
      let id = previous.id;
      if (!id) {
        id = prompt(`Der Speicherversuch für Produkt ${source.id} ist noch nicht eindeutig abgeschlossen.\nFalls die Kopie bereits gespeichert wurde, hier ihre neue Produkt-ID eingeben.\nFalls nicht: das separate Produktfenster prüfen. Es wird keine zweite Kopie automatisch angelegt.`, '');
        if (!id) throw new Error(`Produkt ${source.id}: Speichervorgang zuerst klären; noch keine Angebotspositionen geändert.`);
      }
      const product = await fetchProduct(S(id), decimal);
      assertNewProduct(product, source, target);
      journal.set(fingerprint, { id: product.id, status: 'saved' });
      return product;
    }

    // Ein echtes Top-Level-Fenster verwenden: VTiger kann eingebettete Formulare
    // per Frame-Busting in die Angebotsansicht umleiten und den Ablauf zerstören.
    const productWindow = worker?.win;
    if (!productWindow || productWindow.closed) throw new Error('Das Produkt-Arbeitsfenster ist geschlossen. Bitte erneut übernehmen.');
    const editURL = urlFor('Products', 'Edit', source.id, true);
    productWindow.location.href = editURL.href;
    try {
      const start = Date.now();
      while (true) {
        if (productWindow.closed) throw new Error('Produkt-Arbeitsfenster wurde geschlossen.');
        const doc = productWindow.document;
        const currentURL = new URL(productWindow.location.href);
        if (currentURL.searchParams.get('module') === 'Products' && currentURL.searchParams.get('view') === 'Edit'
          && currentURL.searchParams.get('record') === source.id && currentURL.searchParams.get('isDuplicate') === 'true'
          && doc?.readyState === 'complete' && doc.querySelector('form#EditView, form[name="EditView"]')) break;
        if (Date.now() - start > 30000) throw new Error('Produktformular konnte nicht geladen werden.');
        await wait(150);
      }
      const form = duplicateForm(productWindow.document, 'Products');
      const duration = form.querySelector('input[name="cf_1203"]');
      const cost = form.querySelector('input[name="purchase_cost"]');
      const unitPrice = form.querySelector('input[name="unit_price"]');
      const save = form.querySelector('button[name="saveButton"], input[name="saveButton"], button[type="submit"]');
      if (!duration || !cost || !unitPrice || !save) throw new Error('Produktformular: Laufzeit, EK, VK oder Speichern-Button fehlt.');
      if (duration.disabled || duration.readOnly || cost.disabled || cost.readOnly || save.disabled) throw new Error('Produktformular ist noch nicht bereit oder Laufzeit/EK sind nicht bearbeitbar.');
      const frameDecimal = getDecimal(productWindow) || decimal;
      if (monthsValue(duration.value) !== source.months || roundMoney(moneyValue(cost.value, frameDecimal)) !== roundMoney(source.cost)) {
        throw new Error('Produktdaten haben sich seit der Vorschau geändert. Bitte neu planen.');
      }
      const originalUnitPrice = unitPrice.value;
      duration.value = String(target);
      cost.value = moneyText(scalePrice(source.cost, source.months, target), frameDecimal);
      for (const field of [duration, cost]) {
        for (const type of ['input', 'change', 'blur']) field.dispatchEvent(new productWindow.Event(type, { bubbles: true }));
      }
      if (unitPrice.value !== originalUnitPrice) throw new Error('VTiger hat den Produkt-VK beim Ändern des EK verändert. Bitte das Produktformular prüfen.');
      if (!form.checkValidity()) throw new Error('Produktformular enthält nicht ausgefüllte Pflichtfelder. Bitte zuerst das Ausgangsprodukt vervollständigen.');
      journal.set(fingerprint, { status: 'pending', sourceId: source.id });
      worker.uncertain = true;
      report(`Produkt ${source.id}: Kopie wird mit ${target} Monaten gespeichert …`);
      save.click(); // Regulärer VTiger-Speicherweg inkl. JS, Währungsformatierung und CSRF.
      const savingSince = Date.now();
      while (Date.now() - savingSince < 60000) {
        await wait(250);
        if (productWindow.closed) throw new Error('Produktfenster während des Speicherns geschlossen. Speicherergebnis bitte prüfen.');
        const url = new URL(productWindow.location.href);
        const newId = url.searchParams.get('record');
        if (url.searchParams.get('module') === 'Products' && url.searchParams.get('view') === 'Detail' && /^\d+$/.test(newId || '') && newId !== source.id) {
          journal.set(fingerprint, { id: newId, status: 'verify' });
          const product = await fetchProduct(newId, decimal);
          assertNewProduct(product, source, target);
          journal.set(fingerprint, { id: newId, status: 'saved' });
          worker.uncertain = false;
          return product;
        }
      }
      throw new Error('Keine eindeutige Speicherbestätigung nach 60 Sekunden. Bitte das separate Produktfenster prüfen.');
    } catch (error) {
      throw new Error(`Produkt ${source.id}: ${error.message}`);
    }
  }

  function openDialog() {
    const overlay = element('div', undefined, document.body);
    overlay.className = 'hw24-variant-overlay';
    const box = element('section', undefined, overlay);
    box.className = 'hw24-variant-dialog';
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    element('h3', 'Angebotsvariante erstellen', box);
    const settings = element('div', undefined, box);
    const monthsLabel = element('label', 'Ziellaufzeit (Monate): ', settings);
    const targetInput = element('input', undefined, monthsLabel);
    targetInput.type = 'number'; targetInput.min = '1'; targetInput.max = '999'; targetInput.step = '1';
    targetInput.value = params.get('hw24VariantMonths') || '36';
    const decimalLabel = element('label', ' Dezimalzeichen: ', settings);
    const decimalInput = element('select', undefined, decimalLabel);
    for (const [value, text] of [['', 'Automatisch'], [',', 'Komma (1.234,56)'], ['.', 'Punkt (1,234.56)']]) {
      const option = element('option', text, decimalInput); option.value = value;
    }
    decimalInput.value = getDecimal();
    const datesLabel = element('label', undefined, element('p', undefined, box));
    const datesInput = element('input', undefined, datesLabel); datesInput.type = 'checkbox'; datesInput.checked = true;
    datesLabel.appendChild(document.createTextNode(' Service-Enddaten aus dem vorhandenen Service Start und der neuen Laufzeit berechnen'));
    element('p', 'Quote-VK = bisheriger Positionspreis × Laufzeitfaktor. Produkt-VK, Mengen und Rabatte bleiben erhalten. Neue Produkte werden gespeichert; das Angebot speicherst du anschließend selbst.', box);
    const status = element('p', '', box); status.setAttribute('role', 'status');
    const preview = element('div', undefined, box);
    const actions = element('div', undefined, box);
    let plan;
    const report = text => { status.textContent = text; };
    const lockInputs = locked => box.querySelectorAll('input, select').forEach(field => { field.disabled = locked; });

    const build = button('Vorschau erstellen', actions, async () => {
      if (busy) return;
      busy = true; build.disabled = apply.disabled = close.disabled = true;
      lockInputs(true);
      preview.replaceChildren(); plan = null;
      try {
        const target = monthsValue(targetInput.value);
        const selectedDecimal = decimalInput.value;
        const form = duplicateForm(document, 'Quotes');
        const decimal = selectedDecimal || inferQuoteDecimal(form);
        const lines = captureRows(form, decimal);
        const versionField = quoteVersionField(form);
        const oldVersion = versionField.value;
        const journal = journalFor(target);
        journal.checkBaseline(lines);
        const cache = new Map();
        const groups = [];
        for (const id of new Set(lines.map(line => line.id))) {
          report('Lade Produkt ' + id + ' …');
          const source = await fetchProduct(id, decimal);
          cache.set(id, source);
          let candidates = [];
          if (source.months === target) candidates = [source];
          else if (source.listPrice) candidates = await findCandidates(source, target, decimal, report, cache);
          groups.push({ source, candidates, choice: candidateChoice(candidates) });
        }
        assertUnchanged(form, lines);
        plan = { target, decimal, selectedDecimal, updateDates: datesInput.checked, form, lines, groups, journal, versionField, oldVersion };
        renderPlan(plan, preview);
        report('Vorschau bereit. Bei unterschiedlichen Listenpreis-EKs bitte ein Produkt auswählen.');
        apply.disabled = false;
      } catch (error) { report(error.message); }
      finally { busy = false; build.disabled = close.disabled = false; lockInputs(false); }
    });

    const apply = button('Variante übernehmen', actions, async () => {
      if (!plan || busy || applied) return;
      busy = true; build.disabled = apply.disabled = close.disabled = true;
      lockInputs(true);
      let worker;
      try {
        if (targetInput.value !== String(plan.target) || decimalInput.value !== plan.selectedDecimal || datesInput.checked !== plan.updateDates) throw new Error('Einstellungen geändert. Bitte die Vorschau neu erstellen.');
        assertUnchanged(plan.form, plan.lines);
        if (!plan.versionField.isConnected || plan.versionField.value !== plan.oldVersion) throw new Error('Quote Version wurde geändert. Bitte die Vorschau neu erstellen.');
        for (const group of plan.groups) {
          if (!group.choice) throw new Error(`Bitte für ${group.source.name} ein Listenpreis-Produkt auswählen.`);
        }
        // Direkt im Klick-Ereignis öffnen, vor dem ersten await, damit Browser
        // die automatische Produktverarbeitung nicht als verspätetes Popup blockieren.
        if (plan.groups.some(group => group.choice === 'clone' && !plan.journal.get(productFingerprint(group.source, plan.target)))) {
          const win = window.open('about:blank', '_blank', 'popup=yes,width=1100,height=800');
          if (!win || win.closed) throw new Error('Produkt-Arbeitsfenster blockiert. Bitte Popups für VTiger zulassen und erneut „Variante übernehmen“ klicken.');
          worker = { win, uncertain: false };
          productWorkers.add(worker);
          win.document.title = 'VTiger – Produktvarianten werden vorbereitet';
          win.document.body.textContent = 'Produktvarianten werden automatisch erstellt. Dieses Fenster bitte bis zum Abschluss geöffnet lassen. Die Angebotskopie bleibt im ursprünglichen Fenster.';
        }
        // Vor dem ersten Speichern Quellen und Wiederverwendungen erneut prüfen.
        for (const group of plan.groups) {
          const fresh = await fetchProduct(group.source.id, plan.decimal);
          if (productFingerprint(fresh, plan.target) !== productFingerprint(group.source, plan.target)) throw new Error(`Produkt ${fresh.id} wurde geändert. Bitte neu planen.`);
          if (group.choice !== 'clone') {
            const selected = group.candidates.find(p => p.id === group.choice);
            const current = await fetchProduct(selected.id, plan.decimal);
            if (!sameProduct(current, group.source) || current.months !== plan.target || current.cost !== selected.cost || current.listPrice !== selected.listPrice) throw new Error(`Listenpreis-Produkt ${selected.id} wurde geändert. Bitte neu planen.`);
            group.resolved = current;
          }
        }
        for (const group of plan.groups) {
          assertUnchanged(plan.form, plan.lines);
          if (group.choice === 'clone') {
            // Gleichwertige Listenpreis-Kopien innerhalb dieses Laufs nur einmal anlegen.
            const existing = group.source.listPrice && plan.groups.find(other => other.resolved
              && other.resolved.listPrice && other.resolved.months === plan.target && sameProduct(other.resolved, group.source)
              && roundMoney(other.resolved.cost) === scalePrice(group.source.cost, group.source.months, plan.target));
            group.resolved = existing ? existing.resolved : await cloneProduct(group.source, plan.target, plan.decimal, worker, plan.journal, report);
          }
        }
        assertUnchanged(plan.form, plan.lines);
        if (!plan.versionField.isConnected || plan.versionField.value !== plan.oldVersion) throw new Error('Quote Version wurde geändert. Bitte die Vorschau neu erstellen.');
        const changes = prepareQuoteChanges(plan);
        // Journal vor DOM-Änderungen schreiben: ein Reload darf Preise nicht nochmals multiplizieren.
        plan.journal.finish();
        applied = true;
        applyQuoteChanges(changes, plan);
        // Auch nach einer Wiederaufnahme noch offene Arbeitsfenster schließen.
        for (const openWorker of productWorkers) closeProductWorker(openWorker);
        const copies = new Set(plan.groups.filter(g => g.choice === 'clone').map(g => g.resolved.id)).size;
        const message = `Fertig: ${copies} Produktkopie(n) erstellt bzw. aus diesem Vorgang übernommen.\n${plan.lines.length} Angebotsposition(en) mit Selling Price und Purchase Cost aktualisiert.\nQuote Version: 0.\n\nBitte das Angebot jetzt in VTiger speichern.`;
        report(message);
        element('p', 'Verwendete Produkte: ' + plan.groups.map(g => `${g.source.id} → ${g.resolved.id}`).join(', '), preview);
        alert(message);
      } catch (error) {
        report(error.message + ' Bereits gespeicherte Produktkopien werden beim Fortsetzen wiederverwendet.');
        apply.disabled = false;
      } finally {
        if (worker && !worker.uncertain) closeProductWorker(worker);
        busy = false; close.disabled = false; build.disabled = apply.disabled = applied; lockInputs(applied);
      }
    });
    apply.disabled = true;
    const close = button('Schließen', actions, () => { if (!busy) overlay.remove(); });
  }

  function renderPlan(plan, parent) {
    const table = element('table', undefined, parent);
    const head = element('tr', undefined, element('thead', undefined, table));
    for (const title of ['Produkt', 'Laufzeit', 'EK im Produkt', 'Aktion / Zielprodukt']) element('th', title, head);
    const body = element('tbody', undefined, table);
    for (const group of plan.groups) {
      const row = element('tr', undefined, body);
      element('td', `${group.source.name} (#${group.source.id})`, row);
      element('td', `${group.source.months} → ${plan.target} Monate`, row);
      const cost = element('td', '', row);
      const action = element('td', undefined, row);
      const updateCost = () => {
        const selected = group.candidates.find(p => p.id === group.choice);
        const targetCost = group.choice === 'clone' ? scalePrice(group.source.cost, group.source.months, plan.target) : selected?.cost;
        cost.textContent = moneyText(group.source.cost, plan.decimal) + ' → ' + (targetCost === undefined ? 'bitte auswählen' : moneyText(targetCost, plan.decimal));
      };
      if (!group.candidates.length) element('span', 'Neues Produkt duplizieren', action);
      else {
        const select = element('select', undefined, action);
        if (!group.choice) { const option = element('option', 'Bitte EK / Produkt auswählen', select); option.value = ''; }
        for (const candidate of group.candidates) {
          const option = element('option', `#${candidate.id} – EK ${moneyText(candidate.cost, plan.decimal)}`, select);
          option.value = candidate.id;
        }
        select.value = group.choice;
        select.onchange = () => { group.choice = select.value; updateCost(); };
      }
      updateCost();
    }
    const prices = element('table', undefined, parent);
    const header = element('tr', undefined, element('thead', undefined, prices));
    for (const title of ['Position', 'Quote-VK bisher', 'Quote-VK neu', 'Service-Daten']) element('th', title, header);
    const rows = element('tbody', undefined, prices);
    for (const line of plan.lines) {
      const source = plan.groups.find(g => g.source.id === line.id).source;
      const row = element('tr', undefined, rows);
      element('td', String(line.number), row);
      element('td', moneyText(line.oldPrice, plan.decimal), row);
      element('td', moneyText(scalePrice(line.oldPrice, source.months, plan.target), plan.decimal), row);
      element('td', adjustDescription(line.description.value, plan.target, plan.updateDates).note, row);
    }
  }

  function prepareQuoteChanges(plan) {
    return plan.lines.map(line => {
      const group = plan.groups.find(g => g.source.id === line.id);
      const source = group.source;
      const product = group.resolved;
      const fields = [[line.idField, product.id], [line.name, product.name],
        [line.price, moneyText(scalePrice(line.oldPrice, source.months, plan.target), plan.decimal)],
        [line.description, adjustDescription(line.description.value, plan.target, plan.updateDates).text]];
      // Quote-EK pro Stück relativ anpassen: die Quote kann eine andere Währung haben.
      if (source.cost === 0 && product.cost !== 0) throw new Error(`Position ${line.number}: EK-Umrechnung von 0 auf einen Listenpreis nicht bestimmbar. Bitte EK manuell klären.`);
      const ratio = source.cost ? product.cost / source.cost : plan.target / source.months;
      const unitCost = roundMoney(line.oldCost * ratio);
      const costValue = moneyText(line.cost.unit ? unitCost * line.costQuantity : unitCost, plan.decimal);
      if (line.cost.unit) fields.push([line.cost.unit, moneyText(unitCost, plan.decimal)]);
      for (const costField of line.cost.storage) fields.push([costField, costValue]);
      for (const display of line.cost.displays) if (display.tagName === 'INPUT') fields.push([display, costValue]);
      return { line, fields, costValue };
    });
  }

  function applyQuoteChanges(changes, plan) {
    for (const { fields } of changes) for (const [field, value] of fields) field.value = value;
    // Kein Product-Autocomplete auslösen: das würde den Produkt-VK in die Quote laden.
    for (const { line, fields } of changes) {
      delete line.price.dataset.hw24Orig;
      delete line.price.dataset.hw24OrigUP;
      for (const [field] of fields) if (field !== line.idField && field !== line.name) fire(field);
      window.jQuery?.(line.price).trigger('focusout');
    }
    for (const { line, costValue } of changes) {
      for (const display of line.cost.displays) {
        if (display.tagName === 'INPUT') continue;
        // Keine verschachtelten Formularelemente durch textContent entfernen.
        const value = display.querySelector('.value') || display;
        if (value.querySelector('input, select, textarea')) continue;
        const oldText = value.textContent;
        value.textContent = /\d/.test(oldText) ? oldText.replace(/\+?\d(?:[\d\s.,'\u00a0\u202f]*\d)?/, costValue) : costValue;
      }
    }
    plan.versionField.value = '0';
    fire(plan.versionField);
    if (plan.versionField.value !== '0') throw new Error('VTiger hat Quote Version überschrieben. Bitte vor dem Speichern auf 0 setzen.');
    for (const { line, fields } of changes) for (const [field, expected] of fields) {
      const isMoney = field === line.price || field === line.cost.unit || line.cost.storage.includes(field) || line.cost.displays.includes(field);
      const unchanged = isMoney ? moneyValue(field.value, plan.decimal) === moneyValue(expected, plan.decimal) : field.value === expected;
      if (!unchanged) throw new Error(`VTiger hat das Feld ${field.name || field.id} bei der Übernahme verändert. Bitte vor dem Speichern prüfen.`);
    }
  }

  const style = element('style', undefined, document.head);
  style.textContent = `
    #hw24-quote-variants{margin:8px;padding:7px 12px;background:#0f766e;color:white;border:0;border-radius:5px;cursor:pointer}
    .hw24-variant-overlay{position:fixed;inset:0;background:#0007;z-index:100000;display:flex;align-items:center;justify-content:center}
    .hw24-variant-dialog{background:white;color:#1f2937;padding:22px;border-radius:10px;width:1100px;max-width:95vw;max-height:90vh;overflow:auto;box-shadow:0 12px 40px #0005}
    .hw24-variant-dialog table{width:100%;margin:16px 0;border-collapse:collapse}
    .hw24-variant-dialog th,.hw24-variant-dialog td{text-align:left;padding:8px;border-bottom:1px solid #d1d5db}
    .hw24-variant-dialog button{margin:8px 8px 0 0;padding:7px 12px;cursor:pointer}
    .hw24-variant-dialog button:disabled{opacity:.5;cursor:default}
    .hw24-variant-dialog input[type=number]{width:85px}.hw24-variant-dialog select{max-width:300px}
  `;

  function inject() {
    if (document.getElementById('hw24-quote-variants')) return;
    const target = document.querySelector('.detailViewButtoncontainer, .detailViewButtonContainer, .detailViewTitle, .editViewHeader, .btn-toolbar');
    if (!target || !/^\d+$/.test(quoteId || '')) return;
    const btn = button('Angebotsvariante erstellen', target, () => {
      if (busy) return;
      if (params.get('view') === 'Detail') {
        const targetMonths = prompt('Ziellaufzeit für die neue Angebotsvariante (Monate):', '36');
        if (targetMonths === null) return;
        try {
          const url = urlFor('Quotes', 'Edit', quoteId, true);
          url.searchParams.set('hw24VariantMonths', String(monthsValue(targetMonths)));
          location.href = url.href;
        } catch (error) { alert(error.message); }
      } else if (params.get('isDuplicate') !== 'true') {
        alert('Bitte das gespeicherte Ausgangsangebot in der Detailansicht öffnen und dort „Angebotsvariante erstellen“ wählen.');
      } else if (applied) {
        alert('Die Variante wurde bereits übernommen. Bitte die Angebotskopie speichern.');
      } else if (!document.querySelector('.hw24-variant-overlay')) openDialog();
    });
    btn.id = 'hw24-quote-variants';
    if (params.get('view') === 'Edit' && params.get('isDuplicate') === 'true' && params.has('hw24VariantMonths')) openDialog();
  }
  inject();
  if (!document.getElementById('hw24-quote-variants')) {
    const observer = new MutationObserver(() => {
      inject();
      if (document.getElementById('hw24-quote-variants')) observer.disconnect();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
})();
