// What the correspondence routes (server/routes/correspondence.ts) answer, each body defined once for the server that
// builds it and the client that reads it (src/lib/api/correspondence.ts).

/** The states a thread moves through, in the order THREAD_STATES (server/services/correspondence.ts) lists them. */
export type ThreadState = 'draft' | 'sent' | 'awaiting_reply' | 'response_received' | 'ksd_received' | 'resolved';

/** Where a thread may go from each state: what the server takes and the moves the thread's drawer offers. */
export const THREAD_MOVES: Readonly<Record<ThreadState, readonly ThreadState[]>> = {
  draft: ['sent', 'resolved'],
  sent: ['awaiting_reply', 'response_received', 'ksd_received', 'resolved'],
  awaiting_reply: ['response_received', 'ksd_received', 'resolved'],
  response_received: ['awaiting_reply', 'ksd_received', 'resolved'],
  ksd_received: ['awaiting_reply', 'resolved'],
  resolved: ['awaiting_reply'],
};

/** A thread or a contact is its owner's alone, or shared with one unit. */
export type CorrespondenceVisibility = 'private' | 'unit';

/** A thread as the threads table holds it. A new thread, a change of state and a thread's detail answer with it. */
export interface ThreadRow {
  id: string; owner_id: string; unit_id: string | null; visibility: CorrespondenceVisibility;
  contact_id: string | null; subject: string; state: ThreadState;
  follow_up_at: string | null; last_message_at: string | null;
  response_at: string | null; ksd_at: string | null; resolved_at: string | null;
  provider: string | null; provider_thread_id: string | null; connector_id: string | null;
  version: number; deleted_at: string | null; created_at: string; updated_at: string;
}

/** A thread on a list: the row, its contact's name where the reader may read the contact, and what it holds. */
export interface ThreadSummary extends ThreadRow {
  contact_name: string | null; contact_organization: string | null;
  /** The thread has a contact this reader may not see (ADR-0035). */
  contact_hidden: boolean;
  message_count: number; linked_items: number;
}

/**
 * The longest each field of a contact may be, a thread's subject, the text of a recorded message, and the address a
 * mailbox is added under: what the server takes and where the forms stop.
 */
export const CONTACT_LIMITS = { name: 200, email: 255, organization: 200, role: 120, phone: 60, notes: 4000 } as const;
export const THREAD_SUBJECT_MAX = 500;
export const MESSAGE_TEXT_MAX = 100_000;
export const MAILBOX_LABEL_MAX = 200;

/** Threads counted for a list's size or its follow-ups due, at most; past this a list says "more than". */
export const THREADS_COUNTED = 1000;

/** The most threads a piece of work's own list holds; past this the answer says how many there are (X-Vantage-Rows). */
export const ITEM_THREADS_SHOWN = 300;

/**
 * One page of the thread list, earliest follow-up first and threads with none last, then the latest changed. `next` asks
 * for the page after it and is null on the last. The first page also says how many threads the list holds with its
 * filters, and how many of those have a follow-up due, each counted up to THREADS_COUNTED (`total_more`, `due_more` past
 * it). `today` is the Unit Instance's day, which a follow-up falls due by.
 */
export interface ThreadPage {
  threads: ThreadSummary[];
  next: string | null;
  total?: number; total_more?: boolean;
  due?: number; due_more?: boolean;
  today: string;
}

export interface ContactRow {
  id: string; owner_id: string; unit_id: string | null; visibility: CorrespondenceVisibility;
  name: string; email: string | null; organization: string | null; role: string | null; phone: string | null; notes: string | null;
  version: number; deleted_at: string | null; created_at: string; updated_at: string;
}

/** A file a saved or synced message carried, described; its content is not kept. */
export interface MessageAttachment { filename: string; contentType: string; sizeBytes: number; sha256: string }

/** A message as the thread_messages table holds it, its address and attachment lists still JSON text. */
export interface ThreadMessageRow {
  id: string; thread_id: string; direction: 'outbound' | 'inbound';
  provider_message_id: string | null; connector_id: string | null; source: 'manual' | 'eml' | 'graph';
  from_name: string | null; from_email: string | null; to_emails: string; cc_emails: string;
  sent_at: string | null; subject: string | null; body_text: string | null; body_html: string | null;
  blocked_remote_images: number; blocked_active_content: number; attachments: string;
  created_by: string | null; created_at: string;
}

/** A message on a thread's detail, its lists read out of their JSON. */
export interface ThreadMessage extends Omit<ThreadMessageRow, 'to_emails' | 'cc_emails' | 'attachments'> {
  to_emails: string[]; cc_emails: string[]; attachments: MessageAttachment[];
}

/** A piece of work a thread is linked to, named only to someone who could open it. */
export interface ThreadLink { id: string; work_item_id: string; created_at: string; reference: string | null; natural_key: string; title: string; state: string }

/**
 * A thread opened: its messages, the work it is about, and its contact under the contact's own rule (ADR-0035).
 * `can_edit` is whether this reader may move the thread, add to it and unlink work from it; the server checks each again.
 */
export interface ThreadDetail { thread: ThreadRow; messages: ThreadMessage[]; links: ThreadLink[]; contact: ContactRow | null; contact_hidden: boolean; can_edit: boolean }

/** How many of the pieces of work asked for were newly linked. */
export interface ThreadLinkResult { linked: number; requested: number }

/** A saved message imported, and the thread it went to. `replayed` is the same message brought in before. */
export interface ImportResult { thread: ThreadRow; message: ThreadMessageRow; created: boolean; replayed: boolean }

/** The Microsoft clouds a mailbox may be in. */
export type Cloud = 'global' | 'usgov' | 'usgovdod';

/** A mailbox connection as its owner sees it: who it signed in as and when, never its tokens. */
export interface ConnectorView {
  id: string; provider: string; cloud: Cloud; cloud_label: string; graph_host: string; authority: string;
  account_label: string; access: string; status: string; scopes: string[];
  last_sync_at: string | null; last_error: string | null; has_delta_cursor: boolean;
  account_address: string | null; authorized_at: string | null; token_expires_at: string | null;
  created_at: string; updated_at: string;
}

/** Whether mailbox sign-in is set up on this instance, and if not, why. */
export type MailboxAvailability = { available: true; reason: null } | { available: false; reason: string };

/** The mailbox connections of the reader, and what a new one may be set up with. */
export interface ConnectorsResponse {
  connectors: ConnectorView[];
  clouds: Array<{ value: string; label: string; graph: string; authority: string }>;
  scopes: string[];
  availability: MailboxAvailability;
}

/** Where a mailbox's sign-in goes and what it asks for. */
export interface AuthorizationPlan {
  cloud: Cloud; cloud_label: string; authorize_url: string; token_url: string; graph_base: string; delta_url: string; scopes: string[]; access: string;
}

export interface ConnectorAuthorization { connector: ConnectorView; plan: AuthorizationPlan; availability: MailboxAvailability }

/** A sign-in started: the Microsoft address to send the browser to, good for this many seconds. */
export interface AuthorizationStart { url: string; expires_in: number }

/** A mailbox disconnected, and where its owner withdraws consent at Microsoft too. */
export interface ConnectorDisconnected { connector: ConnectorView; revoke_consent_at: string }

export interface SyncResult {
  fetched: number;
  stored: number;
  skipped: number;
  threadsCreated: number;
  removed: number;
  deltaStored: boolean;
  pages: number;
}
