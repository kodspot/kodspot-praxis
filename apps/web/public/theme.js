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
    // This device's own look, else the college's default as last seen (Phase 15h).
    var direction = localStorage.getItem('praxis.direction');
    // "mise" kept by a light or dark choice alone is not a look of one's own (themes.ts).
    if (direction === 'mise' && localStorage.getItem('praxis.ownLook') !== '1') direction = null;
    if (THEMES.indexOf(direction) < 0) direction = localStorage.getItem('praxis.collegeDirection');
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
