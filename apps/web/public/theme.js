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
    else {
      // No look chosen on this device: follow its light or dark setting, now and when it changes.
      var dark = window.matchMedia('(prefers-color-scheme: dark)');
      root.dataset.mode = dark.matches ? 'dark' : 'light';
      dark.addEventListener('change', function (e) {
        // A look saved since (at /dev/ui) wins over the device.
        if (localStorage.getItem('praxis.mode')) return;
        root.dataset.mode = e.matches ? 'dark' : 'light';
      });
    }
  } catch {
    // Storage blocked: keep the defaults in the HTML.
  }
})();
