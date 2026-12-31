import { Suspense } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { withSudo } from '@/components/SudoDialog';
import * as api from '@/lib/api';
import { lazyNamed } from '@/lib/later';
import type { SettingDraft, SettingDrafts, SettingsPublished } from '../../shared/settings';

/**
 * Drafts (ADR-0075): how a console reads, makes, publishes and discards them. The bar that holds them loads only once
 * there is a draft, so a console without one carries none of it.
 */

export const DRAFTS_KEY = 'setting-drafts';

export interface DraftSource {
  /** Whose drafts: a Unit Instance's, or the service's. */
  key: readonly string[];
  list: () => Promise<SettingDrafts>;
  put: (setting: string, value: unknown) => Promise<SettingDraft>;
  /** `seen` is the mark of what was read: one draft's, or the list's when no setting is named. A draft made, changed or discarded since is refused. */
  discard: (seen: string, setting?: string) => Promise<{ discarded: number }>;
  publish: (seen: string) => Promise<SettingsPublished>;
}

/** A Unit Instance's drafts, as its Unit Manager console reads and changes them. */
export const orgDraftSource = (orgId: string): DraftSource => ({
  key: ['org', orgId],
  list: () => api.orgSettingDrafts(orgId),
  put: (setting, value) => api.orgDraftSetting(orgId, setting, value),
  discard: (seen, setting) => api.orgDiscardDrafts(orgId, seen, setting),
  publish: (seen) => api.orgPublishDrafts(orgId, seen),
});

/** The service's drafts, as the Vantage Administrator console reads and changes them. */
export const platformDraftSource: DraftSource = {
  key: ['platform'],
  list: () => api.platformSettingDrafts(),
  put: (setting, value) => api.platformDraftSetting(setting, value),
  discard: (seen, setting) => api.platformDiscardDrafts(seen, setting),
  publish: (seen) => api.platformPublishDrafts(seen),
};

export function useDrafts(source: DraftSource) {
  return useQuery({ queryKey: [DRAFTS_KEY, ...source.key], queryFn: () => withSudo(source.list), retry: false });
}

/** After a draft is made, published or discarded: every list of drafts on the page reads again. */
export function useDraftsRefresh() {
  const qc = useQueryClient();
  return () => { void qc.invalidateQueries({ queryKey: [DRAFTS_KEY] }); };
}

const DraftBar = lazyNamed(() => import('./DraftBar'), 'DraftBar');

/** The bar under a console's header while it holds changes not yet published. */
export function DraftBanner({ source }: { source: DraftSource }) {
  const { data } = useDrafts(source);
  if (!data?.drafts.length) return null;
  return <Suspense fallback={null}><DraftBar source={source} drafts={data.drafts} seen={data.seen} /></Suspense>;
}
