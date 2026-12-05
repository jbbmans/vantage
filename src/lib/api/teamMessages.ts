import type { TeamMessageView } from '../../../shared/teamMessages';
import { api } from './client.ts';

// A kept team message and its files (ADR-0049), on a route only the application's host answers.
export const teamMessage = (id: string) => api.get<TeamMessageView>(`/team-messages/${encodeURIComponent(id)}`);
export const teamMessageFileUrl = (id: string, fileId: string) => `/api/team-messages/${encodeURIComponent(id)}/files/${encodeURIComponent(fileId)}`;
