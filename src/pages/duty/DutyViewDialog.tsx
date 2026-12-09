import { Button } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { Attachments } from '@/components/Attachments';
import { Discussion } from '@/components/Comments';
import RecordLineage from '@/components/RecordLineage';
import DownloadMenu, { recordDownloads } from '@/components/DownloadMenu';
import { DutyDetail } from '@/components/DutyDialog';
import { DutyReviewActions, DutyReviewHistory } from '@/components/DutyReview';
import { can, canCorrectDuty } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';
import { formatTimeframe } from '../../../shared/timeframe';
import { hasReviewOptions } from '../../../shared/dutyReview';
import type { useDutyPage } from './useDutyPage';

type Props = Pick<ReturnType<typeof useDutyPage>, 'viewed' | 'identity' | 'me' | 'setView' | 'setOpenId' | 'editViewed' | 'goTo' | 'refreshView'>;

export function DutyViewDialog({ viewed, identity, me, setView, setOpenId, editViewed, goTo, refreshView }: Props) {
  return (
    <Dialog open={Boolean(viewed)} onOpenChange={(o) => { if (!o) { setView(null); setOpenId(''); } }} title={viewed ? viewed.title || viewed.duty_type_name || 'Duty' : ''} description={viewed ? formatTimeframe('duties', viewed, { pattern: 'd MMMM yyyy' }) || undefined : undefined} size="lg"
      footer={viewed ? <><DownloadMenu size="sm" choices={recordDownloads('duties', viewed.id, true)} />{canCorrectDuty(identity, viewed) && viewed.approval_status !== 'returned' && <Button onClick={() => editViewed(viewed)}>Edit</Button>}</> : undefined}>
      {viewed && hasReviewOptions(viewed.review) && (
        <section aria-label={viewed.user_id === me ? 'Its review' : 'Your decision'} className="mb-3 rounded-md border border-line bg-surface-2 px-3 py-2.5">
          <h3 className="eyebrow mb-1.5">{viewed.user_id === me ? 'Its review' : 'Your decision'}</h3>
          <DutyReviewActions row={viewed} me={me} onDone={setView} onCorrect={canCorrectDuty(identity, viewed) ? () => editViewed(viewed) : undefined} />
        </section>
      )}
      {viewed && <DutyDetail row={viewed} me={me} />}
      {viewed && <DutyReviewHistory id={viewed.id} className="mt-4" />}
      {viewed && <div className="mt-4"><Attachments table="duties" id={viewed.id} canEdit={canCorrectDuty(identity, viewed)} onChanged={() => refreshView(viewed.id)} /></div>}
      {viewed && <RecordLineage store="duties" id={viewed.id} onUndone={goTo} className="mt-4" />}
      {viewed && <div className="mt-4"><Discussion host={{ kind: 'record', table: 'duties', id: viewed.id }} canModerate={Boolean(viewed.unit_id) && can(identity, PERMISSIONS.MANAGE_RECORDS, viewed.unit_id)} /></div>}
    </Dialog>
  );
}
