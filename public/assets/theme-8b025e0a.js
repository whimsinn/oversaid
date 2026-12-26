// Sets the stored theme before the first paint. It is a separate file because the page allows no inline scripts.
// The colours are each theme's --surface in alias.css; theme.tsx keeps the same list.
(function () {
  var surfaces = { void: '#070708', paper: '#f5f3ee', chrome: '#cfd3d8', dusk: '#100d1f' };
  var theme = null;
  try {
    theme = window.localStorage.getItem('alias.theme');
  } catch (e) {
    /* storage unavailable: keep the default */
  }
  if (!Object.prototype.hasOwnProperty.call(surfaces, theme)) theme = 'void';
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', surfaces[theme]);
})();
