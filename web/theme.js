// Light or dark mode. Loaded before the page is drawn, so that a saved choice
// does not flash in the wrong colours first.
(() => {
  const root = document.documentElement;
  const system = matchMedia('(prefers-color-scheme: dark)');
  const isDark = () => (root.dataset.theme ? root.dataset.theme === 'dark' : system.matches);

  function read() {
    let saved = null;
    try { saved = localStorage.getItem('theme'); } catch { /* storage is blocked */ }
    if (saved === 'light' || saved === 'dark') root.dataset.theme = saved;
    else delete root.dataset.theme;
  }

  function toggle() {
    const next = isDark() ? 'light' : 'dark';
    // Choosing what the system uses anyway means following the system again.
    const follow = (next === 'dark') === system.matches;
    if (follow) delete root.dataset.theme;
    else root.dataset.theme = next;
    try {
      if (follow) localStorage.removeItem('theme');
      else localStorage.setItem('theme', next);
    } catch { /* it then lasts until the page is left */ }
  }

  read();
  document.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('theme');
    const show = () => {
      const label = `Switch to ${isDark() ? 'light' : 'dark'} mode`;
      button.classList.toggle('is-dark', isDark());
      button.title = label;
      button.setAttribute('aria-label', label);
    };
    const changed = () => document.dispatchEvent(new Event('themechange')); // for home.js
    button.addEventListener('click', () => { toggle(); show(); changed(); });
    system.addEventListener('change', show);
    window.addEventListener('storage', () => { read(); show(); changed(); }); // changed in another tab
    show();
    button.hidden = false;
  });
})();
