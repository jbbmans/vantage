import { BrandEditor, type BrandSource } from '@/components/BrandEditor';
import * as api from '@/lib/api';
import { platformHistory, usePlatformLatest } from './sections';
import { usePlatformCan } from './people';
import { effectiveBrand } from '../../shared/branding';

const SETTINGS = ['accent', 'density', 'textSize', 'mark'] as const;

/**
 * The service's brand (ADR-0078): what everyone sees where neither they nor their Unit Instance chose, and the mark on
 * the sign-in page. Its palette, density and text size are settings with a history, like any other.
 */
export function Branding() {
  const latest = usePlatformLatest(SETTINGS);
  const can = usePlatformCan();
  const source: BrandSource = {
    queryKey: ['platform', 'brand'],
    load: () => api.platformBrand(),
    choose: (patch) => api.platformRuntime(patch),
    upload: (file) => api.platformUploadMark(file),
    remove: () => api.platformRemoveMark(),
    markUrl: (version) => `/api/brand/mark?v=${version}`,
    history: (setting) => platformHistory({ setting }, can),
    latest: latest.data?.latest ?? {},
    follow: { choices: effectiveBrand(null, null, null), whose: 'Vantage’s own' },
    markWhere: 'Shown on the sign-in page, beside the service’s name, to everyone.',
    noMark: { now: 'None. Vantage’s own mark shows instead.', removed: 'Vantage’s own mark shows in its place. You can upload it again at any time.' },
    editable: can('platform.settings'),
    onChanged: () => { void latest.refetch(); },
  };
  return <BrandEditor source={source} />;
}
