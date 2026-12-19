/**
 * What the public page says about itself, in one place: public.html's head, the prerendered page, the
 * structured data and the sitemap all read from here, so search engines are told one consistent story.
 */

export const SITE = {
  name: 'Vantage',
  alternateName: 'VANTAGE USMC',
  /** Under 60 characters, so results show it whole. */
  title: 'VANTAGE USMC | Marine Performance & JEPES/FITREP Input',
  /** Under 160 characters for the same reason. */
  description: 'Vantage helps Marines and their leaders track work, performance records, readiness and goals, and build JEPES and FITREP input from traceable evidence.',
  imageAlt: 'The Vantage mark beside the words Performance, Productivity, Readiness',
  /** The date the public page last changed in substance. The sitemap reports it; bump it when the page does. */
  updated: '2026-12-18',
} as const;

export const FAQS: ReadonlyArray<readonly [string, string]> = [
  ['What is Vantage?', 'Vantage is a work, performance, readiness and reporting application for Marines and their commands. It turns day-to-day operational work into clear, traceable records, and those records into the views and reports a Marine and their leaders use.'],
  ['Who is Vantage for?', 'Individual Marines, NCOs and team leaders, staff sections such as a comptroller’s budget and execution shop, command teams, and the Unit Managers who run a command’s Unit Instance. Each sees the part of the picture their role allows.'],
  ['How do I get access?', 'Through your command. A leader or Unit Manager sends you an invitation link or gives your formation a join code, and where your command uses CAC sign-in your card signs you in to the account your unit holds for you. Nobody makes their own account on this page. If you cannot sign in, choose Ask for help on the sign-in page; it needs no account.'],
  ['What can teams track?', 'Work actions and outcomes, configurable value metrics, projects, spreadsheet-driven queues, documents that follow cited procedures, goals, correspondence, readiness dates, training, awards, counselings and report drafts.'],
  ['Does it help financial management analysts?', 'Yes. Imported open balances are read in lifecycle order (commitment, obligation, delivered, paid), the open condition is named, and each document can follow a versioned procedure with its evidence gates. The reference content it uses is training material, and Vantage labels it that way rather than presenting it as policy.'],
  ['Can it support Marine Corps performance documentation?', 'Vantage organises source records and drafts material that can help prepare JEPES or FITREP input. Official submissions still belong in the authoritative systems and processes.'],
  ['How does Vantage handle accountability?', 'Every document keeps an append-only history that is sealed and signed, access follows current unit membership, and important changes are attributable in a hash-chained audit log. Outputs can be traced back to the facts used to make them.'],
  ['Does Vantage use AI?', 'Only when Vantage turns it on, and only through GenAI.mil. AI sits inside the workflows where it helps, never as a separate destination, and everything it drafts is something a person reviews.'],
];

/**
 * The command's own statement about Vantage and the public contact for it, in the words the owner supplies. Both stay
 * null until those words exist: the landing page then shows nothing in their place, never a placeholder or a guess.
 */
export const OFFICIAL: { statement: string | null; contact: { label: string; href: string } | null } = {
  statement: 'Vantage is built and run by LCpl John Boletz. It is not an official Marine Corps or Department of Defense website.\n\nThis copy runs on commercial hosting. Until a command approves it, do not enter CUI, PII such as DoD ID or Social Security numbers, or classified information.',
  contact: { label: 'john.boletz.mil@usmc.mil', href: 'mailto:john.boletz.mil@usmc.mil' },
};

/** The statement as paragraphs: blank lines separate them, and nothing (or only space) gives none. */
export function statementParagraphs(text: string | null | undefined): string[] {
  return (text ?? '').split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** A contact the page may link: an e-mail address or an https address, nothing else. */
export function contactHref(contact: { label: string; href: string } | null | undefined): string | null {
  if (!contact?.label.trim()) return null;
  return /^(?:mailto:[^\s@]+@[^\s@]+|https:\/\/[^\s]+)$/i.test(contact.href.trim()) ? contact.href.trim() : null;
}
