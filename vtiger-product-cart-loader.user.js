// ==UserScript==
// @name         VTiger Listenpreis-Produktauswahl (Loader)
// @namespace    hw24.vtiger.product.cart.loader
// @version      1.0.0
// @description  Lädt die Mehrfach-Produktauswahl von GitHub
// @match        https://vtiger.hardwarewartung.com/index.php*
// @grant        none
// @noframes
// @run-at       document-end
// ==/UserScript==

(async function () {
  'use strict';
  const params = new URLSearchParams(location.search);
  if (window.top !== window.self || !['Quotes', 'SalesOrder', 'Invoice'].includes(params.get('module')) || params.get('view') !== 'Edit') return;
  const url = 'https://raw.githubusercontent.com/HWW24-Office/vtiger-userscripts/main/vtiger-product-cart.user.js';
  try {
    const response = await fetch(url + '?t=' + Date.now());
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const blob = URL.createObjectURL(new Blob([await response.text()], { type: 'application/javascript' }));
    const script = document.createElement('script'); script.src = blob;
    script.onload = () => URL.revokeObjectURL(blob);
    script.onerror = () => { URL.revokeObjectURL(blob); console.error('[HW24 Produktauswahl] Script konnte nicht ausgeführt werden.'); };
    document.head.appendChild(script);
  } catch (error) { console.error('[HW24 Produktauswahl] Laden fehlgeschlagen:', error.message); }
})();
