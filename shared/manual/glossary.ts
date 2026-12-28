/**
 * The manual's glossary (ADR-0082): every acronym the manual uses, spelled out, and the terms Vantage gives a meaning of
 * its own. tests/server/manual.test.ts holds the manual to it: an acronym that is not here fails, and so does one a
 * chapter uses before it has spelled it out. The financial terms of the FMRA reference have their own glossary
 * (shared/fmra/glossary.ts), which the Reference page draws; where both define a term, they agree.
 */

export interface GlossaryEntry {
  /** As the manual writes it: an acronym in capitals, or a term as it appears in the application. */
  term: string;
  /** What an acronym stands for, as a chapter spells it out on first use. Terms have none. */
  expansion?: string;
  meaning: string;
}

export const ACRONYMS: readonly GlossaryEntry[] = [
  { term: 'CAC', expansion: 'Common Access Card', meaning: 'The Department of Defense identification card. Its chip holds the certificates Vantage reads to sign a person in.' },
  { term: 'CFT', expansion: 'Combat Fitness Test', meaning: 'The Marine Corps physical test of combat-related fitness, scored each year.' },
  { term: 'CSV', expansion: 'comma-separated values', meaning: 'A plain text file of rows and columns that spreadsheet programs open.' },
  { term: 'DAI', expansion: 'Defense Agencies Initiative', meaning: 'The enterprise financial system. Vantage names it as the system a piece of work was done in; it does not connect to it.' },
  { term: 'DOU', expansion: 'delivered order, unpaid', meaning: 'An order the vendor has delivered, and the government has received, that is not yet paid.' },
  { term: 'DTS', expansion: 'Defense Travel System', meaning: 'The Department of Defense system for official travel: orders, vouchers and their payment.' },
  { term: 'DoD', expansion: 'Department of Defense', meaning: 'The federal department the Marine Corps belongs to.' },
  { term: 'EAS', expansion: 'end of active service', meaning: 'The date a Marine’s current enlistment or service obligation ends.' },
  { term: 'EDIPI', expansion: 'Electronic Data Interchange Personal Identifier', meaning: 'The ten-digit number on a CAC that identifies its holder. Vantage matches a card to an account by it.' },
  { term: 'FITREP', expansion: 'fitness report', meaning: 'The Performance Evaluation System report written on Sergeants and above (pay grade E-5 and up) and on officers.' },
  { term: 'FMRA', expansion: 'Financial Management Resource Analyst', meaning: 'The title of military occupational specialty 3451.' },
  { term: 'FMRAC', expansion: 'Financial Management Resource Analyst Course', meaning: 'The formal school course for financial management resource analysts. Vantage ranks what it teaches below validated guidance.' },
  { term: 'FY', expansion: 'fiscal year', meaning: 'The federal government’s budget year, from 1 October to 30 September.' },
  { term: 'IP', expansion: 'Internet Protocol', meaning: 'An IP address is the network address a request came from. The access logs record it.' },
  { term: 'JEPES', expansion: 'Junior Enlisted Performance Evaluation System', meaning: 'The evaluation system for Privates through Corporals (pay grades E-1 to E-4).' },
  { term: 'JSON', expansion: 'JavaScript Object Notation', meaning: 'A plain text format for data that programs read. A report saved as a Vantage file is written in it.' },
  { term: 'KPI', expansion: 'key performance indicator', meaning: 'A figure a unit watches to judge how its work is going, such as how many documents it resolved and how old the open ones are.' },
  { term: 'KSD', expansion: 'key supporting documentation', meaning: 'The documents that connect evidence to a financial event, such as an invoice or a receiving report.' },
  { term: 'LCpl', expansion: 'Lance Corporal', meaning: 'The enlisted rank at pay grade E-3.' },
  { term: 'MARADMIN', expansion: 'Marine Administrative Message', meaning: 'An administrative message the Marine Corps publishes to every command.' },
  { term: 'MCEN', expansion: 'Marine Corps Enterprise Network', meaning: 'The Marine Corps network. A deployment on it follows its rules for sessions, sign-in and banners.' },
  { term: 'MIPR', expansion: 'Military Interdepartmental Purchase Request', meaning: 'A request that moves funds to another military department or agency to buy goods or services.' },
  { term: 'MOS', expansion: 'military occupational specialty', meaning: 'A Marine’s job field, by its four-digit code. Vantage is built around MOS 3451.' },
  { term: 'MRO', expansion: 'Marine reported on', meaning: 'The Marine a fitness report is written about.' },
  { term: 'NCO', expansion: 'noncommissioned officer', meaning: 'A Corporal or Sergeant (pay grades E-4 and E-5).' },
  { term: 'OCMT', expansion: 'open commitment', meaning: 'Funds set aside for a requisition that no obligation has covered yet.' },
  { term: 'OTO', expansion: 'outstanding travel order', meaning: 'A travel order whose obligation is not yet fully paid or closed.' },
  { term: 'PDF', expansion: 'Portable Document Format', meaning: 'A file format that prints and displays the same everywhere. Vantage draws its reports and this manual as PDF files.' },
  { term: 'PFT', expansion: 'Physical Fitness Test', meaning: 'The Marine Corps physical test of general fitness, scored each year.' },
  { term: 'PIN', expansion: 'personal identification number', meaning: 'The number that unlocks a CAC’s certificates. Vantage never asks for it; the browser does.' },
  { term: 'PME', expansion: 'professional military education', meaning: 'The courses a Marine completes for each grade, such as the Corporals Course.' },
  { term: 'PNG', expansion: 'Portable Network Graphics', meaning: 'An image file format that keeps sharp edges and transparent backgrounds. A Unit Instance’s mark is a PNG file.' },
  { term: 'QR', expansion: 'Quick Response', meaning: 'A QR code is a square barcode that a phone’s camera reads.' },
  { term: 'SME', expansion: 'subject matter expert', meaning: 'A person whose experience in a field is relied on to explain or check how its work is done.' },
  { term: 'SNCO', expansion: 'staff noncommissioned officer', meaning: 'A Staff Sergeant or above (pay grades E-6 to E-9).' },
  { term: 'SNCOIC', expansion: 'staff noncommissioned officer in charge', meaning: 'The staff noncommissioned officer who leads a section.' },
  { term: 'SOP', expansion: 'standing operating procedure', meaning: 'A command’s own written procedure for routine work. It binds that command only.' },
  { term: 'SSgt', expansion: 'Staff Sergeant', meaning: 'The enlisted rank at pay grade E-6.' },
  { term: 'SSO', expansion: 'single sign-on', meaning: 'Signing in through an organization’s own identity service instead of a Vantage password, where a deployment offers it.' },
  { term: 'UDOU', expansion: 'undelivered order, unpaid', meaning: 'An order that is obligated but not yet delivered or paid.' },
  { term: 'ULO', expansion: 'unliquidated obligation', meaning: 'The part of an obligation that disbursements have not yet paid off.' },
  { term: 'UMT', expansion: 'unmatched transaction', meaning: 'A payment that did not match or post to the record it was meant for.' },
  { term: 'UTC', expansion: 'Coordinated Universal Time', meaning: 'The world time standard, the same everywhere. Audit trails give their times in it, so entries from different time zones line up.' },
  { term: 'URL', expansion: 'uniform resource locator', meaning: 'A web address, such as the address of a page where evidence is kept.' },
];

/** Terms Vantage gives a meaning of its own, in the order a newcomer meets them. */
export const TERMS: readonly GlossaryEntry[] = [
  { term: 'Vantage staff', meaning: 'The people who run a Vantage deployment, each with a Vantage role: administrator, support or auditor. They work in the Vantage Administrator console and do not see the content of anyone’s records.' },
  { term: 'Vantage Administrator', meaning: 'A member of Vantage staff who runs the service: its Unit Instances, its settings, its maintenance and help with accounts.' },
  { term: 'Lead Vantage Administrator', meaning: 'The Vantage Administrator who may grant and remove the other administrator roles. The first account created on a new deployment holds it.' },
  { term: 'Unit Instance', meaning: 'One command’s own space on Vantage: its units, people, roles, settings and records, kept apart from every other command’s.' },
  { term: 'Unit Owner', meaning: 'The person accountable for a Unit Instance, who holds its Lead Unit Manager role.' },
  { term: 'Unit Manager', meaning: 'A person who runs a Unit Instance in the Unit Manager console: its units, people, roles and settings.' },
  { term: 'Unit', meaning: 'A command, section or team within a Unit Instance. Units form a tree, with teams beneath the command they belong to.' },
  { term: 'View', meaning: 'The unit the pages are showing. A person who belongs to or leads more than one unit switches between them.' },
  { term: 'Role', meaning: 'A named set of permissions a person holds in one unit, such as a section lead’s. What a person may see and do follows from their roles.' },
  { term: 'Entry', meaning: 'One piece of work a Marine records: what was done, how much, and what came of it. Entries are the evidence reports cite.' },
  { term: 'Join code', meaning: 'A short code a leader gives out so Marines can join a unit themselves, entered under Settings → Profile.' },
  { term: 'Invitation', meaning: 'A link a leader sends to one person, by email or by hand, that brings them into a unit.' },
  { term: 'Passkey', meaning: 'A sign-in kept by your device or security key in place of a password, unlocked with the device’s own fingerprint, face or PIN.' },
  { term: 'Confirmation', meaning: 'Entering your password again, or presenting your CAC, before a sensitive change. One confirmation covers the next ten minutes by default.' },
  { term: 'Demonstration instance', meaning: 'A Unit Instance filled with invented people and records, for showing Vantage to someone without using real records.' },
];

export const GLOSSARY: readonly GlossaryEntry[] = [...ACRONYMS, ...TERMS];

/** The acronyms, by how the manual writes them. */
export const ACRONYM_INDEX: ReadonlyMap<string, GlossaryEntry> = new Map(ACRONYMS.map((a) => [a.term, a]));

/** Names written with two capitals that are names, not acronyms: the language JSON is named after, and the ZIP file format. */
const NAMES: ReadonlySet<string> = new Set(['JavaScript', 'ZIP']);

/**
 * The acronyms a sentence uses: words of two capitals or more, such as CAC, DoD or LCpl, with a plural "s" taken off.
 * Single letters (the G in "G then H") and words with one capital are not acronyms.
 */
export function acronymsIn(text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(/\b[A-Z][A-Za-z0-9]*[A-Z][A-Za-z0-9]*\b/g)) {
    const word = m[0];
    if (NAMES.has(word)) continue;
    found.push(!ACRONYM_INDEX.has(word) && word.endsWith('s') && ACRONYM_INDEX.has(word.slice(0, -1)) ? word.slice(0, -1) : word);
  }
  return found;
}
