import type * as api from '@/lib/api';

export type Who = api.DutyTab | 'review';

export const PANEL = 'duty-panel';
export const tabId = (who: Who) => `duty-tab-${who}`;
export const rowTitleId = (id: string) => `duty-row-${id}`;
