# Security

Report a vulnerability privately rather than in a public issue: through the request form at `/login?help=security` on a deployment, to the contact listed in its `/.well-known/security.txt`, or to the repository owner. Include the version (shown at the foot of the public site's `/security` page), steps to reproduce, and impact. The disclosure policy, including safe harbor for good-faith research, is on the public site's `/security` page.

## What the app guarantees

- Private records are private. No role, including a Unit Instance's Unit Managers and Vantage staff, can read another Marine's `private` entries through the API. Only `unit` entries reach leaders, and only inside the unit they were shared with.
- Organizations are kept apart: Vantage staff see inside one only with its owners' time-limited, read-only approval, and organization roles never read records (docs/security.md).
- Opening or listing another person's records is logged with actor, subject, unit, and time, and the log is a hash chain keyed by `VANTAGE_SECRET`. A list read again within five minutes is logged once. A figure or a count shown without the entries behind it is not logged. The Vantage Administrator console verifies the chain.
- Passwords are hashed with PBKDF2-HMAC-SHA256 (older scrypt hashes are replaced at the next sign-in); sessions are stored as digests; TOTP secrets are AES-GCM encrypted at rest; passkeys use WebAuthn with the site's domain as relying party.
- Sensitive changes (email, MFA, passkeys, and everything in the Unit Manager console and the Vantage Administrator console) require re-entering the password within a ten-minute window.
- Sign-in, registration, reset, and MFA are rate limited per IP and per account. A change made with a session requires a client header (CSRF). The sign-in routes, which have no session yet, take a password or a code from a JSON body only.
- The GenAI.mil key stays on the server. AI requests send only the fields the workflow needs and never another Marine's private data.

See `docs/security.md` for the full model and the threat list.
