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

## Other commands

```sh
npm test        # Vitest, layer-1 sim/store/orchestrator tests
npm run lint
npm run typecheck
npm run ci       # everything CI runs
```

See `CLAUDE.md` for architecture rules that keep the codebase maintainable.
