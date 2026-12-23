// ==UserScript==
// @name         VTiger SalesOrder Helper Button
// @namespace    hw24.salesorder.helper
// @version      1.5.3
// @updateURL    https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/salesorder-autofill.user.js
// @downloadURL  https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/salesorder-autofill.user.js
// @description  Autofill für POP, Status, Reverse Charge & Produktdaten
// @match        https://vtiger.hardwarewartung.com/index.php*
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  if (!location.href.includes('module=SalesOrder') || !location.href.includes('view=Edit')) return;

  function T(s){ return (s||"").toString().trim(); }
  function fire(e){ e && ["input","change","blur"].forEach(t=>e.dispatchEvent(new Event(t,{bubbles:true}))); }
  function fmt(d){ return `${String(d.getDate()).padStart(2,"0")}.${String(d.getMonth()+1).padStart(2,"0")}.${d.getFullYear()}`; }

  function addBusinessDays(start, days){
    const d = new Date(start);
    while(days > 0){
      d.setDate(d.getDate() + 1);
      if(d.getDay() !== 0 && d.getDay() !== 6) days--;
    }
    return d;
  }

  function addMonthsMinusOneDay(start, months){
    const d = new Date(start);
    d.setMonth(d.getMonth() + months);
    d.setDate(d.getDate() - 1);
    return d;
  }

  function parseDateOrNull(s){
    s=T(s).toLowerCase();
    if(!s) return null;
    if(s==="tba") return null;
    if(s==="dd.mm.yyyy") return null;
    if(s.includes("nicht angegeben")) return null;
    const m=s.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
    if(!m) return null;
    const d=new Date(m[3],m[2]-1,m[1]);
    return d.getFullYear() === Number(m[3]) && d.getMonth() === Number(m[2])-1
      && d.getDate() === Number(m[1]) ? d : null;
  }

  function parseProductDurationMonths(value){
    const m = T(value).match(/^(\d{1,3})(?:[.,]0+)?(?:\s*(?:months?|monate?))?$/i);
    return m && Number(m[1]) > 0 ? Number(m[1]) : null;
  }

  function replaceLine(desc, label, value){
    const labelPattern = label.split(" ").join("[ \\t]*");
    const rx = new RegExp(`(^[ \\t]*${labelPattern}[ \\t]*:[ \\t]*)[^\\r\\n]*`, "gim");
    return rx.test(desc)
      ? desc.replace(rx, (_, prefix) => prefix + value)
      : desc + `\n${label}: ${value}`;
  }

  /* ── Vendor → Provider Servicebook Mapping ──────────────────────────── */

  const VENDOR_SERVICEBOOK_MAP = [
    { vendor: 'Axians',      servicebook: 'AX' },
    { vendor: 'Technogroup',  servicebook: 'EV' },
    { vendor: 'DIS',          servicebook: 'DIS' },
    { vendor: 'Inter Data',   servicebook: 'IDS' },
    { vendor: 'Park Place', country: 'usa',   servicebook: 'PP USA' },
    { vendor: 'Park Place', country: 'uk',    servicebook: 'PP UK' },
    { vendor: 'Park Place', country: 'eu',    servicebook: 'PP EU' },
    { vendor: 'Park Place', country: 'other', servicebook: 'PP-Mex-CentralAm-CarribbeanIslands' },
    { vendor: 'ITRIS',      country: 'de',    servicebook: 'ITRIS DE' },
    { vendor: 'ITRIS',      country: 'at',    servicebook: 'ITRIS AT' },
  ];

  const EU_COUNTRIES = [
    'france','italy','spain','netherlands','belgium','luxembourg','switzerland',
    'poland','czech republic','czechia','sweden','denmark','norway','finland',
    'portugal','greece','ireland','hungary','romania','bulgaria','croatia',
    'slovakia','slovenia','lithuania','latvia','estonia','malta','cyprus',
    'germany','deutschland','austria','österreich','de','at',
  ];

  function classifyCountry(countryStr) {
    const c = (countryStr || '').toString().trim().toLowerCase();
    if (!c) return 'other';
    if (['usa','united states','us','u.s.','u.s.a.'].some(k => c === k || c.includes(k))) return 'usa';
    if (['uk','united kingdom','gb','great britain','england'].some(k => c === k || c.includes(k))) return 'uk';
    if (['at','austria','österreich'].some(k => c === k || c.includes(k))) return 'at';
    if (['de','germany','deutschland'].some(k => c === k || c.includes(k))) return 'de';
    if (EU_COUNTRIES.some(k => c === k || c.includes(k))) return 'eu';
    return 'other';
  }

  function resolveServicebook(vendorName, countryStr) {
    const v = (vendorName || '').toLowerCase();
    const matches = VENDOR_SERVICEBOOK_MAP.filter(m => v.includes(m.vendor.toLowerCase()));
    if (!matches.length) return null;
    const simple = matches.find(m => !m.country);
    if (simple) return simple.servicebook;
    const cc = classifyCountry(countryStr);
    // For country-dependent vendors: try exact match, then 'eu' for AT/DE, then 'other'
    let entry = matches.find(m => m.country === cc);
    if (!entry && (cc === 'at' || cc === 'de')) entry = matches.find(m => m.country === 'eu');
    if (!entry) entry = matches.find(m => m.country === 'other');
    return entry ? entry.servicebook : null;
  }

  const productMetaCache = new Map();

  async function fetchProductMeta(productId, refresh = false) {
    if (!productId) return {};
    if (!refresh && productMetaCache.has(productId)) return productMetaCache.get(productId);
    try {
      const r = await fetch(`index.php?module=Products&view=Detail&record=${encodeURIComponent(productId)}`, { credentials: 'same-origin' });
      if (!r.ok) return {};
      const h = await r.text();
      const dp = new DOMParser().parseFromString(h, 'text/html');
      const getVal = label => {
        const lab = [...dp.querySelectorAll('[id^="Products_detailView_fieldLabel_"]')]
          .find(l => (l.textContent||'').trim().toLowerCase().includes(label));
        if (!lab) return '';
        const val = dp.getElementById(lab.id.replace('fieldLabel', 'fieldValue'));
        return val ? (val.textContent||'').trim() : '';
      };
      const meta = {
        vendor: getVal('vendor'), country: getVal('country'),
        duration: getVal('duration in months') || getVal('duration') || getVal('laufzeit')
      };
      productMetaCache.set(productId, meta);
      return meta;
    } catch { return {}; }
  }

  async function findServicebookRecord(name) {
    try {
      const url = `index.php?module=Vtiger&action=ReferenceAjax&mode=GetSearchResults`
        + `&search_module=ProviderServicebook&search_value=${encodeURIComponent(name)}`;
      const r = await fetch(url, { credentials: 'same-origin' });
      const html = await r.text();
      // Try JSON first
      try {
        const json = JSON.parse(html);
        if (json.result) {
          const dp = new DOMParser().parseFromString(json.result, 'text/html');
          const li = dp.querySelector('li[data-key]');
          if (li) return { id: li.dataset.key, label: (li.textContent||'').trim() };
        }
      } catch {
        // HTML response – parse directly
        const dp = new DOMParser().parseFromString(html, 'text/html');
        const li = dp.querySelector('li[data-key]');
        if (li) return { id: li.dataset.key, label: (li.textContent||'').trim() };
      }
    } catch { /* ignore */ }

    // Fallback: ListView search
    try {
      const url = `index.php?module=ProviderServicebook&view=List&search_value=${encodeURIComponent(name)}`;
      const r = await fetch(url, { credentials: 'same-origin' });
      const html = await r.text();
      const dp = new DOMParser().parseFromString(html, 'text/html');
      const row = [...dp.querySelectorAll('tr.listViewEntries')].find(tr =>
        (tr.textContent||'').toLowerCase().includes(name.toLowerCase())
      );
      if (row) {
        const id = row.dataset.id || row.getAttribute('data-id') || row.id?.replace(/\D/g,'');
        if (id) return { id, label: name };
      }
    } catch { /* ignore */ }

    return null;
  }

  function setReferenceField(record) {
    const display = document.querySelector('#cf_nrl_providerservicebook788_id_display')
      || document.querySelector('input[id*="providerservicebook"][id$="_display"]');
    if (!display) return false;
    const hidden = document.querySelector('input[name*="providerservicebook"][type="hidden"]')
      || document.getElementById(display.id.replace('_display',''));
    display.value = record.label;
    fire(display);
    if (hidden) { hidden.value = record.id; fire(hidden); }
    return true;
  }

  async function assignServicebook(rows) {
    const subject = T(document.querySelector('input[name="subject"]')?.value);
    if (!/^(W|WV)\b/i.test(subject)) return null; // nur W/WV

    const sbCounts = new Map();
    for (const r of rows) {
      const rn = r.id?.replace(/\D/g, '') || '1';
      const hid = r.querySelector(`input[name="hdnProductId${rn}"]`)
        || r.querySelector('input[name^="hdnProductId"]');
      if (!hid?.value) continue;
      const meta = await fetchProductMeta(hid.value);
      const sb = resolveServicebook(meta.vendor, meta.country);
      if (sb) sbCounts.set(sb, (sbCounts.get(sb) || 0) + 1);
    }

    if (!sbCounts.size) return { warning: 'Kein Vendor-Match für Provider Servicebook gefunden.' };

    const sorted = [...sbCounts.entries()].sort((a,b) => b[1] - a[1]);
    const topSb = sorted[0][0];
    let warning = '';
    if (sorted.length > 1) {
      warning = `Mehrere verschiedene Servicebooks erkannt: ${sorted.map(([n,c])=>`${n} (${c}x)`).join(', ')}. Häufigster wird gesetzt.`;
    }

    const record = await findServicebookRecord(topSb);
    if (!record) return { warning: `Provider Servicebook "${topSb}" konnte nicht im System gefunden werden.` };

    const ok = setReferenceField(record);
    if (!ok) return { warning: `Provider Servicebook Feld nicht im DOM gefunden.` };

    return { name: topSb, warning };
  }

  async function runAutofill(){
    const rows=[...document.querySelectorAll("tr.lineItemRow[id^='row'],tr.inventoryRow")];
    if(!rows.length){ alert("Keine Positionen gefunden"); return; }

    // Produktlaufzeiten zuerst laden und prüfen, bevor Felder geändert werden.
    const productIdForRow = r => T(r.querySelector('input[name^="hdnProductId"]')?.value);
    const positions = rows.map((r, index) => {
      const ta = r.querySelector('textarea');
      return { r, ta, index, productId: productIdForRow(r), description: ta?.value };
    }).filter(p => p.ta);
    if(!positions.length){ alert("Keine Produktbeschreibungen gefunden"); return; }
    const durations = new Map();
    for(const position of positions){
      if(!durations.has(position.productId)){
        const meta = await fetchProductMeta(position.productId, true);
        durations.set(position.productId, parseProductDurationMonths(meta.duration));
      }
      position.duration = durations.get(position.productId);
    }
    if(positions.some(p => productIdForRow(p.r) !== p.productId || p.ta.value !== p.description || !p.r.isConnected)){
      alert('Positionen wurden während des Produktabrufs geändert. Bitte Auto-Fill erneut starten. Es wurden keine Felder geändert.');
      return;
    }
    const missing = positions.filter(p => p.duration === null);
    if(missing.length){
      alert('Auto-Fill abgebrochen. Die Produktlaufzeit konnte nicht geladen werden oder ist ungültig:\n\n'
        + missing.map(p => `Position ${p.index+1}: Produkt ${p.productId || '(nicht ausgewählt)'}`).join('\n')
        + '\n\nBitte Duration in months im jeweiligen Produkt prüfen. Es wurden keine Felder geändert.');
      return;
    }

    let starts=[], ends=[], cnt=0;
    const durationNotes = [];
    const fallbackStart = addBusinessDays(new Date(), 3);

    for(const { index, ta, duration } of positions){
      let desc=T(ta.value);

      const ms=desc.match(/^[ \t]*Service[ \t]*Start[ \t]*:[ \t]*([^\r\n]*)/im);
      const endLines=[...desc.matchAll(/^[ \t]*Service[ \t]*(?:Ende|End)[ \t]*:[ \t]*([^\r\n]*)/gim)];
      const me=endLines[0];

      let start = ms ? parseDateOrNull(ms[1]) : null;

      if(!start){
        start = fallbackStart;
        desc = replaceLine(desc, "Service Start", fmt(start));
      }

      let end = me ? parseDateOrNull(me[1]) : null;
      const expectedEnd = addMonthsMinusOneDay(start, duration);
      const mismatch = endLines.some(line => {
        const date = parseDateOrNull(line[1]);
        return !date || fmt(date) !== fmt(expectedEnd);
      });
      // Bewusst abweichende, gültige Enddaten können pro Position beibehalten werden.
      const canKeepEnd = end && end >= start && endLines.every(line => {
        const date = parseDateOrNull(line[1]);
        return date && fmt(date) === fmt(end);
      });
      const keepEnd = mismatch && canKeepEnd && confirm(
        `SO Auto-Fill – Position ${index+1}:\n${duration} Monate ab ${fmt(start)} ergeben das Enddatum ${fmt(expectedEnd)}.\nVorhandenes Enddatum: ${fmt(end)}.\n\nDas vorhandene Enddatum bewusst beibehalten?\nOK = ${fmt(end)} beibehalten\nAbbrechen = auf ${fmt(expectedEnd)} korrigieren`
      );
      if(keepEnd){
        durationNotes.push(`Position ${index+1}: Abweichendes Enddatum ${fmt(end)} ausdrücklich beibehalten (laut Produktlaufzeit: ${fmt(expectedEnd)}).`);
      }
      if(!end || (mismatch && !keepEnd)){
        if(mismatch){
          durationNotes.push(`Position ${index+1} (${duration} Monate ab ${fmt(start)}): Service-Enddatum ${endLines.map(line => T(line[1]) || '(leer)').join(' / ')} → ${fmt(expectedEnd)} korrigiert.`);
        }
        end = expectedEnd;
        // Prüfen welche Variante bereits existiert (Fix: doppeltes Service End vermeiden)
        const hasEnglish = /Service\s*End\s*:/i.test(desc);
        const hasGerman = /Service\s*Ende\s*:/i.test(desc);

        if (hasEnglish) {
          desc = replaceLine(desc, "Service End", fmt(end));
        }
        if (hasGerman || !hasEnglish) {
          // Standard: Deutsche Version (auch wenn keine existiert)
          desc = replaceLine(desc, "Service Ende", fmt(end));
        }
      }

      ta.value = desc;
      fire(ta);

      starts.push(start);
      ends.push(end);
      cnt++;
    }

    if(!cnt){ alert("Keine Produktbeschreibungen gefunden"); return; }

    const popStart = new Date(Math.min(...starts));
    const popEnd   = new Date(Math.max(...ends));
    const firstEnd = new Date(Math.min(...ends));

    const fStart=document.getElementById("SalesOrder_editView_fieldName_cf_2246");
    const fEnd=document.getElementById("SalesOrder_editView_fieldName_cf_2248");
    const fFirst=document.getElementById("SalesOrder_editView_fieldName_cf_2250");

    fStart && (fStart.value=fmt(popStart), fire(fStart));
    fEnd   && (fEnd.value=fmt(popEnd),   fire(fEnd));
    fFirst && (fFirst.value=fmt(firstEnd),fire(fFirst));

    const status=document.querySelector("select[name='sostatus']");
    status && (status.value="Delivered", fire(status));

    const taxText=document.querySelector("#s2id_region_id .select2-chosen")?.textContent||"";
    if(/austria/i.test(taxText)){
      const rc=document.getElementById("SalesOrder_editView_fieldName_cf_928");
      rc && (rc.checked=false, rc.value="0", fire(rc));
    }

    // Provider Servicebook Zuordnung (nur W/WV)
    let sbInfo = '';
    const sbResult = await assignServicebook(rows);
    if (sbResult) {
      if (sbResult.warning) {
        alert(`Provider Servicebook Hinweis:\n${sbResult.warning}`);
      }
      if (sbResult.name) {
        sbInfo = `\nProvider Servicebook: ${sbResult.name}`;
      }
    }

    alert(
      "Auto-Fill abgeschlossen:\n" +
      `Positionen: ${cnt}\n` +
      `POP Start: ${fmt(popStart)}\n` +
      `POP End: ${fmt(popEnd)}\n` +
      `First Service End: ${fmt(firstEnd)}` +
      sbInfo + "\n\n" +
      (durationNotes.length ? "Laufzeitprüfung:\n" + durationNotes.join("\n") + "\n\n" : "") +
      "Produktbeschreibungen wurden aktualisiert.\n" +
      "Jetzt bitte manuell speichern."
    );
  }

  function addButton(){
    if(document.getElementById("hw24-helper-btn")) return;

    const btn=document.createElement("button");
    btn.id="hw24-helper-btn";
    btn.type="button";
    btn.textContent="SO Auto-Fill";
    btn.style.cssText="margin-left:8px;background:#1f6feb;color:#fff;border:0;padding:6px 12px;border-radius:4px;cursor:pointer;";
    btn.onclick=async()=>{
      btn.disabled=true;
      try { await runAutofill(); }
      catch(e) { alert("Auto-Fill Fehler: "+e.message); }
      finally { btn.disabled=false; }
    };

    const target=document.querySelector(".btn-toolbar,.editViewHeader");
    target && target.appendChild(btn);
  }

  new MutationObserver(addButton).observe(document.body,{childList:true,subtree:true});  
})();
