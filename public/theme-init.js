// Applies a saved light/dark choice before first paint (an external file, so the CSP needs no inline script).
try {
  var theme = localStorage.getItem('scr-tags:theme');
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
} catch (e) {
  // localStorage unavailable: follow the system setting.
}
