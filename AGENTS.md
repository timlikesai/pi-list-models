# pi-list-models — agent guidance

A single-tool pi extension: `list_models` reports available models,
providers, thinking levels, defaults, and the session's scoped picker set,
so subagent spawns can pass exact values without probing pi's CLI. No build
step, no runtime dependencies.

## Layout

- `extensions/list-models.ts` — thin pi glue: session/registry access via
  `ctx`, effective settings via `pi.getSettings()`, tool registration. No
  rendering logic here.
- `extensions/list-models-core.ts` — pure logic (filtering,
  thinking-default validation, provider sampling, rendering). No pi imports
  and no I/O; unit-tested.
- `extensions/list-models-core.test.ts` — `node --test` suite for the core.
- `extensions/list-models.test.ts` — glue tests; stubs host packages via
  `node:module` `registerHooks`, so `npm test` needs no install or API keys.
- `scripts/check-pack.mjs` — verifies the npm tarball whitelist
  (`npm run check:pack`).
- `.github/workflows/` — CI (Node matrix + package check) and tag release via
  npm trusted publishing (OIDC); actions are pinned to commit SHAs and kept
  current by Dependabot.
- `package.json` — manifest. `pi.extensions` points at the glue file;
  `files` is an explicit whitelist (tests, scripts, and `.github` are not
  published). `prepublishOnly` runs the tests.

## Conventions

- Host-provided packages only: `@earendil-works/pi-ai`,
  `@earendil-works/pi-coding-agent`, `typebox` (as `peerDependencies: "*"`).
  Never add them to `dependencies`. Runtime dependencies need review first.
- Never read credentials. Auth status only (`getProviderAuthStatus`); never
  call `getApiKeyAndHeaders`/`getProviderAuth`. Use `pi.getSettings()` for
  effective settings and read only `modelThinkingLevels`; do not read
  settings files directly. Use `ctx.scopedModels` for the session scope and
  pinned thinking levels; do not reimplement pi's `--models`/`enabledModels`
  pattern matching.
- Keep tool output token-cheap: compact model lines, provider summaries over
  20 models, scoped/current models prioritized in samples.
- Thinking levels come from `getSupportedThinkingLevels()` in pi-ai.
  Do not reimplement `thinkingLevelMap` rules.
- `promptGuidelines` bullets are appended flat to the system prompt rules;
  each bullet must name `list_models`.
- Erasable TypeScript only (Node type-stripping runs the tests): no enums,
  parameter properties, or other emit-requiring syntax.

## Verify before committing

```bash
npm test
npm run check:pack
pi --no-extensions -e . --no-session \
  -p 'Call the list_models tool with no arguments. Reply with only the tool output, verbatim.'
```

## Commits and releases

- Commits are GPG-signed globally (`gpg.format=openpgp`,
  `commit.gpgsign=true`); tags are signed (`tag.gpgsign=true`).
- Changelog discipline: new entries under `## [Unreleased]`; released
  sections are immutable. Bump with
  `npm version patch|minor|major --no-git-tag-version`, move `[Unreleased]`
  to `## [x.y.z] - YYYY-MM-DD`, leave a fresh empty `## [Unreleased]`, and
  commit both with a signed `vX.Y.Z` tag on that commit.
- This is still the initial release (v0.1.0, not yet published to npm):
  amend the initial commit and re-tag instead of adding new commits
  until the first publish. After publishing, normal commits apply.
- Tests must stay dependency-free and offline: stub host imports in glue
  tests with `registerHooks`; do not add test dependencies.
- Keep workflow actions pinned to full commit SHAs with a version comment,
  permissions least-privilege, and no secrets. Publish through npm trusted
  publishing (OIDC); do not reintroduce long-lived npm tokens.
- npm cannot configure a trusted publisher before a package exists, so the
  first publish is manual; `release.yml` skips versions already on npm and
  skips publishing while the package does not exist yet.
- Repository protections: `main` requires a PR, code-owner approval
  (`.github/CODEOWNERS` = `@timothyeburke`), resolved threads, signed commits,
  and the CI checks (`Node 22.19.0`, `Node 24.x`, `Node 26.x`,
  `Package contents`); `v*` tags are protected; external fork PR workflows
  require approval; Actions allow only SHA-pinned GitHub-owned actions. The
  admin role has ruleset bypass for solo maintenance.
- Never publish (`npm publish`) or push without being asked.
