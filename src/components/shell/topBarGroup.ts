import { createContext } from 'react';

/**
 * The group the top bar names beside the page's title ("Records / Duty"), on any screen wider than a phone. A page
 * header whose eyebrow says the same group leaves it to phones, where the top bar has room for the title alone.
 */
export const TopBarGroup = createContext<string | undefined>(undefined);
