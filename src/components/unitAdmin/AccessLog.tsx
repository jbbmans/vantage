import AuditTrail from '@/components/AuditTrail';
import * as api from '@/lib/api';

/**
 * One unit's access log (ADR-0081): everything recorded in the unit, who did it and about whom, newest first, searched,
 * filtered and narrowed to one person as the Unit Manager console's audit trail is, by the same component. Its readers
 * hold View access log in the unit, so the server leaves out every address and EDIPI for them, and no file is offered.
 */
export function UnitAccessLog({ unitId }: { unitId: string }) {
  return (
    <AuditTrail
      key={unitId}
      queryKey={['unit-audit', unitId]}
      load={(filter) => api.unitAudit(unitId, filter)}
      empty="Nothing has been recorded in this unit yet."
      oneUnit
      label="Entries in this unit, newest first"
      what="The access log"
    />
  );
}
