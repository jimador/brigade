# TypeScript station

Guidance for the Planner, read with `brigade-config station guidance typescript`. Quote the
parts an item needs into its packet; cooks see only the packet.

This station only adds to code. Every code rule, tier row and handoff step still applies.

## Verify

- The package manager follows the lockfile: `bun` when the repo has `bun.lock` or
  `bun.lockb`, `npm` otherwise. The gate runs `tsc --noEmit` through `bunx` or `npx`, then
  the repo's own test script (`bun run test` or `npm test`). Paste the same commands into each
  packet's Verify step.
- A repo on pnpm or yarn sets its own gate in its config; the station does not guess.
- A narrowed run, such as one test file or `-t <name>`, proves one file or test, not the suite.
  Record it as targeted and still run the full gate before handoff.
- Evidence is the type check's own output (no errors, or the error list) and the test runner's
  summary line (passed, failed and skipped counts), pasted from the real run.

## Packets

- Paste the real types a change must fit: the interface or type alias, the function signature
  with its generics, and the module path it is imported from.
- A change to `package.json` dependencies, the lockfile or `tsconfig.json` is its own item,
  flagged heavy, because every file typechecks against it.
- Tests go where the repo keeps them (`*.test.ts` beside the module, or a `test/` folder),
  with the runner the repo already uses. Never mark a failing test skip or only to get a green
  run.
- Keep the type check clean for the touched files; never add `any`, `@ts-ignore` or
  `@ts-expect-error` to pass it.

## Cooks

- Run tools through the repo's package manager, so the locked versions are the ones tested.
- Never install a new package; a missing package is a dependency item, reported BLOCKED.
