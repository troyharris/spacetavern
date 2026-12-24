# Space Tavern

A local-first, AI-narrated tavern-keeping sim set on a working-class space colony. The
deterministic simulation is authoritative; the AI narrates and proposes bounded state changes.
The SQLite database is the world — there is no save/load, only continuous persistence.

Full design docs live in [`docs/`](docs/), starting with
[`docs/00-PRODUCT_VISION.md`](docs/00-PRODUCT_VISION.md) and the current build phase in
[`docs/15-IMPLEMENTATION_ROADMAP.md`](docs/15-IMPLEMENTATION_ROADMAP.md).

## Running it

```sh
npm install
npm start
```

This builds the server and UI, then serves the game at `http://localhost:3210`.

## Developing

Run the server and UI dev servers in two terminals:

```sh
npm run dev:server   # http://localhost:3210 (API)
npm run dev:ui        # http://localhost:5173 (proxies /api to the server)
```

Open `http://localhost:5173` while developing.

## AI setup (required)

Space Tavern is a true AI game. The deterministic simulation owns world state, but narrated beats,
player-action resolutions, daily summaries, colonist generation, and diary compression require a configured OpenAI-compatible endpoint.
The server fails clearly at startup when configuration is missing. When upgrading, compare your
`config.json` against `config.example.json`: new phases may add required tasks, and the server will
refuse to start until they are present.

1. Copy `config.example.json` to your data directory's `config.json`:
   - macOS: `~/Library/Application Support/space-tavern/config.json`
   - Linux: `$XDG_DATA_HOME/space-tavern/config.json` (usually `~/.local/share/space-tavern/`)
   - Windows: `%APPDATA%\space-tavern\config.json`
   - Or set `SPACE_TAVERN_CONFIG=/path/to/config.json` to use a path of your choice.
2. For endpoints that require a bearer token, set the API key as the environment variable the
   config names (`OPENAI_API_KEY` by default) before running `npm start`. Bearerless local
   endpoints may omit both key fields.
3. Check [platform.openai.com/docs/models](https://platform.openai.com/docs/models) (or your
   provider's model list) and update the `model` fields if the example names have moved on —
   any OpenAI-compatible endpoint works here (OpenRouter, Ollama, local gateways included), not
   just OpenAI directly.

**Cost:** each evening makes roughly one AI call per narrated beat (2-4 planned per evening at
MVP; the slice fires at most one) plus one for the end-of-day summary — a handful of calls per
evening, not per tick. The default config uses a strong model for beat narration and a cheaper
one for summaries (see `docs/decisions/ADR-0005-model-tiering.md`); remap any task to a cheaper
or local model in `config.json` without touching code.

If AI is unreachable mid-game, the client makes one bounded retry against the same configured
model. After that, no substitute narration or effects are applied: the exact beat, attempted
response, or closed day remains persisted and the UI offers an explicit retry. Fix the endpoint,
key, or model configuration as needed, then retry the preserved work.

## Other commands

```sh
npm test         # network-free Vitest — layers 1-3 (fixture AI, no live model calls)
npm run lint
npm run typecheck
npm run ci        # everything CI runs
npm run evals     # layer 4: live model evals against a real configured endpoint (costs money; not in CI)
npm run harvest -- <ai_log id>   # promote a logged AI response into a fixture for review
```

See `CLAUDE.md` for architecture rules that keep the codebase maintainable.
