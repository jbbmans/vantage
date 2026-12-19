/*
 * The page shown while Vantage restarts for a deploy (served by the service worker, and by the Cloudflare worker in
 * deploy/cloudflare for a browser that has never opened Vantage). It asks /api/health every few seconds and reloads
 * the address the person asked for once the service answers, so they land where they were going.
 */
(function () {
  var state = document.getElementById('state');
  var retry = document.getElementById('retry');
  var started = Date.now();
  var waitMs = 4000;
  var timer = null;

  function say(text) { if (state) state.textContent = text; }

  function check() {
    clearTimeout(timer);
    say('Checking now.');
    fetch('/api/health', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (res) {
        if (res.ok) { say('Vantage is back. Opening it.'); window.location.reload(); return; }
        throw new Error(String(res.status));
      })
      .catch(function () {
        var seconds = Math.round((Date.now() - started) / 1000);
        // After two minutes the wait grows, so a longer outage does not keep asking every few seconds.
        if (seconds > 120) waitMs = Math.min(30000, waitMs * 1.5);
        say(seconds > 120
          ? 'Still updating. This is taking longer than usual; it keeps checking.'
          : 'Not back yet. Checking again in a few seconds.');
        timer = setTimeout(check, waitMs);
      });
  }

  if (retry) retry.addEventListener('click', check);
  timer = setTimeout(check, 1500);
})();
