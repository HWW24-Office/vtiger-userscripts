// ==UserScript==
// @name         VTiger Listenpreis-Produktauswahl
// @namespace    hw24.vtiger.product.cart
// @version      1.0.2
// @description  Listenpreisprodukte über mehrere Suchen sammeln und gemeinsam einfügen
// @updateURL    https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/vtiger-product-cart.user.js
// @downloadURL  https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/vtiger-product-cart.user.js
// @match        https://vtiger.hardwarewartung.com/index.php*
// @grant        none
// @noframes
// @run-at       document-end
// ==/UserScript==

(function () {
  'use strict';
  const S = value => String(value ?? '').trim();
  const norm = value => S(value).toLowerCase().replace(/\s+/g, ' ');
  const yes = value => /^(?:yes|ja|1|true|on|✓|✔)$/i.test(S(value));

  function field(doc, name, labels = []) {
    let value = name && doc.getElementById('Products_detailView_fieldValue_' + name);
    if (!value) {
      const label = [...doc.querySelectorAll('[id^="Products_detailView_fieldLabel_"]')]
        .find(el => labels.includes(norm(el.textContent).replace(/[:*]+$/, '').trim()));
      if (label) value = doc.getElementById(label.id.replace('fieldLabel', 'fieldValue'));
    }
    if (!value) return undefined;
    return S((value.querySelector('.value') || value).textContent);
  }

  function readProduct(doc, id) {
    const name = field(doc, 'productname', ['product name', 'produktname']);
    const flag = field(doc, 'cf_2205', ['listenpreis', 'list price']);
    if (!name || flag === undefined) throw new Error(`Produkt ${id}: Name oder Listenpreis-Kennzeichen nicht lesbar.`);
    if (!/^(?:yes|ja|1|true|on|✓|✔|no|nein|0|false|off|—|-)?$/i.test(flag)) {
      throw new Error(`Produkt ${id}: Unbekanntes Listenpreis-Kennzeichen „${flag}“.`);
    }
    const active = field(doc, 'discontinued', ['product active', 'produkt aktiv', 'aktiv']);
    return {
      id: String(id), name, listPrice: yes(flag), active: active === undefined || yes(active),
      number: field(doc, 'product_no') || S(doc.querySelector('.product_no.value')?.textContent),
      vendor: field(doc, 'vendor_id', ['vendor name', 'vendor', 'anbieter', 'lieferant']) || '',
      sla: field(doc, '', ['sla', 'service level agreement']) || '',
      months: field(doc, 'cf_1203', ['duration in months', 'duration', 'laufzeit']) || '',
      country: field(doc, '', ['country', 'land']) || '',
      price: field(doc, 'unit_price', ['unit price', 'verkaufspreis']) || '—'
    };
  }

  function allView(doc) {
    for (const el of doc.querySelectorAll('#customFilter option, select[name="viewname"] option, [data-filter-id], a.filterName')) {
      const label = norm(el.getAttribute('data-filter-name') || el.title || el.querySelector('.filterName')?.textContent || el.textContent);
      if (!['all', 'alle', 'all products', 'alle produkte'].includes(label)) continue;
      const id = el.getAttribute('data-filter-id') || el.getAttribute('value')
        || new URL(el.getAttribute('href') || '', 'https://vtiger.invalid/').searchParams.get('viewname');
      if (/^\d+$/.test(id || '')) return id;
    }
    throw new Error('Produktfilter „All/Alle“ nicht gefunden. Bitte die Produktliste und Anmeldung prüfen.');
  }

  function readPage(doc) {
    if (!doc.querySelector('.listViewPageDiv, #listViewContent, #listview-table, table.listview-table')) {
      throw new Error('Keine VTiger-Produktliste erhalten. Bitte Anmeldung und Berechtigung prüfen.');
    }
    const ids = [...new Set([...doc.querySelectorAll('tr.listViewEntries[data-id]')].map(el => el.getAttribute('data-id')))];
    if (ids.some(id => !/^\d+$/.test(id))) throw new Error('Ungültige Produkt-ID in der Suche.');
    const flag = doc.querySelector('#nextPageExists, [name="nextPageExists"]');
    const next = doc.querySelector('#nextPageButton');
    let more = ids.length > 0;
    if (flag && /^(true|false|0|1)$/i.test(flag.value)) more = /^(true|1)$/i.test(flag.value);
    else if (next) more = !(next.disabled || next.classList.contains('disabled') || next.parentElement?.classList.contains('disabled'));
    if (!ids.length && more) throw new Error('Widersprüchliche Seitennavigation in der Produktsuche.');
    return { ids, more };
  }

  function quantity(value) {
    const text = S(value).replace(',', '.');
    if (!/^\d+(?:\.\d+)?$/.test(text) || !Number.isFinite(Number(text)) || Number(text) <= 0) {
      throw new Error('Bitte eine Menge größer als 0 eingeben (ohne Tausendertrennzeichen).');
    }
    return Number(text);
  }

  function inventoryPayload(response, id, currency) {
    const payload = response?.success === true && response.result?.[0];
    const data = payload?.[id];
    const validMoney = value => value !== null && value !== undefined && S(value) !== '' && Number.isFinite(Number(value)) && Number(value) >= 0;
    if (!data || Object.keys(payload).length !== 1 || !S(data.name) || !validMoney(data.purchaseCost)
      || !validMoney(data.listprice) || !data.listpricevalues || typeof data.listpricevalues !== 'object'
      || !validMoney(data.listpricevalues[currency]) || !data.taxes || typeof data.taxes !== 'object'
      || typeof data.description !== 'string') {
      throw new Error(`Produkt ${id}: VTiger lieferte keine vollständigen Positionsdaten für die aktuelle Währung.`);
    }
    return payload;
  }

  // Das native addProduct-Ereignis übernimmt dieselben Daten wie die VTiger-Produktauswahl.
  // Bei einem Teilfehler werden bereits angelegte Positionen nicht erneut eingefügt.
  function insertItems(doc, jq, items, onInserted) {
    const add = doc.getElementById('addProduct');
    const table = doc.getElementById('lineItemTab');
    if (!add || add.disabled || !table || typeof jq !== 'function') throw new Error('Native VTiger-Produktübernahme ist nicht bereit.');
    const rows = () => [...table.querySelectorAll('tr.lineItemRow, tr.inventoryRow')].filter(row => row.id !== 'row0');
    let completed = 0;
    for (const item of items) {
      const before = new Set(rows());
      let added = [];
      try {
        jq(add).trigger('click', [item.payload]);
        added = rows().filter(row => !before.has(row));
        if (added.length !== 1) throw new Error('Es wurde nicht genau eine neue Produktposition angelegt.');
        const row = added[0];
        if (row.querySelector('input[name^="hdnProductId"]')?.value !== item.id) throw new Error('Produkt-ID wurde nicht korrekt übernommen.');
        const qty = row.querySelector('input[name^="qty"]');
        if (!qty) throw new Error('Mengenfeld fehlt.');
        qty.value = String(quantity(item.quantity));
        jq(qty).trigger('input').trigger('change').trigger('focusout');
        const price = row.querySelector('input[name^="listPrice"]');
        if (!price || !Number.isFinite(Number(price.value)) || Number(price.value) < 0) throw new Error('Positionspreis wurde nicht korrekt übernommen.');
        onInserted(item.id);
        completed++;
      } catch (error) {
        added = rows().filter(row => !before.has(row));
        // Auch nach einem Fehler im nativen Event kann bereits eine Zeile existieren.
        // Diese Auswahl entfernen, damit ein erneuter Klick keine Dublette erzeugt.
        if (added.length) onInserted(item.id);
        throw new Error(`${completed} Position(en) vollständig eingefügt. Fehler bei „${item.name}“: ${error.message}`
          + (added.length ? ` Die neu angelegte(n) Position(en) ${added.map(row => row.id).join(', ')} bitte im Formular prüfen; dieses Produkt wurde aus der Auswahl entfernt.` : ' Dieses Produkt bleibt in der Auswahl.')
          + ' Die übrige Auswahl bleibt erhalten.');
      }
    }
    return completed;
  }

  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = { readProduct, allView, readPage, quantity, inventoryPayload, insertItems };
    return;
  }
  const params = new URLSearchParams(location.search);
  const currentModule = params.get('module');
  if (window.top !== window.self || !['Quotes', 'SalesOrder', 'Invoice'].includes(currentModule) || params.get('view') !== 'Edit') return;
  if (window.__hw24ProductCart) return;
  window.__hw24ProductCart = true;

  const cart = new Map();
  let overlay, resultsBox, cartBox, status, applyButton, searchButton, moreButton, closeButton, stopButton;
  let query, searchField, vendor, sla, months, country;
  let busy = false, filterId = '', search = null, products = [];
  let stopSearch = false;

  function el(tag, text, parent) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    parent?.appendChild(node);
    return node;
  }
  function button(text, parent, handler) {
    const node = el('button', text, parent);
    node.type = 'button'; node.onclick = handler;
    return node;
  }
  function input(label, parent, type = 'text') {
    const wrap = el('label', label + ' ', parent);
    const node = el('input', undefined, wrap); node.type = type;
    return node;
  }
  function url(data) {
    const target = new URL('index.php', location.href);
    target.search = new URLSearchParams(data).toString();
    return target;
  }
  async function request(data, json = false) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(url(data), { credentials: 'same-origin', signal: controller.signal });
      if (!response.ok) throw new Error(`VTiger-Abruf fehlgeschlagen: HTTP ${response.status}`);
      return json ? await response.json() : new DOMParser().parseFromString(await response.text(), 'text/html');
    } finally { clearTimeout(timer); }
  }
  async function product(id) {
    return readProduct(await request({ module: 'Products', view: 'Detail', record: id }), id);
  }
  function message(text, error = false) {
    status.textContent = text; status.style.color = error ? '#b91c1c' : '#334155';
  }
  function lock(value) {
    busy = value;
    overlay.querySelectorAll('button, input, select').forEach(node => { node.disabled = value; });
    if (!value) {
      applyButton.disabled = !cart.size;
      moreButton.disabled = !search?.more;
      moreButton.hidden = !search?.more;
      stopButton.disabled = true;
      stopButton.hidden = true;
      renderResults();
    }
  }
  function metadata(p) {
    return [p.number, p.vendor, p.sla, p.months && `${p.months} Monate`, p.country].filter(Boolean).join(' · ');
  }
  function renderResults() {
    if (!resultsBox) return;
    resultsBox.replaceChildren();
    const visible = products.filter(p => norm(p.vendor).includes(norm(vendor.value)) && norm(p.sla).includes(norm(sla.value))
      && norm(p.country).includes(norm(country.value))
      && (!S(months.value) || Number(S(p.months).replace(',', '.')) === Number(months.value)));
    el('p', `${visible.length} passende Treffer aus ${products.length} geladenen Listenpreisprodukten.`
      + (search ? (search.more ? ' Suche noch unvollständig.' : ` Suche vollständig: ${search.page - 1} Ergebnisseite(n) geprüft.`) : ''), resultsBox);
    for (const p of visible) {
      const row = el('div', undefined, resultsBox); row.className = 'hw24-cart-item';
      el('strong', p.name, row);
      el('div', metadata(p), row);
      el('div', `Produkt-VK: ${p.price}`, row);
      const add = button(cart.has(p.id) ? 'In der Auswahl' : '+ Hinzufügen', row, () => {
        cart.set(p.id, { ...p, quantity: '1' }); renderCart(); renderResults();
      });
      add.disabled = busy || cart.has(p.id);
    }
  }
  function renderCart() {
    cartBox.replaceChildren();
    el('h3', `Auswahl (${cart.size})`, cartBox);
    if (!cart.size) el('p', 'Produkte links hinzufügen. Die Auswahl bleibt bei einer neuen Suche erhalten.', cartBox);
    for (const p of cart.values()) {
      const row = el('div', undefined, cartBox); row.className = 'hw24-cart-item';
      el('strong', p.name, row); el('div', metadata(p), row);
      const qty = input('Menge', row); qty.value = p.quantity; qty.inputMode = 'decimal';
      qty.oninput = () => { p.quantity = qty.value; };
      button('Entfernen', row, () => { cart.delete(p.id); renderCart(); renderResults(); });
    }
    applyButton.disabled = busy || !cart.size;
  }

  async function searchProducts(reset) {
    if (busy) return;
    if (reset && S(query.value).length < 2) { message('Bitte mindestens zwei Zeichen eingeben.', true); return; }
    if (!reset && !search?.more) return;
    if (reset) {
      search = { term: S(query.value), field: searchField.value, page: 1, more: true, seen: new Set() };
      products = []; renderResults();
    }
    lock(true);
    stopSearch = false;
    stopButton.hidden = false;
    stopButton.disabled = false;
    try {
      if (!filterId) filterId = allView(await request({ module: 'Products', view: 'List' }));
      while (search.more && !stopSearch) {
        message(`Suche „${search.term}“, Seite ${search.page} – bisher ${search.seen.size} Produkte geprüft …`);
        const result = readPage(await request({ module: 'Products', view: 'List', viewname: filterId, page: String(search.page),
          search_params: JSON.stringify([[[search.field, 'c', search.term], ['cf_2205', 'e', '1'], ['discontinued', 'e', '1']]]) }));
        if (result.ids.some(id => search.seen.has(id))) throw new Error('VTiger wiederholt eine Ergebnisseite. Bitte eine neue Suche starten.');
        const batch = [];
        for (const [index, id] of result.ids.entries()) {
          message(`${stopSearch ? 'Anhalten nach dieser Seite. ' : ''}Seite ${search.page}: Produktdaten ${index + 1}/${result.ids.length} – bisher ${search.seen.size} Produkte geprüft …`);
          const p = await product(id);
          if (p.listPrice && p.active) batch.push(p);
        }
        // Erst eine vollständig geladene Seite übernehmen, damit Wiederholen möglich bleibt.
        result.ids.forEach(id => search.seen.add(id));
        products.push(...batch); search.page++; search.more = result.more;
        renderResults();
      }
      message(search.more
        ? `Suche angehalten – noch unvollständig. ${search.page - 1} Seite(n), ${search.seen.size} Produkte geprüft. Mit „Suche fortsetzen“ geht es weiter.`
        : `Suche vollständig: Alle ${search.page - 1} Ergebnisseite(n) zum Suchbegriff „${search.term}“ durchsucht, ${search.seen.size} Produkte geprüft. Die Filter gelten jetzt für das vollständige Suchergebnis.`);
    } catch (error) { message(`Suche unvollständig: ${error.message} Bereits geladene Treffer und die Auswahl bleiben erhalten.`, true); }
    finally { lock(false); }
  }

  async function apply() {
    if (busy || !cart.size) return;
    lock(true);
    try {
      const currency = document.querySelector('#currency_id')?.value;
      if (!currency) throw new Error('Bitte zuerst die Währung im Formular auswählen.');
      const region = document.querySelector('#region_id')?.value;
      const items = [...cart.values()].map(p => ({ ...p, quantity: quantity(p.quantity) }));
      for (const [index, item] of items.entries()) {
        message(`Übernahme vorbereiten: ${index + 1}/${items.length} …`);
        const fresh = await product(item.id);
        if (!fresh.listPrice || !fresh.active) throw new Error(`„${item.name}“ ist kein aktives Listenpreisprodukt mehr.`);
        item.payload = inventoryPayload(await request({ module: 'Inventory', action: 'GetTaxes', record: item.id,
          currency_id: currency, sourceModule: currentModule }, true), item.id, currency);
      }
      if (document.querySelector('#currency_id')?.value !== currency || document.querySelector('#region_id')?.value !== region) {
        throw new Error('Währung oder Steuerregion wurde während des Ladens geändert. Bitte erneut übernehmen.');
      }
      const count = insertItems(document, window.jQuery, items, id => cart.delete(id));
      const emptyRows = [...document.querySelectorAll('#lineItemTab tr.lineItemRow, #lineItemTab tr.inventoryRow')]
        .filter(row => row.id !== 'row0' && !S(row.querySelector('input[name^="hdnProductId"]')?.value));
      message(`${count} Produktposition(en) eingefügt. Das Formular kannst du jetzt prüfen und mit dem normalen VTiger-Button speichern.`
        + (emptyRows.length ? ` Im Formular gibt es noch ${emptyRows.length} leere Produktposition(en); bitte vor dem Speichern ausfüllen oder entfernen.` : ''));
    } catch (error) { message(error.message, true); }
    finally { renderCart(); lock(false); }
  }

  function open() {
    if (overlay) { overlay.hidden = false; query.focus(); return; }
    const style = el('style', `
      #hw24-product-cart-dialog {position:fixed;inset:0;background:#0007;z-index:100000;display:flex;align-items:center;justify-content:center;padding:20px}
      #hw24-product-cart-dialog[hidden] {display:none}
      #hw24-product-cart-dialog .hw24-cart-panel {background:#fff;color:#1e293b;border-radius:10px;padding:20px;width:1100px;max-width:96vw;max-height:92vh;overflow:auto;box-shadow:0 12px 40px #0005}
      #hw24-product-cart-dialog .hw24-cart-columns {display:grid;grid-template-columns:1.2fr 1fr;gap:20px}
      #hw24-product-cart-dialog .hw24-cart-scroll {max-height:45vh;overflow:auto}
      #hw24-product-cart-dialog .hw24-cart-item {padding:10px;border-bottom:1px solid #cbd5e1;overflow-wrap:anywhere}
      #hw24-product-cart-dialog label {display:inline-block;margin:5px 10px 5px 0}
      #hw24-product-cart-dialog input {max-width:200px;margin-left:4px}
      #hw24-product-cart-dialog button {margin:5px;padding:6px 12px;border:1px solid #94a3b8;border-radius:4px;background:#f1f5f9;color:#1e293b}
      #hw24-product-cart-dialog button:disabled {opacity:.5}
      #hw24-product-cart-dialog .hw24-cart-primary {background:#166534;color:white}
      @media(max-width:750px) {#hw24-product-cart-dialog .hw24-cart-columns {grid-template-columns:1fr}}
    `, document.head);
    style.id = 'hw24-product-cart-style';
    overlay = el('div', undefined, document.body); overlay.id = 'hw24-product-cart-dialog';
    overlay.setAttribute('role', 'dialog'); overlay.setAttribute('aria-modal', 'true'); overlay.setAttribute('aria-labelledby', 'hw24-cart-title');
    const panel = el('div', undefined, overlay); panel.className = 'hw24-cart-panel';
    el('h2', 'Mehrere Listenpreisprodukte hinzufügen', panel).id = 'hw24-cart-title';
    el('p', 'Suchen → Produkte sammeln → Mengen setzen → gemeinsam einfügen. Produkt-VK zeigt den Stammdatenpreis; eingefügt wird der native VTiger-Preis in der Formularwährung.', panel);
    const controls = el('div', undefined, panel);
    const fieldLabel = el('label', 'Suche nach ', controls);
    searchField = el('select', undefined, fieldLabel);
    for (const [value, text] of [['productname', 'Produktname / Modell'], ['product_no', 'Produktnummer']]) {
      const option = el('option', text, searchField); option.value = value;
    }
    query = input('Suchbegriff', controls);
    searchButton = button('Suchen', controls, () => searchProducts(true));
    stopButton = button('Suche anhalten', controls, () => {
      stopSearch = true; stopButton.disabled = true;
      message('Die Suche wird nach der aktuellen Ergebnisseite angehalten.');
    });
    stopButton.hidden = true; stopButton.disabled = true;
    query.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); searchProducts(true); } };
    const filters = el('div', undefined, panel);
    el('span', 'Suchergebnis filtern: ', filters);
    vendor = input('Anbieter', filters); sla = input('SLA', filters); months = input('Monate', filters, 'number'); months.min = '1';
    country = input('Country', filters);
    [vendor, sla, months, country].forEach(node => { node.oninput = renderResults; });
    const columns = el('div', undefined, panel); columns.className = 'hw24-cart-columns';
    const left = el('div', undefined, columns); el('h3', 'Suchergebnisse', left);
    resultsBox = el('div', undefined, left); resultsBox.className = 'hw24-cart-scroll';
    moreButton = button('Suche fortsetzen', left, () => searchProducts(false)); moreButton.disabled = true; moreButton.hidden = true;
    cartBox = el('div', undefined, columns); cartBox.className = 'hw24-cart-scroll';
    status = el('p', '', panel); status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
    const footer = el('div', undefined, panel);
    applyButton = button('Auswahl einfügen', footer, apply); applyButton.className = 'hw24-cart-primary';
    closeButton = button('Schließen (Auswahl behalten)', footer, () => { if (!busy) { overlay.hidden = true; document.getElementById('hw24-product-cart')?.focus(); } });
    overlay.onkeydown = event => {
      if (event.key === 'Escape' && !busy) closeButton.click();
      if (event.key === 'Tab') {
        const nodes = [...overlay.querySelectorAll('button:not(:disabled), input:not(:disabled), select:not(:disabled)')];
        if (!nodes.length) { event.preventDefault(); return; }
        const first = nodes[0], last = nodes[nodes.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    };
    renderResults(); renderCart(); query.focus();
  }

  function install() {
    if (!document?.body) return;
    if (document.getElementById('hw24-product-cart')) return;
    const add = document.getElementById('addProduct');
    if (!add || !document.getElementById('lineItemTab')) return;
    const launch = button('Mehrere Listenpreisprodukte hinzufügen', null, open);
    launch.id = 'hw24-product-cart'; launch.className = 'btn btn-default'; launch.style.marginLeft = '8px';
    add.after(launch);
  }
  install();
  new MutationObserver(install).observe(document.body, { childList: true, subtree: true });
})();
