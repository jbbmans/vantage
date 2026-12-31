/**
 * An account made from a CAC, or from the organization's sign-in, is named `edipi-` and the card's ten digits: the
 * person's DoD ID. Such a username is never printed to anyone who is not shown an EDIPI.
 */
export const isCardUsername = (username: string): boolean => /^edipi-\d+$/i.test(username);

/**
 * A file's name as it is shown: an export taken while files were still named for such a username carries the card's
 * number, which is left out.
 */
export const withoutCardNumber = (filename: string): string => filename.replace(/^edipi-\d{10}(?!\d)-?|-?edipi-\d{10}(?!\d)/gi, '');
