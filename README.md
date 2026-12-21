# pi-list-models

[![CI](https://github.com/timlikesai/pi-list-models/actions/workflows/ci.yml/badge.svg)](https://github.com/timlikesai/pi-list-models/actions/workflows/ci.yml)

`list_models` is a pi extension that tells the model which models and providers
this session can actually use — from live session state, without shelling out
to probe the pi CLI or reading config files. It reports auth status per
provider, per-model thinking levels, configured defaults, the current model and
thinking level, and the session's scoped picker set, so subagent spawns can
pass exact `provider`, `model`, and `thinking` values.

## Why

Subagent spawns take `provider`, `model`, and `thinking` separately, but
nothing in the session says which combinations are valid. The same model id
can accept different thinking levels on different providers,
`enabledModels` / `--models` can narrow the picker to a subset, and
pass-through providers can list hundreds of models. `list_models` resolves all
of that from live session state and summarizes large providers to keep output
token-cheap.

## Install

Requires Node.js 22.19 or newer (same as pi).

```bash
pi install npm:pi-list-models
```

Or from git or a local checkout:

```bash
pi install git:github.com/timlikesai/pi-list-models@v0.1.0
pi install ./pi-list-models
```

## Usage

Call `list_models` with no arguments for the full available picture, or before
spawning a subagent with a provider, model, or thinking level other than the
current session's.

| Parameter | Default | Description |
|---|---|---|
| `query` | — | Case-insensitive substring over provider id, model id, and display name. |
| `provider` | — | Exact provider id, e.g. `anthropic`. |
| `availableOnly` | `true` | Only providers with configured auth. Set `false` to list the whole catalogue. |
| `scopedOnly` | `false` | Only the session's scoped picker set (`--models` / `enabledModels`). |
| `refresh` | `false` | Re-check auth and the model catalogue before listing. |

`scopedOnly: true` takes precedence over `availableOnly`.

Output is grouped by provider:

- `*` marks the current model; `[scoped]` marks models in the session's scoped
  picker set. A scoped pattern that pins thinking (for example
  `anthropic/*:high`) is shown as `[scoped, pinned: high]` and in the
  `Scoped picker` header.
- Each model line shows context window, max output, input modalities,
  supported thinking levels, and `(default: …)` when `modelThinkingLevels`
  configures one.
- Providers with more than 20 matching models show counts and up to five
  samples, with scoped and current models first. Narrow with `provider` or
  `query` for full detail.
- The current-model line gives the exact `provider`, model id, and thinking
  level; the footer explains how to pass provider, model id, and thinking to a
  spawn.
- Empty results distinguish missing auth, a filter miss, an empty session
  scope, and unknown providers.

## Notes

- Thinking levels come from pi's `getSupportedThinkingLevels()`, so
  `thinkingLevelMap` rules apply: a level mapped to `null` is hidden, and
  `xhigh`/`max` appear only when mapped.
- The scoped picker set and pinned thinking levels come from `ctx.scopedModels`,
  which pi resolves from `--models` and `enabledModels` using its own pattern
  rules. The extension does not re-parse model patterns.
- Configured defaults come from `modelThinkingLevels` in pi's effective
  settings (`pi.getSettings()`, global and project merged, project values win
  per key). A shown default is what a new session starts with; a subagent
  spawn that omits `thinking` inherits the current session's level.
- The tool never reads credentials. It uses provider auth status only
  (`getProviderAuthStatus`) and reads only `modelThinkingLevels` from effective
  settings.
- No build step and no runtime dependencies: only host-provided
  `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, and `typebox`.

## Development

```bash
npm test              # node --test on core and glue tests; no install needed
npm run check:pack    # verify the npm tarball file whitelist
pi --no-extensions -e . --no-session \
  -p 'Call the list_models tool with no arguments. Reply with only the tool output, verbatim.'
```

The core tests cover pure logic. The glue tests load `extensions/list-models.ts`
and execute its tool against stubbed host modules via Node's
`module.registerHooks`, so they need no pi installation or credentials.
GitHub Actions (`.github/workflows/ci.yml`) runs `npm test` on Node 22.19, 24,
and 26 and verifies the package contents.

## Releasing

This package versions independently of pi (its own semver).
`.github/workflows/release.yml` publishes tag pushes through npm trusted
publishing (OIDC with provenance).

1. Add entries under `## [Unreleased]` in `CHANGELOG.md` as work lands. Released
   sections are immutable.
2. Bump the version without committing or tagging yet, move `## [Unreleased]`
   to `## [x.y.z] - YYYY-MM-DD`, and leave a fresh empty `## [Unreleased]`
   above it:

   ```bash
   npm version patch --no-git-tag-version   # or minor / major
   ```

   Commit both changes and create a signed tag on that commit
   (`git tag -s vX.Y.Z -m "Release X.Y.Z"`; `tag.gpgsign` is enabled globally).
3. Verify: `npm test`, `npm run check:pack`, the `pi -e .` smoke test. CI also
   runs these checks; `prepublishOnly` reruns the tests before publishing.
4. **First publish only:** `npm publish` manually (requires `npm login`; 2FA
   OTP if enabled). npm requires a package to exist before a trusted publisher
   can be configured for it.
5. On npmjs.com, add a Trusted Publisher for this package: GitHub organization
   `timlikesai`, repository `pi-list-models`, workflow filename `release.yml`,
   no environment, with direct `npm publish` allowed. Then pushing a signed
   `vX.Y.Z` tag runs the release workflow: it checks the tag against
   `package.json`, runs tests and package checks, and publishes with OIDC
   provenance. It skips when that version is already on npm, and also skips
   automated publishing before the package exists, so pushing `v0.1.0`
   before the initial manual publish is safe. The workflow can also be
   dispatched manually from a tag. Consider requiring 2FA and disallowing
   tokens in the package's npm publishing settings.
6. Install with `pi install npm:pi-list-models` and remove any hand-placed copy
   (e.g. `~/.pi/agent/extensions/`) to avoid duplicate registration.
