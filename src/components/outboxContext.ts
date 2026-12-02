import { createContext } from 'react';

/** How many entries wait offline and the way to send them: the shell provides it, Log activity reads it. */
export const OutboxContext = createContext<{ pending: number; flush: () => Promise<void> }>({ pending: 0, flush: async () => {} });
