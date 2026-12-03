import { useEffect, useState } from 'react';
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
import { Toast } from './components/Toast';

type Theme = 'light' | 'dark';

const tabFromHash = (): Tab => {
  const h = window.location.hash.slice(1);
  return TABS.some((t) => t.id === h) ? (h as Tab) : 'locker';
};

export default function App() {
  // Hash-based tab state gives deep links (#shop, #pack...) without a router.
  const [tab, setTab] = useState<Tab>(tabFromHash);
  const [theme, setTheme] = useState<Theme>(() =>
    window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  );

  useEffect(() => {
    void useStore.getState().init();
  }, []);

  useEffect(() => {
    window.history.replaceState(null, '', `#${tab}`);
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
      <main className="body">
        <PhotoColumn />
        <section className="panel" aria-label={TABS.find((t) => t.id === tab)?.label}>
          {tab === 'locker' && <LockerTab />}
          {tab === 'stylist' && <StylistTab onGoShop={() => setTab('shop')} />}
          {tab === 'shop' && <ShopTab onGoScan={() => setTab('scan')} />}
          {tab === 'scan' && <ScanTab onGoStylist={() => setTab('stylist')} />}
          {tab === 'pack' && <PackTab />}
          {tab === 'stats' && <StatsTab />}
        </section>
      </main>
      <ConsentModal />
      <Toast />
    </div>
  );
}
