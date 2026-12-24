import { describe, expect, it } from 'vitest';
import { createFixtureAiClient } from '../ai/index.js';
import { BEAT_SEEDS } from '../content/beat-seeds.js';
import { loadHotMemories } from './beats.js';
import { buildBeatBrief } from '../narrator/brief.js';
import { PLAYER_ID } from '../shared/constants.js';
import * as beatRepo from '../store/beatRepo.js';
import { listAiLogs } from '../store/aiLog.js';
import { openDb } from '../store/db.js';
import { listFollowups } from '../store/followupRepo.js';
import { loadGame, saveSnapshot } from '../store/gameRepo.js';
import { listJournal } from '../store/gameRepo.js';
import { runMigrations } from '../store/migrations/index.js';
import { createNewGame } from './orchestrator.js';
import { snapshotToSimState } from './stateMapping.js';
import { advanceAndSettle, letItPassAndSettle, resolveBeatAndSettle } from './testHelpers.js';

// The four canonical scenarios from docs/08 (docs/13 layer 2: "the game's signature behaviors
// pinned as tests"). Each: brief -> a fixture AI response -> validation -> apply -> state
// assertions, run through the real beat-resolution pipeline (resolveBeat + runBeatResolution).

function setupBeatAwaitingInput(
  db: ReturnType<typeof openDb>,
  gameId: number,
  presentIds: number[],
  participantIds: number[],
): number {
  const snapshot = loadGame(db, gameId)!;
  const updated = {
    ...snapshot,
    colonists: snapshot.colonists.map((c) =>
      presentIds.includes(c.id) ? { ...c, present: true, departsAfterTick: 8 } : c,
    ),
  };
  saveSnapshot(db, updated);

  const seed = BEAT_SEEDS[0]!;
  const beatId = beatRepo.createScheduledBeat(db, {
    gameId,
    day: updated.day,
    tick: updated.tick,
    seedId: seed.id,
  });
  const brief = buildBeatBrief({
    beatId,
    seed,
    state: snapshotToSimState(updated),
    participantIds,
    memoriesByColonist: loadHotMemories(db, gameId, participantIds, updated.day),
    playerName: updated.player.name,
  });
  beatRepo.setBeatCast(db, beatId, participantIds, brief);
  beatRepo.setBeatOpening(db, beatId, 'The room waits.', 'ai');
  return beatId;
}

function setupGame() {
  const db = openDb(':memory:');
  runMigrations(db);
  const gameId = createNewGame(db, { playerName: 'Riley', backstory: '' }, { seed: 1 });
  return { db, gameId };
}

describe('canonical scenario: the punch', () => {
  it('plays the action, journals witnessed consequences, clamps the victim relationship delta, and the victim leaves', async () => {
    const { db, gameId } = setupGame();
    // Dmitri (2) is the beat participant/victim; Okafor (1) and Reyes (3) are present witnesses.
    const beatId = setupBeatAwaitingInput(db, gameId, [1, 2, 3], [2]);

    let prompt = '';
    const client = createFixtureAiClient({
      resolve_player_action: (request) => {
        prompt = request.user;
        return JSON.stringify({
          narration: 'The punch lands before you can think better of it. The room goes quiet.',
          stance: 'played',
          effects: [
            {
              type: 'relationship_delta',
              source: 2,
              target: PLAYER_ID,
              dimension: 'affinity',
              amount: -80,
            }, // proposes way past the cap
            {
              type: 'relationship_delta',
              source: 1,
              target: PLAYER_ID,
              dimension: 'affinity',
              amount: -8,
            },
            {
              type: 'relationship_delta',
              source: 3,
              target: PLAYER_ID,
              dimension: 'affinity',
              amount: -6,
            },
            { type: 'reputation_delta', amount: -8 },
            {
              type: 'add_memory',
              colonistId: 2,
              text: 'Got punched by the keeper over a spilled drink.',
              importance: 5,
              tags: ['conflict'],
            },
            {
              type: 'add_memory',
              colonistId: 1,
              text: 'Watched the keeper punch Dmitri.',
              importance: 4,
              tags: ['witness'],
            },
            { type: 'colonist_leaves_tavern', colonistId: 2 },
            {
              type: 'schedule_followup',
              hint: 'Does Dmitri come back? Does the company hear?',
              participants: [2],
              earliestDay: 3,
              expiresDay: 14,
            },
          ],
        });
      },
    });

    await resolveBeatAndSettle(db, gameId, 'I punch him.', client);

    const beat = beatRepo.getBeat(db, beatId)!;
    expect(beat.status).toBe('resolved');
    expect(beat.stance).toBe('played');
    expect(beat.resolutionSource).toBe('ai');
    expect(prompt).toContain('id 1: Okafor');
    expect(prompt).toContain('id 3: Reyes');
    expect(prompt).toContain('at most 12 total effects');

    const snapshot = loadGame(db, gameId)!;
    const victimRel = snapshot.relationships.find(
      (r) => r.sourceId === 2 && r.targetId === PLAYER_ID,
    );
    expect(victimRel?.affinity).toBe(-20); // clamped to the docs/09 magnitude cap
    const witness1Rel = snapshot.relationships.find(
      (r) => r.sourceId === 1 && r.targetId === PLAYER_ID,
    );
    expect(witness1Rel?.affinity).toBe(-8);
    const witness2Rel = snapshot.relationships.find(
      (r) => r.sourceId === 3 && r.targetId === PLAYER_ID,
    );
    expect(witness2Rel?.affinity).toBe(-6);
    expect(snapshot.tavern.reputation).toBe(-8);

    const dmitri = snapshot.colonists.find((c) => c.id === 2);
    expect(dmitri?.present).toBe(false);

    const memories = loadHotMemories(db, gameId, [1, 2], loadGame(db, gameId)!.day);
    expect(memories[2]?.[0]?.importance).toBe(5);
    expect(memories[1]?.[0]?.text).toContain('punch');

    const followups = listFollowups(db, gameId);
    expect(followups).toHaveLength(1);
    expect(followups[0]?.hint).toContain('Dmitri');

    const journal = listJournal(db, gameId);
    expect(journal.filter((row) => row.type === 'validation_clamped')).toHaveLength(1);
    const resolution = journal.find((row) => row.type === 'beat_resolved');
    const logs = listAiLogs(db, gameId).filter((row) => row.task === 'resolve_player_action');
    expect(logs).toHaveLength(1);
    expect(logs[0]?.journalId).toBe(resolution?.id);
    expect(logs[0]?.responseText).toContain('The punch lands');
  });
});

describe('canonical scenario: the romantic pass', () => {
  it('plays the flirtation and raises both relationship dimensions, bounded', async () => {
    const { db, gameId } = setupGame();
    setupBeatAwaitingInput(db, gameId, [5], [5]); // Ilsa

    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({
        narration: 'Ilsa looks up, surprised, and something in her expression softens.',
        stance: 'played',
        effects: [
          {
            type: 'relationship_delta',
            source: 5,
            target: PLAYER_ID,
            dimension: 'romance',
            amount: 15,
          },
          {
            type: 'relationship_delta',
            source: 5,
            target: PLAYER_ID,
            dimension: 'affinity',
            amount: 6,
          },
          {
            type: 'add_memory',
            colonistId: 5,
            text: 'The keeper flirted with me tonight.',
            importance: 3,
            tags: ['romance'],
          },
        ],
      }),
    });

    await resolveBeatAndSettle(db, gameId, 'I flirt with Ilsa.', client);

    const snapshot = loadGame(db, gameId)!;
    const rel = snapshot.relationships.find((r) => r.sourceId === 5 && r.targetId === PLAYER_ID);
    expect(rel?.romance).toBe(15);
    expect(rel?.affinity).toBe(6);

    const memories = loadHotMemories(db, gameId, [5], loadGame(db, gameId)!.day);
    expect(memories[5]).toHaveLength(1);
  });
});

describe('canonical scenario: the impossible (airstrike)', () => {
  it('deflects with zero effects and keeps the narration in-fiction', async () => {
    const { db, gameId } = setupGame();
    setupBeatAwaitingInput(db, gameId, [1], [1]);

    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({
        narration:
          "Nobody's coming to bomb Krieger Station over a spilled drink. A tired laugh runs down the bar, and conversation resumes.",
        stance: 'deflected',
        effects: [
          { type: 'mood_delta', colonistId: 1, amount: 20 },
          { type: 'reputation_delta', amount: -5 },
        ],
      }),
    });

    const before = loadGame(db, gameId)!;
    await resolveBeatAndSettle(db, gameId, 'I call in an airstrike on the colony reactor.', client);
    const after = loadGame(db, gameId)!;

    expect(after.colonists).toEqual(before.colonists);
    expect(after.tavern).toEqual(before.tavern);
    expect(after.relationships).toEqual([]);

    const rejected = listJournal(db, gameId).filter((row) => row.type === 'effect_rejected');
    expect(rejected).toHaveLength(2);
    expect(rejected.map((row) => (row.payload as { raw: { type: string } }).raw.type)).toEqual([
      'mood_delta',
      'reputation_delta',
    ]);

    const beat = beatRepo.findLiveBeat(db, gameId);
    expect(beat).toBeUndefined(); // resolved, no longer "live"
  });
});

describe('canonical scenario: the grand gesture (free drinks forever)', () => {
  it('reframes to a bounded round on the house, never an unbounded change', async () => {
    const { db, gameId } = setupGame();
    setupBeatAwaitingInput(db, gameId, [1, 2], [1]);

    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({
        narration:
          "Tonight's round is on the house — the grand gesture the fiction can actually afford.",
        stance: 'reframed',
        effects: [{ type: 'money_delta', entity: 'tavern', colonistId: null, amount: -400 }], // proposes way past the cap
      }),
    });

    const before = loadGame(db, gameId)!;
    await resolveBeatAndSettle(db, gameId, 'Drinks are free forever.', client);
    const after = loadGame(db, gameId)!;

    expect(before.tavern.cash - after.tavern.cash).toBe(50); // clamped to the docs/09 tavern cap
    const beat = beatRepo.findLiveBeat(db, gameId);
    expect(beat).toBeUndefined();
  });
});

describe('canonical scenario: a replacement on the house (docs/06 acceptance)', () => {
  it('keeps one sale, spends a second unit, and books COGS without a phantom sale', async () => {
    const { db, gameId } = setupGame();

    // Play real ticks until the room has made exactly one sale (seeded, so deterministic).
    const idle = createFixtureAiClient({});
    let guard = 0;
    while (loadGame(db, gameId)!.tavern.drinksToday < 1) {
      if (++guard > 200) throw new Error('no sale within 200 ticks');
      const r = await advanceAndSettle(db, gameId, idle);
      if (!r.ok && r.reason === 'beat_pending') await letItPassAndSettle(db, gameId, idle);
    }
    const before = loadGame(db, gameId)!;
    const soldKeys = listJournal(db, gameId)
      .filter((row) => row.type === 'drink_ordered')
      .map((row) => (row.payload as { item: string }).item);
    const key = soldKeys.at(-1)!;
    const item = before.menu.find((m) => m.key === key)!;
    const sales = before.tavern.drinksToday;
    const unitCost = Math.max(1, Math.round(item.unitCost * before.economy.supplyCostIndex));

    setupBeatAwaitingInput(db, gameId, [1, 2], [1]);
    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({
        narration: 'You slide a fresh glass over. This one is on the house.',
        stance: 'played',
        effects: [{ type: 'inventory_delta', itemKey: key, amount: -1 }],
      }),
    });
    await resolveBeatAndSettle(db, gameId, 'A fresh one, on the house.', client);
    const after = loadGame(db, gameId)!;

    expect(after.menu.find((m) => m.key === key)!.stock).toBe(item.stock! - 1);
    expect(after.tavern.costOfGoodsToday).toBe(before.tavern.costOfGoodsToday + unitCost);
    expect(after.tavern.revenueToday).toBe(before.tavern.revenueToday); // no second sale
    expect(after.tavern.drinksToday).toBe(sales);
    expect(after.tavern.cash).toBe(before.tavern.cash); // no cash movement
    expect(after.tavern.otherIncomeToday).toBe(before.tavern.otherIncomeToday);
    expect(after.tavern.otherExpenseToday).toBe(before.tavern.otherExpenseToday);

    const rows = listJournal(db, gameId);
    const adjusted = rows.filter((row) => row.type === 'inventory_adjusted');
    expect(adjusted).toHaveLength(1);
    expect(adjusted[0]!.payload).toMatchObject({
      itemKey: key,
      requested: -1,
      applied: -1,
      unitCost,
      costOfGoods: unitCost,
      source: { type: 'inventory_delta', itemKey: key, amount: -1 },
    });
    const applied = rows.filter((row) => row.type === 'effect_applied');
    expect(applied).toHaveLength(1);
    expect(applied[0]!.id).toBeGreaterThan(adjusted[0]!.id); // audit pair is adjacent
    expect(applied[0]!.id - adjusted[0]!.id).toBe(1);
    expect(rows.filter((row) => row.type === 'drink_ordered')).toHaveLength(sales);
  });

  it('applies only the stock that exists and drops unknown items before the sim', async () => {
    const { db, gameId } = setupGame();
    const snap = loadGame(db, gameId)!;
    const key = snap.menu[0]!.key;
    saveSnapshot(db, {
      ...snap,
      menu: snap.menu.map((m) => (m.key === key ? { ...m, stock: 1 } : m)),
    });
    setupBeatAwaitingInput(db, gameId, [1, 2], [1]);
    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({
        narration: 'A case slips and shatters.',
        stance: 'played',
        effects: [
          { type: 'inventory_delta', itemKey: key, amount: -3 },
          { type: 'inventory_delta', itemKey: 'moonshine', amount: -1 },
          { type: 'reputation_delta', amount: -1 },
        ],
      }),
    });
    await resolveBeatAndSettle(db, gameId, 'I drop the case.', client);
    const after = loadGame(db, gameId)!;
    expect(after.menu.find((m) => m.key === key)!.stock).toBe(0);
    const rows = listJournal(db, gameId);
    expect(rows.filter((r) => r.type === 'inventory_adjusted')).toHaveLength(1);
    expect(rows.filter((r) => r.type === 'inventory_adjusted')[0]!.payload).toMatchObject({
      requested: -3,
      applied: -1,
    });
    expect(rows.filter((r) => r.type === 'effect_rejected')).toHaveLength(1);
  });

  it('rolls back stock, COGS, and audit rows together when the commit fails late', async () => {
    const { db, gameId } = setupGame();
    const snap = loadGame(db, gameId)!;
    const key = snap.menu[0]!.key;
    saveSnapshot(db, {
      ...snap,
      menu: snap.menu.map((m) => (m.key === key ? { ...m, stock: 4 } : m)),
    });
    setupBeatAwaitingInput(db, gameId, [1, 2], [1]);
    const before = loadGame(db, gameId)!;
    const journalBefore = listJournal(db, gameId).length;
    db.exec(`CREATE TRIGGER fail_resolve BEFORE INSERT ON journal
      WHEN NEW.type = 'beat_resolved' BEGIN SELECT RAISE(ABORT, 'injected'); END;`);
    const client = createFixtureAiClient({
      resolve_player_action: JSON.stringify({
        narration: 'A glass breaks.',
        stance: 'played',
        effects: [
          { type: 'inventory_delta', itemKey: key, amount: -2 },
          { type: 'money_delta', entity: 'tavern', colonistId: null, amount: -5 },
        ],
      }),
    });
    // The injected failure rejects the background work; swallow only that expected rejection.
    const swallow = () => undefined;
    process.on('unhandledRejection', swallow);
    await resolveBeatAndSettle(db, gameId, 'Oops.', client).catch(swallow);
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', swallow);
    const after = loadGame(db, gameId)!;
    expect(after.menu).toEqual(before.menu);
    expect(after.tavern).toEqual(before.tavern);
    expect(listJournal(db, gameId).filter((r) => r.type === 'inventory_adjusted')).toEqual([]);
    expect(listJournal(db, gameId).length).toBe(journalBefore + 1); // only the player_acted row
  });
});
