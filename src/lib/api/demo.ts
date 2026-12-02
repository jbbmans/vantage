import { api, markSignedIn } from './client.ts';

export const demoGovernance = () => api.get('/demo/governance');

export const demoStart = () => api.post('/demo/start').then((r) => { markSignedIn(); return r; });
export const demoPersona = (persona: 'marine' | 'leader') => api.post('/demo/persona', { persona }).then((r) => { markSignedIn(); return r; });
export const demoReset = () => api.post('/demo/reset').then((r) => { markSignedIn(); return r; });
