# Plan: Add CV validation CLI command

## Motivation

The `tailor` command parses `workspaces/<id>/CV.md` via `parseCV()` in `src/core/profile-parser.ts` and validates against `CandidateProfileSchema`. If the CV format is wrong, `tailor` fails with a cryptic Zod error (as just happened). There is no way to validate a CV independently before running tailor.

We need a `jobber validate-cv` (or `jobber cv-check`) command that parses the CV and reports validation errors clearly, so a user or AI can catch format issues before running tailor.

## Acceptance Criteria

- A new `jobber validate-cv` CLI command exists.
- It requires `--workspace <id>`.
- It parses `workspaces/<id>/CV.md` using the existing `parseCV()`.
- On success: prints a summary of the parsed profile (name, contact, experience count, projects count, skills categories).
- On failure: prints each Zod validation error with field path and message (e.g. `contact.email: Invalid email`).
- Exit code 0 on success, non-zero on failure.
- Reuses `parseCV` unchanged — no duplication of parsing logic.

## Design

### Command definition (`src/cli/index.ts`)

Add after the `tailor` command block:

```ts
program
  .command('validate-cv')
  .description('Validate workspace CV.md against the profile parser schema')
  .action(async (options) => {
    if (!program.opts().workspace) {
      console.error('❌ --workspace <id> is required for validate-cv');
      process.exit(1);
    }
    const ctx = createWorkspaceContext(program.opts().workspace);
    try {
      const profile = parseCV(ctx.paths.cvPath);
      console.log(`✅ CV valid: ${profile.contact.fullName}`);
      console.log(`   Experience: ${profile.experience.length} entries`);
      console.log(`   Projects: ${profile.projects.length}`);
      console.log(`   Skills: ${Object.keys(profile.skills).filter(k => profile.skills[k].length > 0).join(', ')}`);
    } catch (error) {
      console.error(`❌ CV invalid: ${error.message}`);
      process.exit(1);
    }
    ctx.close();
  });
```

### CLI docs update (`docs/CLI.md`)

Add a `validate-cv` section under Pipeline Commands:

```
### `validate-cv`

Validates `workspaces/<id>/CV.md` against the profile parser schema used by `tailor`. Use this after creating or editing a CV to catch format issues before running tailor.

```bash
npm run jobber -- --workspace us validate-cv
```

| Option | Description |
|--------|-------------|
| (none) | Requires `--workspace <id>` |
```

### CV format reference

The parser expects `workspaces/<id>/CV.md` in this structure:

```
# Full Name

Headline | Location | Phone | Email

LinkedIn: url | GitHub: url

Citizenship: X | Work Auth: US (1099 / C2C / B2B / EOR / W2) | EU ()

## Summary

Paragraph text.

## Skills

**Languages:** item1, item2
**Frontend:** item1, item2
**Backend:** item1, item2
**Cloud & DevOps:** item1, item2
**Testing:** item1, item2
**Other:** item1, item2

## Experience

### Title | Company (Location)
YYYY – YYYY | Tech1, Tech2, Tech3
- Bullet 1
- Bullet 2

### Title | Company (Location)
YYYY – Present | Tech1, Tech2
- Bullet 1

## Projects

**Project Name**
Description | Tech1, Tech2
https://url.com

## Languages

**English:** Native
```

Key parser constraints:
- Contact line 2 must be pipe-delimited: `Headline | Location | Phone | Email` (4 parts)
- Experience headers must be `### Title | Company (Location)`
- Experience date line must be `YYYY – YYYY | Technologies` (em-dash or hyphen between years, pipe before technologies)
- "Present" for current roles
- Skills categories must match: Languages, Frontend, Backend, Databases, Cloud, Cloud & DevOps, Testing, Architecture, Other
- Projects use `**Name**` then description, optional `| technologies`, optional URL line

### Non-fatal warnings

`validate-cv` emits non-fatal warnings (exit code still 0) for common silent issues:

- Project with empty `technologies` array
- Empty `education` section
- Work authorization text leaked into `citizenship` field (use `|` separator, not `&`)
- Contradictory years of experience between Summary and Experience sections

### Just worked example

Rewrote `workspaces/us/CV.md` to match this format. All 4 experience entries, 5 projects, and all contact info now parse correctly.

## Verification

After implementing:
1. `npm run typecheck` passes
2. `npm run lint` passes on `src/cli/index.ts`
3. `jobber --workspace us validate-cv` returns 0 with the CV summary
4. Intentionally break the CV (remove email, blank location) → returns non-zero with clear field path errors

## Out of scope

- Auto-fixing CV format issues (report only)
- Validating preferences.yaml or other workspace files