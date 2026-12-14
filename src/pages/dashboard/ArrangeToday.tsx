import { useState } from 'react';
import { Button } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/toast';
import { TodayLayoutEditor } from '@/components/TodayLayoutEditor';
import { useIdentity, useSavePrefs } from '@/lib/queries';
import * as api from '@/lib/api';
import { effectiveTodayLayout, readTodayLayout, type TodayLayout } from '../../../shared/todayLayout';

/**
 * Arrange Today (ADR-0080): the person's own layout, kept with their preferences on every device, or none, to follow
 * their own Unit Instance's (or the service's, or Vantage's). Opened from Today's header and loaded only then.
 */
export default function ArrangeToday({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: identity } = useIdentity();
  const save = useSavePrefs();
  const toast = useToast();
  const unit = identity?.unitDefaults?.todayLayout ?? null;
  const service = identity?.instance?.todayLayout ?? null;
  const own = readTodayLayout(identity?.prefs?.dashboardLayout);
  const [layout, setLayout] = useState<TodayLayout>(() => effectiveTodayLayout(own, unit, service));
  const whose = unit ? 'your Unit Instance’s' : service ? 'the service’s' : 'Vantage’s';
  const keep = (value: TodayLayout | null, said: string) => save.mutate({ dashboardLayout: value }, {
    onSuccess: () => { toast.success(said); onOpenChange(false); },
    onError: (e) => toast.error(api.errorText(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title="Arrange Today"
      description={`Show, hide and order Today’s panels for yourself, on every device. ${own ? 'You arranged this yourself.' : `This is ${whose} layout until you save your own.`}`}
      footer={<>
        {own && <Button variant="ghost" disabled={save.isPending} onClick={() => keep(null, `Today follows ${whose} layout again.`)}>Use {whose} layout</Button>}
        <Button onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" loading={save.isPending} onClick={() => keep(layout, 'Today saved.')}>Save</Button>
      </>}>
      <TodayLayoutEditor layout={layout} onChange={setLayout} disabled={save.isPending} />
    </Dialog>
  );
}
