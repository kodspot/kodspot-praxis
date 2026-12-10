// Applies the look chosen on this device (Appearance) before the first paint: a theme of
// apps/web/src/themes.ts (the same keys; scripts/themes.test.ts checks), and light, dark or the
// device's own setting ("auto", or nothing chosen).
(function () {
  var THEMES = [
    'mise',
    'liquid',
    'expressive',
    'midnight',
    'mono',
    'aurora',
    'saffron',
    'bento',
    'nordic',
    'pass',
    'glass',
  ];
  var root = document.documentElement;
  try {
    var direction = localStorage.getItem('praxis.direction');
    if (THEMES.indexOf(direction) >= 0) root.dataset.direction = direction;
    var mode = localStorage.getItem('praxis.mode');
    if (mode === 'light' || mode === 'dark') root.dataset.mode = mode;
    // The device's setting now; the app follows it as it changes (themes.ts, applyLook).
    else
      root.dataset.mode = window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light';
  } catch {
    // Storage blocked: keep the defaults in the HTML.
  }
})();
