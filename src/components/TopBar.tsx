import type { Tab } from '../types';
import { TABS } from '../data';
import { MoonIcon, SunIcon } from './icons';

interface Props {
  tab: Tab;
  onTab: (t: Tab) => void;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function TopBar({ tab, onTab, theme, onToggleTheme }: Props) {
  return (
    <header className="topbar">
      <div className="logo">
        <span className="logo-mark">F</span>
        <span className="logo-text">FitLocker</span>
      </div>
      <nav className="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            className={`tab ${tab === t.id ? 'active' : ''}`}
            onClick={() => onTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>
      <button
        className="icon-btn"
        onClick={onToggleTheme}
        aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {theme === 'dark' ? <SunIcon size={20} /> : <MoonIcon size={20} />}
      </button>
    </header>
  );
}
