# Plan: Add standalone `apply` CLI command

## Motivation

The `apply` step currently only exists inside the `run` pipeline
(`sync-mail → discover → score → tailor → apply → stale-check`). There is no
standalone `jobber apply` command. To manually verify the workflow before full
automation, we need to run `apply` independently after `tailor --shortlisted`
produces tailored applications.

## Acceptance Criteria

- A new `jobber apply` CLI command exists.
- It executes the **exact same code and flow** as the `apply` step inside
  `run` (i.e. it reuses `cmdApply`, not a duplicate implementation).
- It requires `--workspace <id>`.
- It supports `--dry-run` (consistent with `run`).
- It selects applications with status `'tailored'`.
- It applies the score gate (`evaluation.score >= autoApplyMinScore`, default 75).
- It applies safety checks (daily caps, company cooldowns).
- It routes to the correct ATS adapter by `atsType`.
- It respects `dryRun` (fills form, captures screenshot, stops before Submit).

## Design

### Command definition (`src/cli/index.ts`)

Add after the `tailor` command block:

```ts
program
  .command('apply')
  .description('Apply to tailored jobs via ATS adapters')
  .option('--dry-run', 'Run in dry-run mode (no real submissions)', false)
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for apply');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    await cmdApply(ctx, {
      repos: createRepositories(ctx.db, ctx.sqlite),
      runId: await recordRunStart(createRepositories(ctx.db, ctx.sqlite), 'apply', options.dryRun ?? ctx.preferences.safety.dryRun),
      dryRun: options.dryRun ?? ctx.preferences.safety.dryRun,
    });
    ctx.close();
  });
```

### Reuse `cmdApply` unchanged

`cmdApply(ctx, runContext)` already:
- Finds applications with `status === 'tailored'`
- Skips if `evaluation.score < autoApplyMinScore`
- Skips if `evaluateSafety` returns not allowed
- Selects adapter by `job.atsType`
- Calls `adapter.apply(applyCtx)` with `dryRun` passthrough
- Records `apply_attempt` events

No refactoring of `cmdApply` is required — the standalone command just needs to
construct the `runContext` (`repos`, `runId`, `dryRun`) that `run` currently
passes to it.

### CLI docs update (`docs/CLI.md`)

Add an `apply` section under Pipeline Commands:

```
### `apply`

Applies to tailored jobs via the appropriate ATS adapter (Greenhouse, Lever,
Ashby, etc.). Respects `autoApplyMinScore` (default 75), daily caps, and
company cooldowns. Supports `--dry-run` (fills form + screenshot, stops before
Submit).

```bash
npm run jobber -- --workspace us apply
npm run jobber -- --workspace us apply --dry-run
```

| Option | Default | Description |
|--------|---------|-------------|
| `--dry-run` | `false` | Force dry-run mode (no real ATS submissions) |
```

### Related change already made

`cmdTailor` now calls `repos.evaluationsRepo.findPassed(70)` instead of
`findPassed()` when `--shortlisted` is used, so only jobs with score >= 70 are
tailored. This means `apply` will only see tailored applications that also
met the score threshold, keeping the pipeline consistent.

## Verification

After implementing:
1. `npm run typecheck` passes
2. `npm run lint` passes on `src/cli/index.ts`
3. `jobber --workspace us apply --dry-run` runs without error
4. `jobber --workspace us apply` (live) attempts submissions respecting safety
   limits

## Out of scope (for now)

- Making `apply` work without a prior `tailor` run (it requires `'tailored'`
  status applications to exist)
- Adding `apply` as a subcommand of `run` (it already is)