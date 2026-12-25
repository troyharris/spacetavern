// Tracks beat work (opening narration or resolution) currently running against a beat id, so a
// poll doesn't double-fire an AI call while one is already in flight (docs/11: narration
// "proceeds async and lands via SSE/poll"). Process-scoped by design: after a real crash/
// restart this is empty, which is exactly right — the startup integrity check (Chunk 5e) relies
// on "nothing in flight" being the signal to retry a beat stuck mid-work.

const inFlightBeatWork = new Map<number, Promise<void>>();
const inFlightSummaryWork = new WeakMap<object, Map<number, Promise<void>>>();

export function isBeatWorkInFlight(beatId: number): boolean {
  return inFlightBeatWork.has(beatId);
}

export function trackBeatWork(beatId: number, work: Promise<void>): void {
  inFlightBeatWork.set(beatId, work);
  void work.finally(() => inFlightBeatWork.delete(beatId));
}

/** Test-only escape hatch: lets a test deterministically await work `advance`/`resolveBeat`/
 * `letItPass` kicked off in the background, instead of racing real timers. */
export function getInFlightWork(beatId: number): Promise<void> | undefined {
  return inFlightBeatWork.get(beatId);
}

/** Test-only: a real process restart has no in-flight beat work; simulates that without exiting. */
export function forgetInFlightBeatWorkForTests(): void {
  inFlightBeatWork.clear();
}

export function getInFlightSummaryWork(db: object, gameId: number): Promise<void> | undefined {
  return inFlightSummaryWork.get(db)?.get(gameId);
}

export function trackSummaryWork(db: object, gameId: number, work: Promise<void>): void {
  let byGame = inFlightSummaryWork.get(db);
  if (!byGame) {
    byGame = new Map();
    inFlightSummaryWork.set(db, byGame);
  }
  byGame.set(gameId, work);
  void work.finally(() => byGame?.delete(gameId));
}

// Cast generation (docs/11): one sequential runner per game; a poll or restart must not start a
// second one while the first is mid-batch.
const inFlightCastWork = new WeakMap<object, Map<number, Promise<void>>>();

export function getInFlightCastWork(db: object, gameId: number): Promise<void> | undefined {
  return inFlightCastWork.get(db)?.get(gameId);
}

export function trackCastWork(db: object, gameId: number, work: Promise<void>): void {
  let byGame = inFlightCastWork.get(db);
  if (!byGame) {
    byGame = new Map();
    inFlightCastWork.set(db, byGame);
  }
  byGame.set(gameId, work);
  void work.finally(() => {
    if (byGame?.get(gameId) === work) byGame.delete(gameId);
  });
}

// Background diary compression (docs/11): one sequential runner per game, never blocking play.
// A new request chains behind the running one, so a row queued while the runner is finishing is
// not stranded.
const inFlightCompressionWork = new WeakMap<object, Map<number, Promise<void>>>();

export function getInFlightCompressionWork(db: object, gameId: number): Promise<void> | undefined {
  return inFlightCompressionWork.get(db)?.get(gameId);
}

export function trackCompressionWork(db: object, gameId: number, work: Promise<void>): void {
  let byGame = inFlightCompressionWork.get(db);
  if (!byGame) {
    byGame = new Map();
    inFlightCompressionWork.set(db, byGame);
  }
  byGame.set(gameId, work);
  void work.finally(() => {
    if (byGame?.get(gameId) === work) byGame.delete(gameId);
  });
}
