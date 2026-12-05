// The names the Career pages and their parts share.
/** A leader's recommendation: an award somebody entered for the Marine it is about. */
export const recordedByOther = (r: { user_id: string; recorded_by?: string | null }) => Boolean(r.recorded_by && r.recorded_by !== r.user_id);

/** What focus goes to on a row: its title, which names it. */
export const rowFocus = (id: string) => `career-row-${id}`;
