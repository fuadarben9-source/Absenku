/* AbsenKu — pengelola tema terang/gelap.
   Dimuat di <head> sebelum stylesheet agar tidak ada kedipan warna. */
(function () {
  'use strict';

  var STORAGE_KEY = 'absenku-theme';
  var media = null;
  try {
    media = window.matchMedia('(prefers-color-scheme: dark)');
  } catch (error) {
    media = null;
  }

  function readSaved() {
    try {
      var value = localStorage.getItem(STORAGE_KEY);
      return value === 'dark' || value === 'light' ? value : null;
    } catch (error) {
      return null;
    }
  }

  function preferred() {
    var saved = readSaved();
    if (saved) return saved;
    return media && media.matches ? 'dark' : 'light';
  }

  function apply(theme) {
    var next = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.dataset.theme = next;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', next === 'dark' ? '#0b1220' : '#4338ca');
    document.querySelectorAll('[data-theme-toggle]').forEach(function (button) {
      var label = next === 'dark' ? 'Aktifkan tema terang' : 'Aktifkan tema gelap';
      button.setAttribute('aria-label', label);
      button.setAttribute('title', label);
      button.setAttribute('aria-pressed', String(next === 'dark'));
    });
  }

  function set(theme) {
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch (error) {
      /* mode privat: abaikan */
    }
    apply(theme);
    window.dispatchEvent(new CustomEvent('absenku:themechange', { detail: { theme: theme } }));
  }

  // Tetapkan sedini mungkin untuk mencegah kilatan tema yang salah.
  apply(preferred());

  document.addEventListener('DOMContentLoaded', function () {
    apply(document.documentElement.dataset.theme || preferred());
    document.querySelectorAll('[data-theme-toggle]').forEach(function (button) {
      button.addEventListener('click', function () {
        var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        set(next);
      });
    });
  });

  // Ikuti perubahan tema sistem selama pengguna belum memilih sendiri.
  if (media) {
    var onChange = function (event) {
      if (!readSaved()) apply(event.matches ? 'dark' : 'light');
    };
    if (typeof media.addEventListener === 'function') media.addEventListener('change', onChange);
    else if (typeof media.addListener === 'function') media.addListener(onChange);
  }

  window.AbsenKuTheme = { get: function () { return document.documentElement.dataset.theme || 'light'; }, set: set };
})();
