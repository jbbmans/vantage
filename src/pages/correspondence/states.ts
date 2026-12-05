import type { Tone } from '@/components/ui/primitives';

export const STATES = ['draft', 'sent', 'awaiting_reply', 'response_received', 'ksd_received', 'resolved'] as const;
export type State = (typeof STATES)[number];

export const STATE_LABEL: Record<State, string> = {
  draft: 'Draft',
  sent: 'Sent',
  awaiting_reply: 'Awaiting reply',
  response_received: 'Response received',
  ksd_received: 'KSD received',
  resolved: 'Resolved',
};
export const STATE_TONE: Record<State, Tone> = {
  draft: 'neutral', sent: 'info', awaiting_reply: 'warn',
  response_received: 'accent', ksd_received: 'good', resolved: 'good',
};
export const STATE_MEANING: Record<State, string> = {
  draft: 'Written, not sent.',
  sent: 'It went out.',
  awaiting_reply: 'Sent, and nothing has come back.',
  response_received: 'Somebody replied. It may not have answered anything.',
  ksd_received: 'The knowledge you asked for arrived.',
  resolved: 'The matter is closed.',
};

/** A thread's contact the reader may not see: it is private or removed, and the thread does not say which (ADR-0035). */
export const CONTACT_HIDDEN = 'Contact not shared with you';

/** A thread row's button, which focus moves to when "Show more" brings it in. */
export const threadRowId = (id: string) => `thread-row-${id}`;
