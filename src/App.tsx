import { lazy, Suspense, useEffect, useState } from 'react';
import type { Tab } from './types';
import { TABS } from './data';
import { TopBar } from './components/TopBar';
import { PhotoColumn } from './components/PhotoColumn';
import { LockerTab } from './tabs/LockerTab';
import { ShopTab } from './tabs/ShopTab';
import { ScanTab } from './tabs/ScanTab';
import { PackTab } from './tabs/PackTab';
import { StatsTab } from './tabs/StatsTab';
import { StylistTab } from './tabs/StylistTab';
import { useStore } from './store';
import { ConsentModal } from './components/ConsentModal';
import { Welcome } from './components/Welcome';
import { Toast } from './components/Toast';

const ProfileTab = lazy(() => import("./tabs/ProfileTab").then(({ ProfileTab }) => ({ default: ProfileTab })));

type Theme = 'light' | 'dark';

const tabFromHash = (): Tab => {
  const h = window.location.hash.slice(1);
  return TABS.some((t) => t.id === h) ? (h as Tab) : 'locker';
};

export default function App() {
  // Hash-based tab state gives deep links (#shop, #pack...) without a router.
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [welcome, setWelcome] = useState(() => {
    try { return !localStorage.getItem('fitlocker-guide-seen') && (!location.hash || location.hash === '#locker'); }
    catch { return false; }
  });
  const closeWelcome = () => {
    try { localStorage.setItem('fitlocker-guide-seen', '1'); } catch { /* Guide continues to work without storage. */ }
    setWelcome(false);
  };
  const [theme, setTheme] = useState<Theme>(() =>
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  );

  useEffect(() => {
    void useStore.getState().init();
  }, []);

  useEffect(() => {
    if (window.location.hash !== `#${tab}`) window.history.pushState(null, '', `#${tab}`);
  }, [tab]);

  useEffect(() => {
    const onHash = () => setTab(tabFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  return (
    <div className="app">
      <TopBar
        tab={tab}
        onTab={setTab}
        theme={theme}
        onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
      />
      <main className={`body ${['profile', 'stats', 'pack'].includes(tab) ? 'body-wide' : ''}`}>
        {!['profile', 'stats', 'pack'].includes(tab) && <PhotoColumn />}

        <section className="panel" aria-label={TABS.find((t) => t.id === tab)?.label}>
          {tab === 'locker' && <LockerTab />}
          {tab === 'stylist' && <StylistTab onGoShop={() => setTab('shop')} />}
          {tab === 'shop' && <ShopTab onGoScan={() => setTab('scan')} />}
          {tab === 'scan' && <ScanTab onGoStylist={() => setTab('stylist')} />}
          {['pack', 'stats'].includes(tab) && <a className="profile-back" href="#profile">← Profile</a>}
          {tab === 'profile' && <Suspense fallback={<p role="status">Loading profile…</p>}><ProfileTab onWelcome={() => setWelcome(true)} /></Suspense>}
          {tab === 'pack' && <PackTab />}
          {tab === 'stats' && <StatsTab />}
        </section>
      </main>
      {welcome && <Welcome onClose={closeWelcome} onStart={(next) => { closeWelcome(); setTab(next); }} />}
      <ConsentModal />
      <Toast />
    </div>
  );
}
