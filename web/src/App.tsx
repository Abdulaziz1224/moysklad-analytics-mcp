import { useEffect, useState } from 'react';
import { Button, Chip } from '@heroui/react';
import { PeriodPicker } from './components/PeriodPicker';
import { ThemeToggle } from './components/ThemeToggle';
import { Overview } from './pages/Overview';
import { ProductsPage } from './pages/ProductsPage';
import { StockPage } from './pages/StockPage';
import { CustomersPage } from './pages/CustomersPage';
import { TrendsPage } from './pages/TrendsPage';
import { Assistant } from './components/Assistant';
import { useApi } from './lib/api';
import { iso, setCurrency } from './lib/format';
import type { Meta, Period } from './lib/types';

type Section = 'overview' | 'products' | 'stock' | 'customers' | 'trends' | 'assistant';

const sections: Array<{ id: Section; label: string }> = [
  { id: 'overview', label: 'Обзор' },
  { id: 'products', label: 'Товары' },
  { id: 'stock', label: 'Склад' },
  { id: 'customers', label: 'Клиенты' },
  { id: 'trends', label: 'Динамика' },
  { id: 'assistant', label: 'Ассистент' },
];

const defaultPeriod = (): Period => {
  const to = new Date();
  return { from: iso(new Date(to.getTime() - 29 * 864e5)), to: iso(to) };
};

export default function App() {
  const [section, setSection] = useState<Section>('overview');
  const [period, setPeriod] = useState<Period>(defaultPeriod);

  const meta = useApi<Meta>('/stats/meta', {});

  useEffect(() => {
    if (meta.data?.currency) setCurrency(meta.data.currency);
  }, [meta.data?.currency]);

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b border-default bg-background/85 backdrop-blur">
        <div className="mx-auto flex max-w-[1600px] flex-col gap-3 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-baseline gap-3">
              <h1 className="text-lg font-semibold">МойСклад — аналитика</h1>
              {meta.data?.organizations.length ? (
                <Chip size="sm" variant="secondary">
                  {meta.data.organizations[0]}
                </Chip>
              ) : null}
              {meta.error ? (
                <span className="text-sm text-danger">Нет связи с API: {meta.error}</span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <PeriodPicker value={period} onChange={setPeriod} />
              <ThemeToggle />
            </div>
          </div>

          <nav className="flex flex-wrap gap-2">
            {sections.map((s) => (
              <Button
                key={s.id}
                size="sm"
                variant={s.id === section ? 'primary' : 'ghost'}
                onPress={() => setSection(s.id)}
              >
                {s.label}
              </Button>
            ))}
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-[1600px] px-5 py-5">
        {section === 'overview' ? <Overview period={period} /> : null}
        {section === 'products' ? <ProductsPage period={period} /> : null}
        {section === 'stock' ? <StockPage period={period} /> : null}
        {section === 'customers' ? <CustomersPage period={period} /> : null}
        {section === 'trends' ? <TrendsPage period={period} /> : null}
        {section === 'assistant' ? <Assistant /> : null}
      </main>
    </div>
  );
}
