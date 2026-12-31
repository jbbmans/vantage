/** A name for one request, so that the same request sent again is known for it (ADR-0026). */
export const newKey = () => `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
