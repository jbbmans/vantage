import { api } from './client.ts';

export const supportTickets = (mine = false) => api.get(`/support/tickets${mine ? '?mine=1' : ''}`);
export const supportTicket = (id: string) => api.get(`/support/tickets/${encodeURIComponent(id)}`);
export const raiseSupportTicket = (payload: { subject: string; body: string; category: string; unit_id: string | null }) => api.post('/support/tickets', payload);
export const replySupportTicket = (id: string, payload: { body: string; internal: boolean }) => api.post(`/support/tickets/${encodeURIComponent(id)}/messages`, payload);
export const updateSupportTicket = (id: string, payload: { state?: string; priority?: string; assigned_to?: string | null; version?: number }) => api.patch(`/support/tickets/${encodeURIComponent(id)}`, payload);
/** For someone who cannot sign in: no account needed, and the answer says nothing about whether one exists. */
export const askForHelp = (payload: { subject: string; body: string; category: 'sign_in' | 'bug'; requester_name?: string; requester_email: string }) => api.post('/public-support/tickets', payload);
