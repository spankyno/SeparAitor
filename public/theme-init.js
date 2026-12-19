// Aplica el tema guardado o el del sistema antes de pintar, sin destello.
(function () {
  try {
    var saved = localStorage.getItem('separaitor-tema');
    var theme =
      saved === 'light' || saved === 'dark'
        ? saved
        : window.matchMedia('(prefers-color-scheme: light)').matches
          ? 'light'
          : 'dark';
    document.documentElement.dataset.theme = theme;
  } catch (e) {
    document.documentElement.dataset.theme = 'dark';
  }
})();
