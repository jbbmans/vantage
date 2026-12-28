/**
 * What people call a document. One typed in rather than imported is stored under a key made from its own id, so that rows
 * can be told apart; nobody could look that key up anywhere, so it is never given as the document's number.
 */
interface Named { reference?: string | null; natural_key?: string | null }

/** How the stored key of a document typed in by hand begins. */
export const TYPED_KEY = 'manual:';

/** Joins the parts of a key of several columns. A character no cell holds, so N0012 + 1 and N001 + 21 stay two keys. */
export const KEY_SEPARATOR = '\u001f';

/** A stored key as people read it: the parts of a key of several columns with a slash between. */
export const keyText = (key: string): string => key.split(KEY_SEPARATOR).join(' / ');

/** The document's own number: its reference, or the key of the sheet row it came from. Null when it has neither. */
export const documentNumber = ({ reference, natural_key: key }: Named): string | null =>
  reference || (key && !key.startsWith(TYPED_KEY) ? keyText(key) : null);

/** What to call it where one name has to do: its number, or its title when it has none. */
export const documentName = (doc: Named & { title: string }): string => documentNumber(doc) || doc.title;
