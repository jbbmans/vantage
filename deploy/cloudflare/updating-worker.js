/*
 * Cloudflare Worker for vantageusmc.com: while a deploy restarts the Render service, Render answers 502 to 504 with
 * its own page. This worker passes every request through unchanged and replaces only those answers, for a browser
 * asking for a page, with Vantage's own "being updated" page (the same words as public/updating.html, which the
 * service worker shows to a browser that has opened Vantage before). The page asks /api/health every few seconds
 * and reloads the address once the service answers. API calls and files are never changed.
 *
 * Set up: docs/deploy-render.md, "The page shown during a deploy".
 */
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Vantage is updating</title>
<style>
  :root { color-scheme: light dark; --bg: rgb(247 247 245); --card: rgb(255 255 255); --ink: rgb(55 53 47); --ink-2: rgb(74 73 69); --line: rgb(233 233 231); --accent: rgb(31 111 197); }
  @media (prefers-color-scheme: dark) { :root { --bg: rgb(25 25 25); --card: rgb(32 32 32); --ink: rgb(230 230 227); --ink-2: rgb(195 194 190); --line: rgb(47 47 47); --accent: rgb(111 176 238); } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--bg); color: var(--ink); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 1.5rem; }
  main { width: 100%; max-width: 30rem; background: var(--card); border: 1px solid var(--line); border-radius: 1rem; padding: 2rem; }
  .brand { font-weight: 600; letter-spacing: .01em; margin-bottom: 1.5rem; }
  h1 { font-size: 1.35rem; line-height: 1.3; margin: 0 0 .5rem; }
  p { margin: 0 0 1rem; color: var(--ink-2); }
  .status { display: flex; align-items: center; gap: .6rem; font-size: .9rem; color: var(--ink-2); margin-top: 1.25rem; }
  .dot { width: .6rem; height: .6rem; border-radius: 50%; background: var(--accent); animation: pulse 1.6s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) { .dot { animation: none; } }
  button { font: inherit; font-size: .9rem; padding: .45rem .9rem; border-radius: .5rem; border: 1px solid var(--line); background: transparent; color: var(--ink); cursor: pointer; min-height: 2.25rem; }
</style>
</head>
<body>
<main>
  <div class="brand">Vantage</div>
  <h1>Vantage is being updated</h1>
  <p>A new version is going live. It usually takes under a minute, and nothing you saved is affected.</p>
  <p>This page checks every few seconds and opens Vantage again as soon as it is back. You do not need to refresh.</p>
  <div class="status" role="status" aria-live="polite"><span class="dot" aria-hidden="true"></span><span id="state">Checking now.</span></div>
  <p style="margin-top:1.25rem"><button type="button" id="retry">Try now</button></p>
</main>
<script>
(function () {
  var state = document.getElementById('state'), retry = document.getElementById('retry'), started = Date.now(), waitMs = 4000, timer = null;
  function say(t) { state.textContent = t; }
  function check() {
    clearTimeout(timer); say('Checking now.');
    fetch('/api/health', { cache: 'no-store' }).then(function (res) {
      if (res.ok) { say('Vantage is back. Opening it.'); location.reload(); return; }
      throw new Error(String(res.status));
    }).catch(function () {
      var s = Math.round((Date.now() - started) / 1000);
      if (s > 120) waitMs = Math.min(30000, waitMs * 1.5);
      say(s > 120 ? 'Still updating. This is taking longer than usual; it keeps checking.' : 'Not back yet. Checking again in a few seconds.');
      timer = setTimeout(check, waitMs);
    });
  }
  retry.addEventListener('click', check);
  timer = setTimeout(check, 1500);
})();
</script>
</body>
</html>`;

export default {
  async fetch(request) {
    let response;
    try {
      response = await fetch(request);
    } catch {
      response = null;
    }
    const url = new URL(request.url);
    const wantsPage = request.method === 'GET' && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/assets/')
      && (request.headers.get('accept') || '').includes('text/html');
    const down = !response || (response.status >= 502 && response.status <= 504);
    if (!wantsPage || !down) return response ?? new Response('Vantage is being updated. Try again in a minute.', { status: 503, headers: { 'retry-after': '30' } });
    return new Response(PAGE, { status: 503, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'retry-after': '30' } });
  },
};
