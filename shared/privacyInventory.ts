/**
 * The privacy inventory (ADR-0010) as the consoles show it: every table, what it holds about people, and the gaps
 * between the declarations and the live schema. Types only; the server builds it (server/services/privacyInventory.ts).
 */

export type PiiCategory =
  | 'none'            // not about a person
  | 'identifier'      // names a person: EDIPI, username, email
  | 'contact'
  | 'employment'      // rank, unit, MOS, billet, dates of service
  | 'performance'     // what somebody did and how it was judged
  | 'authentication'  // secrets and credential material
  | 'technical';      // addresses, agents, timestamps

export interface InventoryTable {
  table: string;
  purpose: string | null;
  authority: string | null;
  access: string | null;
  rows: number;
  retention: { retain_days: number; disposition: string; authority: string | null; enabled: boolean } | null;
  columns: Array<{ column: string; category: PiiCategory | 'unclassified' }>;
  unclassified: string[];
  stale: string[];
}

/** Every table, what it is for, who reads it and what it holds about people: the service's, or one Unit Instance's. */
export interface Inventory {
  generatedAt: string;
  instance: string;
  tables: InventoryTable[];
  summary: { tables: number; declared: number; undeclared: string[]; unclassifiedColumns: number; staleColumns: number; piiTables: number };
}
