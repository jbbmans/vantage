/**
 * What the synthetic demo's routes answer (server/routes/demo.ts), and the demo part of GET /me. Types only. Starting
 * the demo, switching persona and resetting it each open a session, and answer as any sign-in does (SignedIn).
 */
import type { Inventory, InventoryTable } from '../privacyInventory.ts';

export type DemoPersona = 'marine' | 'leader';

/** The demo as one visitor sees it: how long a workspace lasts, theirs if they have one, and the scenario it shows. */
export interface DemoStatus {
  mode: 'demo';
  ttl_hours: number;
  workspace: { expires_at: string; persona: DemoPersona | null } | null;
  personas: Readonly<Record<DemoPersona, { readonly label: string; readonly description: string }>>;
  flagship: {
    readonly reference: string; readonly note: string; readonly scenario: string;
    readonly values: ReadonlyArray<{ readonly field: string; readonly label: string; readonly display: string; readonly reference?: string }>;
  };
}

/**
 * What a Unit Manager governs, shown in the demo: the privacy inventory as the schema declares it, without a row count
 * (every visitor shares the instance), and whether the case histories and the audit chain verify.
 */
export interface DemoGovernance {
  inventory: Omit<Inventory, 'tables'> & { tables: Array<Omit<InventoryTable, 'rows'> & { rows: null }> };
  caseHistories: boolean;
  auditChain: boolean;
}
