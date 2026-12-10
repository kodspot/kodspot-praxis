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
    else if (!mode && root.dataset.direction === 'pass') root.dataset.mode = 'dark';
    else {
      // Follow the device's light or dark setting, now and when it changes.
      var dark = window.matchMedia('(prefers-color-scheme: dark)');
      root.dataset.mode = dark.matches ? 'dark' : 'light';
      dark.addEventListener('change', function (e) {
        // Light or dark chosen since (Appearance) wins over the device.
        var now = localStorage.getItem('praxis.mode');
        if (now === 'light' || now === 'dark') return;
        root.dataset.mode = e.matches ? 'dark' : 'light';
      });
    }
  } catch {
    // Storage blocked: keep the defaults in the HTML.
  }
})();
