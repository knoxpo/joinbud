// Light, dark, or as the system says. The styles follow `data-theme` of the document.
import { MonitorIcon, MoonIcon, SunIcon } from 'lucide-react';
import { useId, useSyncExternalStore } from 'react';

const themes = [
  ['system', 'System', MonitorIcon],
  ['light', 'Light', SunIcon],
  ['dark', 'Dark', MoonIcon],
] as const;
type Theme = (typeof themes)[number][0];

const key = 'joinbud-theme';
const listeners = new Set<() => void>();
const current = () => (document.documentElement.dataset.theme ?? 'system') as Theme;

function show(theme: string | null) {
  if (theme === 'light' || theme === 'dark') document.documentElement.dataset.theme = theme;
  else delete document.documentElement.dataset.theme;
  // The colour of the window around an installed application.
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[data-theme]')) {
    const own = meta.dataset.theme;
    const chosen = document.documentElement.dataset.theme;
    meta.media = chosen ? (chosen === own ? 'all' : 'not all') : `(prefers-color-scheme: ${own})`;
  }
  for (const listener of listeners) listener();
}

/** Show the theme that was chosen in this browser. Call it before the first render. */
export function restoreTheme() {
  try {
    show(localStorage.getItem(key));
  } catch {
    // Without storage, the system decides.
  }
}

function choose(theme: Theme) {
  show(theme);
  try {
    localStorage.setItem(key, theme);
  } catch {
    // It lasts until the page is loaded again.
  }
}

export function ThemeSwitch() {
  const name = useId();
  const theme = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    current,
    () => 'system',
  );
  return (
    <fieldset className="flex w-fit rounded-full border p-0.5">
      <legend className="sr-only">Theme</legend>
      {themes.map(([value, label, Icon]) => (
        <label
          key={value}
          title={label}
          className="relative flex size-7 items-center justify-center rounded-full text-muted-foreground hover:text-foreground has-checked:bg-foreground/10 has-checked:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring"
        >
          <input
            type="radio"
            className="absolute inset-0 cursor-pointer opacity-0"
            name={name}
            checked={theme === value}
            onChange={() => choose(value)}
          />
          <Icon className="size-4" />
          <span className="sr-only">{label}</span>
        </label>
      ))}
    </fieldset>
  );
}
