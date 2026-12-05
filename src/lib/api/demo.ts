import type { SignedIn } from '../../../shared/api/auth';
import type { DemoGovernance, DemoPersona } from '../../../shared/api/demo';
import { api, markSignedIn } from './client.ts';

export const demoGovernance = () => api.get<DemoGovernance>('/demo/governance');

export const demoStart = () => api.post<SignedIn>('/demo/start').then((r) => { markSignedIn(); return r; });
export const demoPersona = (persona: DemoPersona) => api.post<SignedIn>('/demo/persona', { persona }).then((r) => { markSignedIn(); return r; });
export const demoReset = () => api.post<SignedIn>('/demo/reset').then((r) => { markSignedIn(); return r; });
