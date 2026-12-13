// System / Light / Dark switch in the header. public/theme-init.js applies the saved
// choice before first paint.

const KEY = 'scr-tags:theme';

export function mountTheme(group: HTMLElement): void {
  const root = document.documentElement;
  const buttons = [...group.querySelectorAll<HTMLButtonElement>('[data-theme-choice]')];
  const sync = () => {
    const current = root.dataset.theme ?? 'system';
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.themeChoice === current));
  };
  for (const b of buttons) {
    b.addEventListener('click', () => {
      const choice = b.dataset.themeChoice;
      if (choice === 'light' || choice === 'dark') root.dataset.theme = choice;
      else delete root.dataset.theme;
      try {
        if (root.dataset.theme) localStorage.setItem(KEY, root.dataset.theme);
        else localStorage.removeItem(KEY);
      } catch {
        // Storage disabled: the choice lasts for this page view.
      }
      sync();
    });
  }
  sync();
}
