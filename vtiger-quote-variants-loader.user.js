// ==UserScript==
// @name         VTiger Quote Laufzeitvarianten (Loader)
// @namespace    hw24.vtiger.quote.variants.loader
// @version      1.0.0
// @description  Lädt das Script für Angebots-Laufzeitvarianten von GitHub
// @match        https://vtiger.hardwarewartung.com/index.php*
// @grant        none
// @noframes
// @run-at       document-end
// ==/UserScript==

(async function () {
  'use strict';
  const params = new URLSearchParams(location.search);
  if (window.top !== window.self || params.get('module') !== 'Quotes') return;
  const url = 'https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/vtiger-quote-variants.user.js';
  try {
    const response = await fetch(url + '?t=' + Date.now());
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blobUrl = URL.createObjectURL(new Blob([await response.text()], { type: 'application/javascript' }));
    const script = document.createElement('script');
    script.src = blobUrl;
    script.onload = () => URL.revokeObjectURL(blobUrl);
    script.onerror = () => { URL.revokeObjectURL(blobUrl); console.error('[HW24 Varianten] Script konnte nicht ausgeführt werden.'); };
    document.head.appendChild(script);
  } catch (error) {
    console.error('[HW24 Varianten] Laden fehlgeschlagen:', error.message);
  }
})();
