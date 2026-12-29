// Run from the repository root. Only lists tracked paths and reads five source files.
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';

const git = (...args) => execFileSync('git', args, {
  encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
});
const names = (text, re) => [...new Set(Array.from(text.matchAll(re), match => match[1]))].sort();
function inventory() {
  const root = realpathSync(process.cwd());
  if (realpathSync(git('rev-parse', '--show-toplevel').trim()) !== root) {
    throw new Error('Start at the repository root.');
  }
  const paths = new Set(git('ls-files', '-z').split('\0').filter(Boolean));
  function read(file) {
    if (!paths.has(file)) throw new Error('Missing tracked source ' + file);
    const path = resolve(root, file);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > 2_000_000 || realpathSync(path) !== path) {
      throw new Error('Expected a small regular source file at ' + file);
    }
    return readFileSync(path, 'utf8');
  }
  const pkg = JSON.parse(read('package.json'));
  if (pkg.name !== 'vantage') throw new Error('Expected the Vantage repository.');
  const nav = read('src/config/nav.ts');
  const app = read('src/App.tsx');
  const schema = read('server/db/schema.sql');
  const widths = read('tests/browser/55-a11y-widths.spec.ts');
  const menu = names(nav, /\bto:\s*['"](\/[^'"]*)['"]/g);
  const appPaths = names(app, /<Route\b[^>]*\bpath="([^"]+)"/g);
  const declared = names(schema, /^\s*CREATE TABLE\s+(?:IF NOT EXISTS\s+)?(\w+)/gim);
  const widthList = widths.match(/\bconst APP\s*=\s*\[([\s\S]*?)\]\s*;/)?.[1];
  const appChecks = widthList ? names(widthList, /['"](\/[^'"?]*)(?:\?[^'"]*)?['"]/g) : [];
  const list = re => [...paths].filter(p => re.test(p)).sort();
  let revision = null;
  try { revision = git('rev-parse', '--verify', 'HEAD').trim(); } catch { /* An initial checkout can have no commit. */ }
  const specCount = list(/^tests\/browser\/.*\.spec\.ts$/).length;
  const serverCount = list(/^tests\/server\/.*\.test\.ts$/).length;
  return {
    revision,
    scope: 'Tracked paths with local source content. Counts describe files and literal declarations only.',
    node: pkg.engines?.node,
    testFiles: { server: serverCount, browser: specCount },
    menu,
    appRoutePatterns: appPaths,
    outsideAppWidthList: appChecks.length ? menu.filter(p => !appChecks.includes(p) && !['/admin', '/console'].includes(p)) : null,
    caveat: 'Check role access, redirects, dynamic routes, console lists, public site pages, endpoints declared outside server/routes and other specs manually. The menu list also holds tab and header pages. An absent literal is a review lead only.',
    apiRouteFiles: list(/^server\/routes\/.*\.ts$/),
    serviceFiles: list(/^server\/services\/.*\.ts$/).length,
    schemaTableCount: declared.length,
    warnings: [!menu.length && 'Review navigation manually', !appPaths.length && 'Review app routes manually',
      !appChecks.length && 'Review the width list manually', !declared.length && 'Review the schema manually',
      (!serverCount || !specCount) && 'Review test discovery manually'].filter(Boolean),
  };
}
try {
  console.log(JSON.stringify(inventory(), null, 2));
} catch (error) {
  console.error('Inventory unavailable.', error instanceof Error ? error.message : 'Check the checkout.');
  process.exitCode = 1;
}
