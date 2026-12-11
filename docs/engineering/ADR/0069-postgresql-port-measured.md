# ADR-0069 · The PostgreSQL port begins: what stands in the way, counted, and a budget that only falls

**Status:** accepted · **Date:** 2026-12-11 · **Builds on:** [ADR-0003](0003-postgresql-migration-path.md) (PostgreSQL in
stages)

## Context

ADR-0003 set PostgreSQL as the production database and the stages to reach it. None had started, and the plan described
the work from memory: "roughly 40 modules and a few hundred statements". Meanwhile the server kept growing in SQLite's
dialect, since nothing said when a statement was one PostgreSQL would refuse. Whether MCEN will require PostgreSQL is
still open (infrastructure question I-04); the owner chose to begin regardless.

## Decision

1. **The distance is measured by a script, not estimated.** `scripts/sql-dialect.ts` reads the SQL in the server's
   string and template literals (through the TypeScript syntax tree, so prose does not count) and `schema.sql`, and
   counts each construct PostgreSQL does not take as written, with what PostgreSQL has in its place. It also counts the
   calls made on the SQLite driver that a PostgreSQL driver has no like for. The migrations and backfills are SQLite's
   own history, which a PostgreSQL database never runs, and are left out.
2. **The count is a budget, and `npm run lint` holds it.** `scripts/sql-dialect-budget.json` records today's count of
   each kind. A change that adds a SQLite-only construct fails lint and says what PostgreSQL has instead; the port
   lowers the budget kind by kind (`--update`), as the `any` budget is lowered.
3. **This stage changes no query.** It is the measure and the gate. The first statements move in the next stage.

## What was counted (2026-12-11)

The server prepares 1,545 statements, runs 57 scripts and opens 144 transactions. In them are 443 SQLite-only
constructs of 21 kinds:

| Count | Construct | In PostgreSQL |
|---|---|---|
| 159 | `json_each()` | `= ANY(array)` or `json_array_elements_text()` |
| 48 | `COLLATE NOCASE` | `lower()`, `ILIKE` or `citext` |
| 42 | driver `.pragma()` | settings, or nothing |
| 41 | `RAISE()` in a trigger | a PL/pgSQL trigger function |
| 26 | `rowid` | an identity column |
| 24 | `LIKE` (SQLite ignores case, PostgreSQL does not) | `ILIKE` where the match ignores case |
| 23 | `GLOB` | a regular expression |
| 20 | `INSERT OR IGNORE`, `REPLACE INTO` | `ON CONFLICT` |
| 12 | `json_extract()` | `->`, `->>` |
| 12 | `sqlite_master` | `information_schema` |
| 11 | `PRAGMA` in SQL | `information_schema`, settings |
| 25 | ten smaller kinds (`json_object()`, `group_concat()`, `instr()`, `AUTOINCREMENT`, `VACUUM`, driver `.backup()`, `.pluck()` and the rest) | see the script |

Three things the numbers show:

- **One idiom is a third of the work.** 151 of the 159 `json_each()` uses are the same words, a list bound as a JSON
  array: `x IN (SELECT value FROM json_each(?))`. One helper that writes that test for the engine in use removes them.
- **Dates are already portable.** There is no `datetime()`, `strftime()` or `julianday()` to move: times are worked out
  in code and bound as text.
- **The driver is the larger seam.** Typing the database as the four calls every engine has (`prepare`, `exec`,
  `transaction`, `close`) leaves 350 type errors: 75 direct uses of SQLite-only driver features (`pragma` 45, `pluck`
  13, the file's `name` 12, `inTransaction` 4, `iterate` 1) and the rest places typed against the driver itself. Nearly
  all the direct uses are in the modules that are SQLite's by nature: opening the file, its upkeep, its backups and
  its size.

## The order of work this suggests

ADR-0003's stages stand. Within them:

1. The list idiom behind one helper (151 constructs), `INSERT OR IGNORE` as `ON CONFLICT DO NOTHING` where only a
   unique key is meant (20), and the three aggregate and string functions: all valid on both engines, each provable on
   SQLite by the suite as it stands.
2. The database typed as Vantage's own interface, with SQLite's file operations (upkeep, backup, size, the writer
   lease) behind one named module, so what a PostgreSQL deployment has to provide in their place is a list.
3. The schema for PostgreSQL: the 41 trigger bodies as PL/pgSQL, `GLOB` checks as regular expressions, identity
   columns for the 26 `rowid` uses, and case-insensitive matching decided column by column (48 `COLLATE NOCASE`, 24
   `LIKE`).
4. The PostgreSQL adapter and the suite on both engines in CI, as ADR-0003 stages 3 and 4 say.

## One decision still to make

ADR-0003 names a narrow asynchronous interface, moved onto module by module. Every one of the 1,545 statements is
called synchronously today, inside 144 synchronous transactions, so that stage rewrites nearly every service. The
alternative is to keep the calls synchronous and put the PostgreSQL connection behind a worker that the main thread
waits on: no service changes, and several server processes can then share one database, at the cost of a blocked
event loop for the length of each query (as with SQLite today, plus the network). It is not decided here. It is decided
with a measurement, at step 2 above, before any service is rewritten.

## Consequences

- A pull request that adds SQLite-only SQL fails lint until the statement is written for both engines or the budget is
  raised on purpose, in the same change, where a reviewer sees it.
- Nothing runs on PostgreSQL yet, and nothing here says it does. `MIGRATION_PLAN.md` tracks the stages.
