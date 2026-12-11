/**
 * The one look every Vantage email shares: Paper, as the app wears it (docs/design/DESIGN_SYSTEM.md, ADR-0064,
 * ADR-0065). Mail clients are not browsers: Outlook lays out with Word, Gmail drops <style> in some views, Apple Mail and
 * Outlook.com switch to dark on their own. So the structure is tables, every style that matters is inline, the button
 * survives without VML, every coloured element names its colour by a class the dark rules map, nothing is loaded from
 * anywhere (the wordmark is text, in the reader's own sans), and a plain-text part says everything the HTML does.
 */

export interface MailContent {
  title: string;
  intro: string;
  /** A short label above the title: what kind of message this is. */
  eyebrow?: string;
  /** The line an inbox shows beside the subject. Defaults to the start of the intro. */
  preheader?: string;
  cta?: { label: string; url: string };
  /** Facts the reader needs to keep, shown as a labelled card: a username, the sign-in page. */
  details?: Array<{ label: string; value: string; mono?: boolean }>;
  /** Up to four headline figures. */
  stats?: Array<{ label: string; value: string; tone?: 'good' | 'warn' | 'bad' }>;
  sections?: Array<{ heading: string; lines: string[] }>;
  /** A highlighted aside under the button: when a link expires, what to do if this was unexpected. */
  note?: string;
  footer?: string;
  /** The deployment's public URL, for the footer link. */
  origin?: string;
  /**
   * The handling line the deployment prints on its reports (runtime.reportMarking, ADR-0020), above the wordmark and
   * under the footer. Vantage never decides a marking itself; a message that carries none leaves it out.
   */
  marking?: string;
}

/**
 * The app's Paper tokens (src/styles/index.css), light and dark: warm grey ink, a white card on the quiet grey the app's
 * sidebar wears, one blue. Every text colour here is held to 4.5:1 on the grounds it sits on, in both schemes, by
 * tests/server/mailLook.test.ts.
 */
export const MAIL_PALETTE = {
  light: {
    paper: '#F7F7F5', card: '#FFFFFF', panel: '#F7F7F5', line: '#E9E9E7',
    ink: '#37352F', ink2: '#4A4945', ink3: '#6B6A66',
    accent: '#1F6FC5', accentInk: '#FFFFFF', good: '#3B7556', warn: '#8A4F05', bad: '#B23A35',
  },
  dark: {
    paper: '#191919', card: '#202020', panel: '#262626', line: '#2F2F2F',
    ink: '#E6E6E3', ink2: '#C3C2BE', ink3: '#A3A29E',
    accent: '#6FB0EE', accentInk: '#0D1A26', good: '#86D0A3', warn: '#E8C06F', bad: '#F5A19C',
  },
} as const;

type Scheme = { [K in keyof typeof MAIL_PALETTE.light]: string };

/**
 * What each class becomes in dark mode. A colour is a text rule and a ground is a background or border rule, because
 * Outlook.com marks the two apart ([data-ogsc] for text it recoloured, [data-ogsb] for grounds). Order matters: the
 * note's blue rule comes after the panel's border.
 */
const DARK_RULES: ReadonlyArray<{ cls: string; kind: 'text' | 'ground'; css: (d: Scheme) => string }> = [
  { cls: 'v-bg', kind: 'ground', css: (d) => `background-color:${d.paper}` },
  { cls: 'v-card', kind: 'ground', css: (d) => `background-color:${d.card};border-color:${d.line}` },
  { cls: 'v-panel', kind: 'ground', css: (d) => `background-color:${d.panel};border-color:${d.line}` },
  { cls: 'v-note', kind: 'ground', css: (d) => `border-left-color:${d.accent}` },
  { cls: 'v-rule', kind: 'ground', css: (d) => `border-color:${d.line}` },
  { cls: 'v-btn-cell', kind: 'ground', css: (d) => `background-color:${d.accent}` },
  { cls: 'v-ink', kind: 'text', css: (d) => `color:${d.ink}` },
  { cls: 'v-ink2', kind: 'text', css: (d) => `color:${d.ink2}` },
  { cls: 'v-ink3', kind: 'text', css: (d) => `color:${d.ink3}` },
  { cls: 'v-good', kind: 'text', css: (d) => `color:${d.good}` },
  { cls: 'v-warn', kind: 'text', css: (d) => `color:${d.warn}` },
  { cls: 'v-bad', kind: 'text', css: (d) => `color:${d.bad}` },
  { cls: 'v-link', kind: 'text', css: (d) => `color:${d.accent}` },
  { cls: 'v-btn', kind: 'text', css: (d) => `color:${d.accentInk}` },
];

/** Classes the dark rules map, for the test that every coloured element is covered. */
export const DARK_CLASSES: readonly string[] = DARK_RULES.map((r) => r.cls);
/** Classes that only lay out (the phone width), with no colour to map. */
export const LAYOUT_CLASSES: readonly string[] = ['v-shell', 'v-pad', 'v-title', 'v-stat', 'v-cta'];

/** The reader's own sans: Figtree, the app's face, would have to be fetched, and nothing is. */
const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Helvetica,Arial,sans-serif";
const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";
const DEFAULT_FOOTER = 'Sent by Vantage. Records stay on the deployment server.';

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/** Blank lines separate paragraphs; a single line break stays a line break. */
function paragraphs(text: string, style: string) {
  return text.trim().split(/\r?\n\s*\r?\n/).map((p) => `<p class="v-ink2" style="${style}">${escapeHtml(p.trim()).replace(/\r?\n/g, '<br>')}</p>`).join('');
}

function hostOf(origin?: string) {
  try { return origin ? new URL(origin).host : null; } catch { return null; }
}

function darkCss() {
  const d = MAIL_PALETTE.dark;
  const rule = (prefix: string, r: (typeof DARK_RULES)[number]) => `${prefix}.${r.cls} { ${r.css(d).split(';').map((p) => `${p} !important`).join('; ')}; }`;
  return [
    '  @media (prefers-color-scheme: dark) {',
    ...DARK_RULES.map((r) => `    ${rule('', r)}`),
    '  }',
    // Outlook.com's own dark mode rewrites colours and marks what it touched; these put the palette's back.
    ...DARK_RULES.map((r) => `  ${rule(r.kind === 'text' ? '[data-ogsc] ' : '[data-ogsb] ', r)}`),
  ].join('\n');
}

function text(m: MailContent) {
  const out: string[] = [];
  const marking = m.marking?.trim();
  if (marking) out.push(marking, '');
  out.push(m.eyebrow ? `VANTAGE · ${m.eyebrow.toUpperCase()}` : 'VANTAGE', '', m.title, '', m.intro.trim(), '');
  if (m.stats?.length) out.push(...m.stats.map((s) => `${s.label}: ${s.value}`), '');
  if (m.details?.length) out.push(...m.details.map((d) => `${d.label}: ${d.value}`), '');
  for (const s of (m.sections || []).filter((x) => x.lines.length)) out.push(s.heading.toUpperCase(), ...s.lines.map((l) => `- ${l}`), '');
  if (m.cta) out.push(`${m.cta.label}: ${m.cta.url}`, '');
  if (m.note) out.push(m.note, '');
  // "-- " with its space is the signature line mail readers recognise and fold away.
  out.push('-- ', m.footer || DEFAULT_FOOTER);
  if (hostOf(m.origin)) out.push(`Vantage · ${m.origin}`);
  if (marking) out.push('', marking);
  return out.join('\n');
}

function html(m: MailContent) {
  const L = MAIL_PALETTE.light;
  const host = hostOf(m.origin);
  const preheader = (m.preheader || m.intro).replace(/\s+/g, ' ').trim().slice(0, 140);
  const toneColor = { good: L.good, warn: L.warn, bad: L.bad } as const;
  const marking = m.marking?.trim();
  const markingRow = (padding: string) => marking
    ? `<tr><td class="v-ink3" align="center" style="padding:${padding};font-family:${SANS};font-size:11px;line-height:16px;font-weight:700;letter-spacing:0.5px;color:${L.ink3}">${escapeHtml(marking)}</td></tr>`
    : '';

  // The wordmark stands on the paper above the card, in line with the card's words: the logo's name as text, bold and
  // set a little tight, as the logo sets it.
  const wordmark = `<tr><td class="v-pad" style="padding:0 41px 14px">
      <p class="v-ink" style="margin:0;font-family:${SANS};font-size:19px;line-height:24px;font-weight:700;letter-spacing:-0.3px;color:${L.ink}">Vantage</p>
    </td></tr>`;

  // What kind of message this is, quietly, and then the title at the sans's boldest, as a page's header is in the app.
  const heading = `${m.eyebrow ? `<p class="v-ink3" style="margin:0 0 8px;font-family:${SANS};font-size:13px;line-height:18px;font-weight:600;color:${L.ink3}">${escapeHtml(m.eyebrow)}</p>` : ''}
        <h1 class="v-ink v-title" style="margin:0 0 18px;font-family:${SANS};font-size:26px;line-height:32px;font-weight:700;letter-spacing:-0.5px;overflow-wrap:anywhere;word-break:break-word;color:${L.ink}">${escapeHtml(m.title)}</h1>`;

  const intro = paragraphs(m.intro, `margin:0 0 16px;font-family:${SANS};font-size:16px;line-height:26px;color:${L.ink2}`);

  // The figures share one panel, a hairline between each, as the app sets a row of them: cells of one row, so they are
  // always the same height whatever wraps. A figure's label stands above it. A toned figure names its tone's class, not
  // the ink's, so dark mode keeps the tone.
  const shown = (m.stats || []).slice(0, 4);
  const stats = shown.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 8px"><tr><td class="v-panel" bgcolor="${L.panel}" style="background-color:${L.panel};border:1px solid ${L.line};border-radius:8px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${shown.map((s, i) => `
      <td class="${i ? 'v-stat v-rule' : 'v-stat'}" valign="top" width="${Math.floor(100 / shown.length)}%" style="padding:14px 16px;${i ? `border-left:1px solid ${L.line}` : ''}">
        <p class="v-ink3" style="margin:0;font-family:${SANS};font-size:13px;line-height:18px;color:${L.ink3}">${escapeHtml(s.label)}</p>
        <p class="${s.tone ? `v-${s.tone}` : 'v-ink'}" style="margin:4px 0 0;font-family:${SANS};font-size:24px;line-height:30px;font-weight:700;letter-spacing:-0.3px;color:${s.tone ? toneColor[s.tone] : L.ink}">${escapeHtml(s.value)}</p>
      </td>`).join('')}
    </tr></table>
  </td></tr></table>` : '';

  // The facts to keep are a table with a header on each row, so a screen reader says each label with its value.
  const details = m.details?.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 8px"><tr><td class="v-panel" bgcolor="${L.panel}" style="background-color:${L.panel};border:1px solid ${L.line};border-radius:8px;padding:4px 20px">
    <table width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse">${m.details.map((d, i) => `<tr>
      <th scope="row" class="v-ink3 v-rule" align="left" valign="top" width="34%" style="padding:12px 12px 12px 0;${i ? `border-top:1px solid ${L.line};` : ''}font-family:${SANS};font-size:13px;line-height:20px;font-weight:400;text-align:left;color:${L.ink3}">${escapeHtml(d.label)}</th>
      <td class="v-ink v-rule" valign="top" style="padding:12px 0;${i ? `border-top:1px solid ${L.line};` : ''}font-family:${d.mono ? MONO : SANS};font-size:${d.mono ? 15 : 14}px;line-height:20px;font-weight:600;color:${L.ink};${d.mono ? 'word-break:break-all' : 'overflow-wrap:anywhere;word-break:break-word'}">${escapeHtml(d.value)}</td>
    </tr>`).join('')}</table>
  </td></tr></table>` : '';

  const sections = (m.sections || []).filter((s) => s.lines.length).map((s) => `
    <h2 class="v-ink" style="margin:26px 0 8px;font-family:${SANS};font-size:15px;line-height:22px;font-weight:600;color:${L.ink}">${escapeHtml(s.heading)}</h2>
    <ul class="v-ink2" style="margin:0 0 0 22px;padding:0;list-style-type:disc;color:${L.ink2}">${s.lines.map((l) => `
      <li class="v-ink2" style="margin:0 0 6px;padding:0 0 0 2px;font-family:${SANS};font-size:15px;line-height:23px;color:${L.ink2}">${escapeHtml(l)}</li>`).join('')}
    </ul>`).join('');

  const cta = m.cta ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="v-cta" style="margin:28px 0 12px"><tr>
      <td class="v-btn-cell" align="center" bgcolor="${L.accent}" style="background-color:${L.accent};border-radius:8px;mso-padding-alt:13px 24px">
        <a class="v-btn" href="${escapeHtml(m.cta.url)}" target="_blank" style="display:inline-block;padding:13px 24px;font-family:${SANS};font-size:15px;line-height:20px;font-weight:600;color:${L.accentInk};text-decoration:none;border-radius:8px;mso-padding-alt:0">${escapeHtml(m.cta.label)}<span aria-hidden="true">&nbsp;&rarr;</span></a>
      </td></tr></table>
    <p class="v-ink3" style="margin:0 0 4px;font-family:${SANS};font-size:12px;line-height:18px;color:${L.ink3}">Or paste this into your browser:</p>
    <p style="margin:0;font-family:${MONO};font-size:12px;line-height:18px;word-break:break-all"><a class="v-link" href="${escapeHtml(m.cta.url)}" target="_blank" style="color:${L.accent};text-decoration:underline">${escapeHtml(m.cta.url)}</a></p>` : '';

  // An aside: the panel's grey with a blue rule down its left, as the app marks a notice.
  const note = m.note ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 0"><tr>
      <td class="v-panel v-note v-ink2" bgcolor="${L.panel}" style="background-color:${L.panel};border:1px solid ${L.line};border-left:3px solid ${L.accent};border-radius:8px;padding:14px 18px;font-family:${SANS};font-size:14px;line-height:22px;color:${L.ink2}"><span class="v-ink2" style="color:${L.ink2}">${escapeHtml(m.note).replace(/\r?\n/g, '<br>')}</span></td>
    </tr></table>` : '';

  const footer = `<tr><td class="v-pad" align="center" style="padding:24px 40px 8px">
      <p class="v-ink3" style="margin:0 0 6px;font-family:${SANS};font-size:12px;line-height:19px;color:${L.ink3}">${escapeHtml(m.footer || DEFAULT_FOOTER)}</p>
      ${host ? `<p class="v-ink3" style="margin:0;font-family:${SANS};font-size:12px;line-height:19px;font-weight:600;color:${L.ink3}">Vantage &middot; <a class="v-ink3" href="${escapeHtml(m.origin!)}" target="_blank" style="color:${L.ink3};font-weight:400;text-decoration:underline">${escapeHtml(host)}</a></p>` : ''}
    </td></tr>`;

  return `<!doctype html>
<html lang="en" dir="ltr" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(m.title)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin: 0; padding: 0; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
  a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; }
  @media only screen and (max-width: 620px) {
    .v-shell { width: 100% !important; }
    .v-pad { padding-left: 24px !important; padding-right: 24px !important; }
    .v-title { font-size: 24px !important; line-height: 30px !important; }
    .v-stat { display: inline-block !important; width: 50% !important; box-sizing: border-box !important; padding: 12px 14px !important; border-left: 0 !important; }
    .v-cta { width: 100% !important; }
    .v-cta a { display: block !important; }
  }
${darkCss()}
</style>
</head>
<body class="v-bg" style="margin:0;padding:0;word-spacing:normal;background-color:${L.paper}">
<div role="article" aria-roledescription="email" aria-label="${escapeHtml(m.title)}" lang="en" dir="ltr" class="v-bg" style="background-color:${L.paper}">
<div aria-hidden="true" style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:${L.paper}">${escapeHtml(preheader)}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>
<table role="presentation" class="v-bg" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${L.paper}" style="background-color:${L.paper}">
  <tr><td align="center" style="padding:32px 12px 40px">
    <!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
    <table role="presentation" class="v-shell" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
      ${markingRow('0 0 14px')}
      ${wordmark}
      <tr><td class="v-card v-pad" bgcolor="${L.card}" style="background-color:${L.card};border:1px solid ${L.line};border-radius:12px;padding:36px 40px 36px;overflow-wrap:anywhere;word-break:break-word">
        ${heading}${intro}${stats}${details}${sections}${cta}${note}
      </td></tr>
      ${footer}
      ${markingRow('12px 0 0')}
    </table>
    <!--[if mso]></td></tr></table><![endif]-->
  </td></tr>
</table>
</div>
</body>
</html>`;
}

export function layout(m: MailContent) {
  return { text: text(m), html: html(m) };
}
