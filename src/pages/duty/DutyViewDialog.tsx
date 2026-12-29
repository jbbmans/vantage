import { Button } from '@/components/ui/primitives';
import { Dialog } from '@/components/ui/Dialog';
import { Attachments } from '@/components/Attachments';
import { Discussion } from '@/components/Comments';
import RecordLineage from '@/components/RecordLineage';
import DownloadMenu, { recordDownloads } from '@/components/DownloadMenu';
import { DutyDetail } from '@/components/DutyDialog';
import { DutyReviewActions, DutyReviewHistory } from '@/components/DutyReview';
import { can, canCorrectDuty, type Identity } from '@/lib/queries';
import { PERMISSIONS } from '../../../shared/permissions';
import { formatTimeframe } from '../../../shared/timeframe';
import { hasReviewOptions } from '../../../shared/dutyReview';
import type { MovedEntry } from '@/components/MoveRecordDialog';
import type { Duty } from '../../../shared/types';
import type { useDutyPage } from './useDutyPage';

/** When a duty was stood, in words: what its dialog says under its title. */
export const dutyTimes = (row: Duty) => formatTimeframe('duties', row, { pattern: 'd MMMM yyyy' }) || undefined;

/**
 * One duty as it is read and decided, on the Duty page and on a Marine's page alike: its files and its discussion are
 * part of what a reviewer decides (ADR-0024 §3), wherever they decide it. `onFiles` reads the duty again, since it moves
 * on with its files and a decision made on the one before would be refused.
 */
export function DutyViewBody({ row, identity, onDecided, onCorrect, onFiles, onUndone }: {
  row: Duty; identity: Identity | undefined;
  onDecided: (saved: Duty) => void; onCorrect: (row: Duty) => void; onFiles: (id: string) => void; onUndone: (restored: MovedEntry) => void;
}) {
  const me = identity?.user.id;
  const correctable = canCorrectDuty(identity, row);
  const heading = row.user_id === me ? 'Its review' : 'Your decision';
  return (
    <>
      {hasReviewOptions(row.review) && (
        <section aria-label={heading} className="mb-3 rounded-md border border-line bg-surface-2 px-3 py-2.5">
          <h3 className="eyebrow mb-1.5">{heading}</h3>
          <DutyReviewActions row={row} me={me} onDone={onDecided} onCorrect={correctable ? () => onCorrect(row) : undefined} />
        </section>
      )}
      <DutyDetail row={row} me={me} />
      <DutyReviewHistory id={row.id} className="mt-4" />
      <div className="mt-4"><Attachments table="duties" id={row.id} canEdit={correctable} onChanged={() => onFiles(row.id)} /></div>
      <RecordLineage store="duties" id={row.id} onUndone={onUndone} className="mt-4" />
      <div className="mt-4"><Discussion host={{ kind: 'record', table: 'duties', id: row.id }} canModerate={Boolean(row.unit_id) && can(identity, PERMISSIONS.MANAGE_RECORDS, row.unit_id)} /></div>
    </>
  );
}

type Props = Pick<ReturnType<typeof useDutyPage>, 'viewed' | 'identity' | 'setView' | 'setOpenId' | 'editViewed' | 'goTo' | 'refreshView'>;

export function DutyViewDialog({ viewed, identity, setView, setOpenId, editViewed, goTo, refreshView }: Props) {
  return (
    <Dialog open={Boolean(viewed)} onOpenChange={(o) => { if (!o) { setView(null); setOpenId(''); } }} title={viewed ? viewed.title || viewed.duty_type_name || 'Duty' : ''} description={viewed ? dutyTimes(viewed) : undefined} size="lg"
      footer={viewed ? <><DownloadMenu size="sm" choices={recordDownloads('duties', viewed.id, true)} />{canCorrectDuty(identity, viewed) && viewed.approval_status !== 'returned' && <Button onClick={() => editViewed(viewed)}>Edit</Button>}</> : undefined}>
      {viewed && <DutyViewBody row={viewed} identity={identity} onDecided={(saved) => setView((v) => (v?.id === saved.id ? saved : v))} onCorrect={editViewed} onFiles={refreshView} onUndone={goTo} />}
    </Dialog>
  );
}
