import { createServer } from 'node:http';
import { loadConfig } from '../../server/config.ts';
import { createApp, createContext } from '../../server/app.ts';

/** A fresh accounts-mode instance for the films the demo cannot show: first run, sign-in email, administration. */
const port = Number(process.env.VANTAGE_FILM_INSTANCE_PORT || 8799);
const config = loadConfig({
  ...process.env, NODE_ENV: 'test', VANTAGE_TEST: '1', VANTAGE_ACCESS_MODE: 'accounts', VANTAGE_DB: ':memory:', VANTAGE_EMAIL_PROVIDER: 'memory',
  VANTAGE_EMAIL_FROM: 'Vantage <no-reply@vantageusmc.com>',
  VANTAGE_MARADMIN_ENABLED: 'false', VANTAGE_AI_ENABLED: 'false', VANTAGE_OPERATOR: '', VANTAGE_SECRET: 'film-instance-secret-film-instance-secret-1234',
  VANTAGE_PUBLIC_URL: `http://localhost:${port}`,
  // The films sign the first owner in with a password, off screen, as the browser specs do; the staff second-factor
  // rule (VANTAGE-SEC-002) has its own server tests, and no screen a film shows depends on it.
  VANTAGE_STAFF_SECOND_FACTOR: 'false',
} as NodeJS.ProcessEnv);
const ctx = createContext(config);
// Mail stays in memory here, but the consoles name the provider a real deployment uses.
ctx.mailer.provider = 'resend';
const app = createApp(ctx);

/**
 * The film opens the email a Marine receives. The instance's own outbox holds it; this route shows the latest one
 * to an address as a page, as it reads from the public deployment: the address shown is vantageusmc.com rather
 * than this local instance (the links still point here, so the film can follow them). The email itself is shown as
 * sent: it carries no image, so nothing is added to it.
 */
createServer((req, res) => {
  const url = new URL(req.url || '/', `http://localhost:${port}`);
  if (url.pathname === '/__film/mail') {
    const to = url.searchParams.get('to') || '';
    const mail = [...ctx.mailer.outbox].reverse().find((m) => m.to === to);
    if (!mail) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no mail'); return; }
    const html = mail.html
      // Only text a reader sees changes; the href attributes still point at this instance.
      .replace(/>http:\/\/localhost:\d+/g, '>https://secure.vantageusmc.com')
      .replace(/(>| from )localhost:\d+/g, '$1secure.vantageusmc.com');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
    return;
  }
  app(req, res);
}).listen(port, '127.0.0.1', () => console.log(`Vantage film instance on http://localhost:${port}`));
