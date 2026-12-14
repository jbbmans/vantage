# ADR-0072 · TypeScript 7 checks the code; TypeScript 6.0 serves the tools that read it

**Status:** accepted · **Date:** 2026-12-14

## Context

TypeScript 7.0 (July 2026) is the native port of the compiler. It typechecks the four projects here (server, web,
browser tests, film) in about 12 seconds on two cores, where 5.9 took 46. It ships no JavaScript API: Microsoft expects
a new one in 7.1. Five things here read code through that API:

- typescript-eslint, which parses every file for ESLint and accepts `typescript` below 6.1;
- `scripts/any-budget.ts`, `scripts/sql-dialect.ts` and `scripts/wording.ts`, the lint gate's budgets;
- `tests/server/notifications.test.ts`.

Dependabot's update to plain `typescript` 7.0.2 (#125) breaks all five.

## Decision

1. **`typescript` is TypeScript 6.0**, through Microsoft's compatibility package:
   `"typescript": "npm:@typescript/typescript6@^6.0.2"`. Everything that imports `typescript` gets 6.0's API. An
   editor that uses the workspace's TypeScript gets 6.0.
2. **`typescript7` is TypeScript 7.0**: `"typescript7": "npm:typescript@^7.0.2"`. The `typecheck` and `typecheck:film`
   scripts call it by path, `node node_modules/typescript7/bin/tsc`. The compatibility package depends on a real
   TypeScript 6.0, which also ships a `tsc`, and npm links one of the two by install order. So `npx tsc` is 6.0, and
   `npm run typecheck` is 7.0.
3. **Not `@typescript/native`.** That is the name Microsoft's announcement gives the second install. typescript-eslint
   8.75 reserves it, as an optional peer, for a 7.1 build behind its experimental tsgo backend. A 7.0 under that name
   makes npm warn on every install, and once npm swapped it for a 7.1 nightly.
4. **`tsconfig.web.json` has no `baseUrl`.** TypeScript 7 removed it. Its `paths` are written relative to the file
   (`./src/*`, `./shared/*`), which 5.9, 6.0 and 7.0 read the same way. Vite resolves `@` through its own alias.
5. **Every project typechecks under both**, 6.0 and 7.0. CI runs 7.0.

## Consequences

- The typecheck step runs about four times faster.
- A development install carries two compilers. TypeScript 7 with its platform binary is about 31 MB, and 6.0 is about
  24 MB. Production images prune both.
- A Dependabot update that moves `typescript` itself to 7.x is declined until typescript-eslint and the three scripts
  read 7.1's API.
- **Undoing it.** Once they do, `typescript` becomes plain TypeScript 7.1, `typescript7` goes, and the scripts call
  `tsc` again.
