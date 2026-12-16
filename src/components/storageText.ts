export const KB = 1024;
export const MB = 1_048_576;
/** Storage as the homes' tiles show it: whole KB under a megabyte, MB to one place from there. */
export const storageText = (bytes: number) => (bytes < MB ? `${Math.max(bytes ? 1 : 0, Math.round(bytes / KB))} KB` : `${(bytes / MB).toFixed(1)} MB`);
