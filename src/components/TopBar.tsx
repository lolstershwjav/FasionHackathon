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
      <nav className="tabs" aria-label="Main navigation">
        {TABS.slice(0, 5).map((t) => (
          <button
            key={t.id}
            aria-current={tab === t.id || (t.id === 'profile' && ['pack', 'stats'].includes(tab)) ? 'page' : undefined}
            className={`tab ${tab === t.id || (t.id === 'profile' && ['pack', 'stats'].includes(tab)) ? 'active' : ''}`}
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
