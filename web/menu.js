// The "All tools" list opens and closes without this file. This only closes it
// on Escape or when something else is clicked, as people expect of a menu.
const menu = document.getElementById('menu');

// "pointerdown", because a page that redraws itself can swallow the "click".
document.addEventListener('pointerdown', (e) => { if (!menu.contains(e.target)) menu.open = false; }, true);
menu.addEventListener('focusout', (e) => { if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false; });
menu.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !menu.open) return;
  menu.open = false;
  menu.querySelector('summary').focus();
});
// The Back button can bring a page back as it was left, with an open list.
window.addEventListener('pagehide', () => { menu.open = false; });
