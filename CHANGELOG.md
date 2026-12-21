# Changelog

## [Unreleased]

## [0.1.0] - 2026-12-20

- Initial release.
- `list_models` tool: available (auth-filtered) or full model catalogue,
  grouped by provider, with auth status, context/max output, input
  modalities, supported thinking levels, and per-model configured defaults.
- Current model (`*`) and session-scoped picker models (`[scoped]`) are
  marked; scoped thinking pins are shown.
- `query`, `provider`, `availableOnly`, `scopedOnly`, and `refresh`
  parameters; providers with more than 20 matching models are summarized
  with scoped/current models prioritized in the five-model sample.
- Thinking levels use pi's `getSupportedThinkingLevels()`; defaults come
  from effective settings; scoped state uses pi's resolved session set.
- Pure logic split into `extensions/list-models-core.ts` with a
  `node --test` suite; the extension file is thin pi glue.
- Expanded coverage: malformed settings, provider/query filters,
  scoped-only and empty states, provider sampling boundaries, refresh notes
  and thrown refresh errors, and the registered tool's schema/execute path
  against stubbed host modules.
- Add GitHub Actions CI on Node 22.19, 24, and 26 with npm package-content
  verification; signed-tag releases use npm trusted publishing (OIDC with
  provenance); Dependabot keeps pinned actions current.
