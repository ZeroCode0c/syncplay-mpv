# Contributing

## Setup

Requirements: Node.js 24, npm, mpv and ffmpeg (for the integration test and for real use).

```sh
npm ci
make check        # typecheck + unit tests (what CI runs)
make it           # also runs the integration test with a real mpv and ffmpeg
make build        # bundles dist/syncplay-mpv.mjs (needs the shared core, see below)
```

### The shared core

The sync logic (`HybridSyncSession`, `FetchTransport`, invites, SPQH1, SPFP1) is not in this repo:
it lives in the Hybrid SyncPlay fork of jellyfin-web under `src/plugins/syncPlay/shared/` and is
bundled in through the `@syncplay/shared` esbuild alias. By default the build looks for a
`jellyfin-web` checkout next to this repo; point `SYNCPLAY_SHARED_DIR` elsewhere if needed:

```sh
SYNCPLAY_SHARED_DIR=/path/to/jellyfin-web/src/plugins/syncPlay/shared npm run build
```

Only `src/core.ts` imports the shared core at runtime. Everything else receives it through the
`SharedCore` interface, so tests use fakes and never need jellyfin-web. Use `import type` for shared
types: the tests run TypeScript directly with Node's type stripping, which cannot resolve the alias.
For the same reason, avoid TypeScript-only runtime syntax (enums, parameter properties, namespaces).

When the shared core is missing, `tsc` falls back to the declarations in `src/shared-api.d.ts`;
when it exists, the real code is type-checked instead. Keep that file in sync with the core API.

## Tests

- Tests live in `test/*.test.ts` and use `node:test`.
- When fixing a bug, first add a test that reproduces it.
- The integration test (`test/integration.test.ts`) only runs with `SYNCPLAY_MPV_IT=1`.

## Translations

Catalogs are `i18n/<code>.json`: flat dotted keys, `{name}` variables, `_meta.name` with the
language's own name. English is the base and fallback. To add a language:

1. Copy `i18n/en.json` to `i18n/<code>.json` and translate every value (keep the `{variables}`).
2. Import it in `src/i18n.ts` and add it to `catalogs`.
3. Run `npm test`: a test checks that all catalogs have the same keys and variables, and that every
   key used in the code exists.

Machine output (`list` rows, the invite link on stdout, logs) stays in English.

## Changes

- Conventional Commits in English (`feat:`, `fix:`, `docs:`, `test:`, `ci:`).
- Update `CHANGELOG.md` under `[Unreleased]`.
- Keep the English and Spanish READMEs in sync.
