// Re-checks the site's own data file on a timer (configurable, saved in localStorage)
// and on demand. Checks are HEAD requests, so an unchanged file costs almost nothing.

const KEY = 'scr-tags:refresh-minutes';
const CHOICES = [0, 1, 5, 15];
/** The data itself updates at most every 5 minutes, so checking more often rarely helps. */
const DEFAULT_MINUTES = 5;

interface Options {
  choices: HTMLElement; // buttons with data-minutes
  button: HTMLButtonElement;
  status: HTMLElement; // container, gets class "off" when not live
  label: HTMLElement; // short state: Live / Paused / Offline
  statusText: HTMLElement; // longer line: when it last checked
  /** Checks for new data and applies it. Throws when the server can't be reached. */
  check: () => Promise<void>;
}

function loadMinutes(): number {
  try {
    const n = Number(localStorage.getItem(KEY) ?? DEFAULT_MINUTES);
    return CHOICES.includes(n) ? n : DEFAULT_MINUTES;
  } catch {
    return DEFAULT_MINUTES;
  }
}

function since(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

export function startLive(opts: Options): void {
  let minutes = loadMinutes();
  let lastCheck = Date.now();
  let failed = false;
  let busy = false;

  const buttons = [...opts.choices.querySelectorAll<HTMLButtonElement>('[data-minutes]')];
  const paint = () => {
    opts.label.textContent = failed ? 'Offline' : minutes === 0 ? 'Paused' : 'Live';
    if (busy) opts.statusText.textContent = 'Checking for new data…';
    else if (failed) opts.statusText.textContent = `Can't reach the site. Last tried ${since(lastCheck)}.`;
    else opts.statusText.textContent = `Last checked ${since(lastCheck)}.`;
    opts.status.classList.toggle('off', failed || minutes === 0);
    for (const b of buttons) b.setAttribute('aria-pressed', String(Number(b.dataset.minutes) === minutes));
  };

  const run = async () => {
    if (busy) return;
    busy = true;
    paint();
    try {
      await opts.check();
      failed = false;
    } catch {
      failed = true;
    }
    lastCheck = Date.now();
    busy = false;
    paint();
  };

  const due = () => minutes > 0 && Date.now() - lastCheck >= minutes * 60_000;

  opts.choices.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-minutes]');
    if (!b) return;
    minutes = Number(b.dataset.minutes);
    try {
      localStorage.setItem(KEY, String(minutes));
    } catch {
      // Storage disabled: the setting lasts for this page view.
    }
    paint();
  });
  opts.button.addEventListener('click', () => void run());
  // Pause while the tab is hidden; catch up as soon as it's visible again.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && due()) void run();
  });
  window.setInterval(() => {
    if (!document.hidden && due()) void run();
    else paint();
  }, 5000);
  paint();
}
