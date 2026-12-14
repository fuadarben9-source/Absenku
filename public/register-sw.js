/* AbsenKu — mendaftarkan service worker.
   Berkas terpisah agar mematuhi CSP script-src 'self' (tanpa skrip inline). */
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('/sw.js').catch(function () {
      /* offline bersifat opsional; abaikan bila browser menolak */
    });
  });
})();
