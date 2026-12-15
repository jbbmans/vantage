# ADR-0076 · Demonstration instances, and adding people to one in a single step

**Status:** accepted · **Date:** 2026-12-14 · **Builds on:** [ADR-0006](0006-centralized-tenancy-and-authority.md)
(Unit Instances as tenants), [ADR-0010](0010-vantage-administrator-and-unit-manager.md) (the two consoles and their
roles), [ADR-0013](0013-security-audit-least-privilege.md) (least privilege and the trail)

## Context

The redesign specification's part 2 asks for a demonstration that people outside the operational units can be given:
realistic invented data, every feature of the roles they demonstrate, nothing real reachable by address, API or id,
access that an administrator gives, ends and dates, temporary credentials, a way back to the starting data, and activity
seen as counts. The plan left one question open: whether the demonstration runs beside the service or as a deployment
of its own.

The decision, from the product owner: the demonstration is a copy of what a normal Unit Instance is, not related to
any other, and the people who see it keep ordinary accounts. A Vantage Administrator adds them under the demonstration
instance. Making their accounts should take one step, not a roster file.

The public synthetic demo (`VANTAGE_ACCESS_MODE=demo`, its own database, personas and no sign-in) stays as it is for
anyone who only wants to look around.

## Decision

### 1. A demonstration instance is a Unit Instance

A Vantage Administrator (`platform.orgs`) makes one from the console's **Demonstration** page. It is created like any
Unit Instance (`createOrganization`), so the wall between Unit Instances (ADR-0006: scope checks on every route and the
database's boundary triggers) is what keeps it apart from every other, and keeps every other apart from it. Its data is
the public demo's: the same six invented people and their work, open balances, records and duty, seeded in its top unit
(`seedDemoSection`, shared with the public demo). `demo_instances` (migration 053) marks it; `demo_people` names its
invented people, who never sign in (a password nobody can type), and the people added to it.

### 2. Adding people is one form

**Add people** takes a name and an email for each person (and a rank, if wanted), the access and how many days:

- **Lead Unit Manager and unit leader** (the default): the Unit Manager console of the demonstration, and its work and
  records as the leader of its top unit sees them.
- **Lead Unit Manager**, **Unit leader**, or **Member** (a Marine of the unit).

For each person, an ordinary account: made now with a temporary passphrase, shown once on the page with a Copy button
and changed at first sign-in, or, when the email already has an account, that account as it is (it is told, and keeps
its own password). Then a membership of the demonstration's top unit, and the Unit Instance role and the unit role the
access names, both ending on the date. Up to 25 people at once; nothing is written unless the whole form is accepted.

The rule that keeps a role that reads records from an account its granter made until that account has signed in as its
own (ADR-0013) is not applied here, and only here: every record the role reads is invented, and the instance holds
nothing else. Adding is refused for any Unit Instance that is not a live demonstration (404).

### 3. Ending, dates and a fresh copy

- **End access** removes the person from the demonstration now, with its roles; their account stays theirs.
- **On its date**, the expiry sweep does the same (`demo_access_expired`), beside the Unit Instance and unit roles it
  already ends.
- **Fresh copy** starts the demonstration again from its invented data: a new instance with the same name, the same
  people with the same access and dates, and the old instance archived with everything done in it. Nothing is deleted:
  the service's audit trail is append-only, so a reset that removed rows (as the public demo's database may) is not an
  option here.

### 4. Activity, counts only

The page shows the last 14 days: actions taken in the instance and sign-ins of the people added to it. Counts, never
what anyone wrote.

### 5. In the trail

`demo_instance_created`, `demo_instance_refreshed`, `demo_person_added`, `demo_access_ended` and `demo_access_expired`,
all in the enterprise trail and naming the instance. A temporary password is in no entry.

## Consequences

- A demonstration needs no deployment of its own and no hosting decision. On a service that must hold no invented data
  at all, the operator does not make one.
- The specification's Vantage Administrator demonstration is not part of this: a person added to a demonstration holds
  no platform role, and the service's own console stays the service's. Showing the Vantage Administrator console's pages
  over invented data is a later step.
- The invented people are accounts in the service's database, never signed in, named in `demo_people`.
- **Who is offered which (decided 2026-12-15, the product owner).** People outside the organization are offered the
  synthetic demonstration site (`VANTAGE_ACCESS_MODE=demo`), which has a database of its own and no accounts; a
  demonstration instance is for people within it. The Demonstration page and the manual's chapter on the demonstration
  environment say so.
