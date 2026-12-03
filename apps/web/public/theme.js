// Applies the saved visual direction and light or dark mode before the first paint.
(function () {
  var root = document.documentElement;
  try {
    var direction = localStorage.getItem('praxis.direction');
    if (direction === 'mise' || direction === 'pass' || direction === 'glass')
      root.dataset.direction = direction;
    var mode = localStorage.getItem('praxis.mode');
    if (mode === 'light' || mode === 'dark') root.dataset.mode = mode;
    else if (root.dataset.direction === 'pass') root.dataset.mode = 'dark';
    else if (window.matchMedia('(prefers-color-scheme: dark)').matches) root.dataset.mode = 'dark';
  } catch {
    // Storage blocked: keep the defaults in the HTML.
  }
})();
