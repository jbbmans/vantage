import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import PublicSite from '@/pages/PublicSite';
import * as changes from '@/config/changes';
import { provideChangelog } from '@/pages/public/TrustPages';

export { structuredData, sitemapVideos } from '@/lib/seo';
export { SITE } from '@/config/site';
export { TRUST_PAGES } from '@/pages/public/TrustPages';

// The build renders every page, What's new among them, so it holds the changes from the start (TrustPages, provideChangelog).
provideChangelog(changes);

/** The public page as HTML, rendered by the same tree src/public-main.tsx hydrates. */
export function renderPublicSite(url = '/'): string {
  return renderToString(
    <StaticRouter location={url}>
      <PublicSite />
    </StaticRouter>,
  );
}
