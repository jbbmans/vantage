/**
 * What the help-request routes answer (server/routes/support.ts): a person's requests, the queue they work, one request
 * with its thread, and the sign-in page's request from someone who cannot sign in. Types only.
 */

/** A help request (ADR-0006): a unit's goes to its support queue, one with no unit to Vantage support. */
export interface SupportTicket {
  id: string; requester_id: string | null; requester_email: string | null; requester_name: string | null;
  unit_id: string | null; subject: string; category: string; state: string; priority: string;
  assigned_to: string | null; resolved_at: string | null; closed_at: string | null;
  version: number; deleted_at: string | null; created_at: string; updated_at: string;
}

/** A request in a list, with how many messages its requester can read. */
export type SupportTicketListed = SupportTicket & { message_count: number };
/** The person's requests, or the queue they work; `works_queue` says whether they work one. */
export interface SupportTickets { tickets: SupportTicketListed[]; works_queue: boolean }

/** One message in a request's thread. An internal note (internal 1) is shown only to those working the queue. */
export interface SupportMessage {
  id: string; author_id: string | null; body: string; internal: number; created_at: string;
  author_username: string | null; first_name: string | null; last_name: string | null;
}

/**
 * Whether mail to the requester went out. Vantage support sees each message's address, subject and error; a unit's queue
 * sees only the kind, status and time of the account's own mail (ADR-0013), so those three are left out for it.
 */
export interface SupportDelivery { id: string; kind: string; status: string; created_at: string; to_address?: string; subject?: string; error?: string | null }

/** One request as its reader may see it; `works` says whether the reader works it. */
export interface SupportTicketDetail {
  ticket: SupportTicket;
  messages: SupportMessage[];
  delivery: SupportDelivery[];
  works: boolean;
  assignee: { id: string; name: string } | null;
}

/** A request from the sign-in page: its id, and nothing about whether an account exists. */
export interface HelpRequested { ok: true; id: string }
