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

Add after the `tailor` command block. Uses a standalone `cmdApplyStandalone`
wrapper that instantiates `createRepositories` once, starts a run record,
reuses `cmdApply` unchanged, and wraps everything in try/catch with
`recordRunFinish`:

```ts
program
  .command('apply')
  .description('Apply to tailored jobs via ATS adapters')
  .option('--dry-run', 'Run in dry-run mode (no real submissions)')
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for apply');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    const dryRun = options.dryRun ?? ctx.preferences.safety.dryRun;
    await cmdApplyStandalone(ctx, dryRun);
  });
```

### `cmdApplyStandalone` wrapper

```ts
async function cmdApplyStandalone(ctx: WorkspaceContext, dryRun: boolean): Promise<void> {
  const repos = createRepositories(ctx.db, ctx.sqlite);
  const runId = await recordRunStart(repos, 'apply', dryRun);
  try {
    const stats = await cmdApply(ctx, { repos, runId, dryRun });
    await recordRunFinish(repos, runId, stats, 0, 0);
    console.log(`\n✅ Apply complete: ${stats.applied} applied${stats.errors ? `, ${stats.errors.length} error(s)` : ''}`);
  } catch (error) {
    const errMsg = error instanceof Error ? error.message : 'Unknown error';
    await recordRunFinish(repos, runId, { errors: [errMsg] }, 0, 0, errMsg);
    console.error(`❌ Apply failed: ${errMsg}`);
    process.exit(1);
  } finally {
    ctx.close();
  }
}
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

### Related fixes

- **`--dry-run` trap**: Removed `default: false` from the `--dry-run` option on
  both `run` and `apply`. Resolution is now `options.dryRun ?? ctx.preferences.safety.dryRun`,
  so `safety.dryRun: true` in `preferences.yaml` is respected when the flag is omitted.
- **`artifactsDir` alignment**: `cmdApply` now uses `job.id` (not `app.id`) for
  the artifacts directory, matching `cmdTailor`. This ensures adapter screenshots
  and the `resumePdfPath` fallback resolve to the same directory as the tailored
  artifacts.
- **`minScore` from preferences**: `cmdTailor` now reads
  `preferences.tracks.us_remote.minScore` (with optional `--min-score` CLI flag
  override) instead of the hardcoded `70`. On re-tailor, artifact columns
  (`resumeTypPath`, `resumePdfPath`, `coverLetterPath`, `factCheckJson`) are
  updated on the existing application row.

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