/** A name for one request, so that the same request sent again is known for it (ADR-0026). */
export const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
/** The next name, once what went under `sent` was answered. One given since, to a form cancelled or begun again, stands. */
export const renewed = (sent: string) => (now: string) => (now === sent ? newKey() : now);
