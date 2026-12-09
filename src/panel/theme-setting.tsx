import { Monitor, Moon, Sun } from 'lucide-react';
import { useId, useSyncExternalStore } from 'react';
import { getThemePreference, setThemePreference, subscribeTheme } from './theme';

const choices = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
] as const;

export function ThemeSetting() {
  const labelId = useId();
  const preference = useSyncExternalStore(subscribeTheme, getThemePreference);
  return <div className="theme-setting">
    <span id={labelId}>Theme</span>
    <div className="theme-choices" role="group" aria-labelledby={labelId}>
      {choices.map(({ value, label, Icon }) =>
        <button key={value} type="button" aria-label={label} title={label} aria-pressed={preference === value}
          onClick={() => setThemePreference(value)}><Icon size={16} aria-hidden="true" /></button>)}
    </div>
  </div>;
}
