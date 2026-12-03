/**
 * Answers several routers send alike. Types only: the server checks what it sends against them and the pages read them.
 */

/** A change that answers only that it was made. */
export interface Ok { ok: true }

/** A change to someone's authority: their sessions end, so they pick it up when they sign in again. */
export interface SessionsRevoked { ok: true; sessionsRevoked: number }
