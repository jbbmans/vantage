import type { InviteStatus, ResetStatus } from '../../../shared/api/auth';

export type Mode = 'login' | 'mfa' | 'setup' | 'register' | 'forgot' | 'reset' | 'invite' | 'help';

/** A reset or invitation link as looked at: each mode reads the fields its own link sends. */
export type LinkStatus = Partial<ResetStatus> & Partial<Omit<Extract<InviteStatus, { valid: true }>, 'valid' | 'suggested'>> & { valid: boolean };
