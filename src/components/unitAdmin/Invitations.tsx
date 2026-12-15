import { Invites } from './Invites';
import { JoinCodes } from './JoinCodes';

/**
 * One unit's invitations and join codes (ADR-0081): a named link that works for seven days, and one code for a whole
 * formation, with those still open. A unit's Invitations page shows them for the unit in view, and the Unit Manager
 * console for any unit of the Unit Instance, so the two cannot drift. Both use the unit's own calls, which the server
 * allows to whoever may manage the unit's members, by the chain of command or a Unit Instance role.
 */
export function Invitations({ unitId, unitLabel }: { unitId: string; unitLabel: (id: string) => string }) {
  return (
    <>
      <Invites unitId={unitId} unitLabel={unitLabel} />
      <JoinCodes unitId={unitId} unitLabel={unitLabel} />
    </>
  );
}
