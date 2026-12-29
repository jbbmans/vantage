/**
 * An account made from a CAC, or from the organization's sign-in, is named `edipi-` and the card's ten digits: the
 * person's DoD ID. Such a username is never printed to anyone who is not shown an EDIPI.
 */
export const isCardUsername = (username: string): boolean => /^edipi-\d+$/i.test(username);
