/**
 * Modules and the menu (ADR-0079): the parts of Vantage a Unit Instance offers its people or leaves out, and the order of
 * the menu's groups. A module left out leaves the menu, the command palette, the shortcuts and Today's reminders, and its
 * pages say so; nothing in it is deleted, and it stays in exports and on the record, so offering it again brings all of
 * it back. The service chooses for every Unit Instance that follows it; a Unit Instance may choose for its own people.
 * A switch decides what is offered, never who may read what: permissions do that. No schema library here: every page
 * loads this at startup.
 */

export const MODULES = [
  { id: 'correspondence', label: 'Correspondence', hint: 'Threads, replies owed and contacts.' },
  { id: 'projects', label: 'Projects', hint: 'Taskers and projects that group tasks.' },
  { id: 'errorReports', label: 'Error reports', hint: 'ULO, OCMT, UMT and other error reports, compared report to report.' },
  { id: 'reference', label: 'Reference', hint: 'The FMRA desk reference and the balance diagnoser.' },
  { id: 'awards', label: 'Awards', hint: 'Award recommendations and what came of them.' },
  { id: 'counseling', label: 'Counseling', hint: 'Counselings given and received.' },
  { id: 'duty', label: 'Duty', hint: 'Duty stood, its hours and its points.' },
  { id: 'training', label: 'Training', hint: 'PME, courses and certifications.' },
  { id: 'careerPlan', label: 'Career plan', hint: 'Next steps toward where each Marine is headed.' },
  { id: 'goals', label: 'Goals', hint: 'Targets and measurable progress.' },
  { id: 'readiness', label: 'Readiness', hint: 'PFT, CFT, rifle, medical and the rest.' },
] as const;

export type ModuleId = (typeof MODULES)[number]['id'];
export const MODULE_IDS = MODULES.map((m) => m.id) as unknown as readonly [ModuleId, ...ModuleId[]];
export const isModule = (value: unknown): value is ModuleId => (MODULE_IDS as readonly unknown[]).includes(value);
export const moduleLabel = (id: ModuleId): string => MODULES.find((m) => m.id === id)?.label ?? id;

/** A Unit Instance's choices: true offers a module, false leaves it out, and a module it does not name follows the service. */
export type ModuleChoices = Partial<Record<ModuleId, boolean>>;

/** Choices as they are kept: known modules only, each true or false, in the list's order, so equal choices compare equal. */
export function readModuleChoices(value: unknown): ModuleChoices {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: ModuleChoices = {};
  for (const id of MODULE_IDS) {
    const choice = (value as Record<string, unknown>)[id];
    if (typeof choice === 'boolean') out[id] = choice;
  }
  return out;
}

/** The modules the service leaves out, as they are kept: known ones, once each, in the list's order. */
export function readModulesOff(value: unknown): ModuleId[] {
  return Array.isArray(value) ? MODULE_IDS.filter((id) => value.includes(id)) : [];
}

/** The modules left out for a Unit Instance's people: its own choice where it made one, otherwise the service's. */
export function modulesOffFor(unit: ModuleChoices | null | undefined, serviceOff: readonly ModuleId[]): ModuleId[] {
  return MODULE_IDS.filter((id) => (unit?.[id] ?? !serviceOff.includes(id)) === false);
}

/** The groups of the menu that may stand in another order. Help stays at the foot, with Settings. */
export const MENU_GROUPS = [
  { id: 'work', label: 'Work' },
  { id: 'records', label: 'Records' },
  { id: 'personnel', label: 'Personnel' },
  { id: 'development', label: 'Training & Development' },
  { id: 'reports', label: 'Evaluations & Reports' },
  { id: 'admin', label: 'Administration' },
] as const;

export type MenuGroupId = (typeof MENU_GROUPS)[number]['id'];
export const MENU_GROUP_IDS = MENU_GROUPS.map((g) => g.id) as unknown as readonly [MenuGroupId, ...MenuGroupId[]];
export const isMenuGroup = (value: unknown): value is MenuGroupId => (MENU_GROUP_IDS as readonly unknown[]).includes(value);

/** Whether a menu order may be kept: every group, once each. */
export const menuOrderOk = (value: unknown): value is MenuGroupId[] =>
  Array.isArray(value) && value.length === MENU_GROUP_IDS.length && value.every(isMenuGroup) && new Set(value).size === MENU_GROUP_IDS.length;

/**
 * A menu order as it is kept: every group once, or null for Vantage's own order. An order the same as Vantage's is kept
 * as null too, so putting the groups back by hand and choosing Vantage's order are the same change.
 */
export function readMenuOrder(value: unknown): MenuGroupId[] | null {
  if (!menuOrderOk(value)) return null;
  return value.every((id, i) => id === MENU_GROUP_IDS[i]) ? null : [...value];
}
