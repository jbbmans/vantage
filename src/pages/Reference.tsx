import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { BookOpen, ChevronRight } from 'lucide-react';
import { PageHeader, Tabs, TabPanel } from '@/components/ui/primitives';
import { useParam } from '@/components/common';
import { FMRAC_SOURCE } from '../../shared/fmra';
import { usePlace } from '@/lib/place';
import { DiagnoseTab } from './reference/DiagnoseTab';
import { LifecycleTab } from './reference/LifecycleTab';
import { MethodsTab } from './reference/MethodsTab';
import { ConditionsTab } from './reference/ConditionsTab';
import { AbnormalTab } from './reference/AbnormalTab';
import { RolesTab } from './reference/RolesTab';
import { DataTab } from './reference/DataTab';
import { GlossaryTab } from './reference/GlossaryTab';
import { LimitsTab } from './reference/LimitsTab';

type Tab = 'diagnose' | 'lifecycle' | 'methods' | 'conditions' | 'abnormal' | 'roles' | 'data' | 'glossary' | 'limits';
const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'diagnose', label: 'Diagnose' },
  { value: 'lifecycle', label: 'Lifecycle' },
  { value: 'methods', label: 'Purchase methods' },
  { value: 'conditions', label: 'Open balances' },
  { value: 'abnormal', label: 'Holds, rejects & UMTs' },
  { value: 'roles', label: 'Roles & authority' },
  { value: 'data', label: 'Financial data' },
  { value: 'glossary', label: 'Glossary' },
  { value: 'limits', label: 'Source & limits' },
];

export default function Reference() {
  const place = usePlace();
  const [tab, setTab] = useParam('tab', 'diagnose');
  const current = (TABS.some((t) => t.value === tab) ? tab : 'diagnose') as Tab;
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) window.setTimeout(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 120);
  }, [current]);

  return (
    <div className="page">
      <PageHeader eyebrow={place.group} title="Reference" lede="The FMRA desk reference: know what the balance is telling you. The financial lifecycle, the seven purchase methods and their evidence, open balances, holds, rejects and UMTs, with a diagnoser that reads the four figures and says what to check first.">
        <SourceBadge />
      </PageHeader>
      <Tabs value={current} onChange={(v) => setTab(v)} tabs={TABS} label="Reference sections" panel="reference-panel" />
      <TabPanel id="reference-panel" value={current} className="mt-6">
        {current === 'diagnose' && <DiagnoseTab />}
        {current === 'lifecycle' && <LifecycleTab />}
        {current === 'methods' && <MethodsTab />}
        {current === 'conditions' && <ConditionsTab />}
        {current === 'abnormal' && <AbnormalTab />}
        {current === 'roles' && <RolesTab />}
        {current === 'data' && <DataTab />}
        {current === 'glossary' && <GlossaryTab />}
        {current === 'limits' && <LimitsTab />}
      </TabPanel>
    </div>
  );
}

function SourceBadge() {
  return (
    // Never wider than the header it sits in, so its title truncates on a phone instead of widening the page.
    <Link to="/reference?tab=limits" className="group flex min-w-0 max-w-[min(24rem,100%)] items-center gap-3 rounded-2xl bg-surface p-2 pr-4 shadow-card transition-shadow hover:shadow-lift">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-b from-deep-2 to-deep text-white shadow-[inset_0_1px_0_rgb(255_255_255/.12)]"><BookOpen className="h-4 w-4" /></span>
      <span className="min-w-0">
        <span className="block truncate text-sm font-semibold text-ink">{FMRAC_SOURCE.title}</span>
        <span className="block truncate text-xs text-ink-3">Training reference · not current policy</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" />
    </Link>
  );
}
