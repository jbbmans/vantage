import type { HelpRequested, SupportTicket, SupportTicketDetail, SupportTickets } from '../../../shared/api/support';
import { api } from './client.ts';

export const supportTickets = (mine = false) => api.get<SupportTickets>(`/support/tickets${mine ? '?mine=1' : ''}`);
export const supportTicket = (id: string) => api.get<SupportTicketDetail>(`/support/tickets/${encodeURIComponent(id)}`);
export const raiseSupportTicket = (payload: { subject: string; body: string; category: string; unit_id: string | null }) => api.post<SupportTicket>('/support/tickets', payload);
export const replySupportTicket = (id: string, payload: { body: string; internal: boolean }) => api.post<SupportTicketDetail>(`/support/tickets/${encodeURIComponent(id)}/messages`, payload);
export const updateSupportTicket = (id: string, payload: { state?: string; priority?: string; assigned_to?: string | null; version?: number }) => api.patch<SupportTicketDetail>(`/support/tickets/${encodeURIComponent(id)}`, payload);
/** For someone who cannot sign in: no account needed, and the answer says nothing about whether one exists. */
export const askForHelp = (payload: { subject: string; body: string; category: 'sign_in' | 'bug'; requester_name?: string; requester_email: string }) => api.post<HelpRequested>('/public-support/tickets', payload);
