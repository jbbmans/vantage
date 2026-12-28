import { BrandEditor, type BrandSource } from '@/components/BrandEditor';
import * as api from '@/lib/api';
import { useIdentity } from '@/lib/queries';
import type { OrgSummary } from '@/lib/tenancy';
import { orgHistory, useOrgLatest } from './sections';
import { effectiveBrand } from '../../shared/branding';

const SETTINGS = ['accent', 'density', 'textSize', 'mark'] as const;

/**
 * The Unit Instance's brand (ADR-0078): what its members see where they have not chosen their own, each choice one
 * Vantage offers or the service's, and its mark beside its name in the app. Vantage staff see it with its settings.
 */
export function Branding({ org }: { org: OrgSummary }) {
  const latest = useOrgLatest(org.id, SETTINGS);
  const { data: identity } = useIdentity();
  const source: BrandSource = {
    queryKey: ['org', org.id, 'brand'],
    load: () => api.orgBrand(org.id),
    choose: (patch) => api.orgSetBrand(org.id, patch),
    upload: (file) => api.orgUploadMark(org.id, file),
    remove: () => api.orgRemoveMark(org.id),
    markUrl: (version) => `/api/brand/mark/${encodeURIComponent(org.id)}?v=${version}`,
    history: (setting) => orgHistory(org.id, { setting }, org.permissions),
    latest: latest.data?.latest ?? {},
    follow: { choices: effectiveBrand(null, null, identity?.instance?.brand), whose: 'the service’s' },
    markWhere: 'Shown beside the Unit Instance’s name in the app, to its members.',
    noMark: {
      now: 'None. The view switcher shows the first letters of the unit’s name instead.',
      removed: 'The first letters of the unit’s name show in its place. You can upload it again at any time.',
    },
    editable: org.permissions.includes('org.settings'),
    onChanged: () => { void latest.refetch(); },
  };
  return <BrandEditor source={source} />;
}
