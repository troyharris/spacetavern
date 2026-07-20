import { z } from 'zod';

export const gameView = z.object({
  id: z.number().int(),
  name: z.string(),
  day: z.number().int().positive(),
  tick: z.number().int().nonnegative(),
  seed: z.number().int(),
});

export const colonistView = z.object({
  id: z.number().int(),
  name: z.string(),
  present: z.boolean(),
});

export const journalLineView = z.object({
  id: z.number().int(),
  day: z.number().int().positive(),
  tick: z.number().int().nonnegative(),
  type: z.string(),
  text: z.string(),
});

export const getGameResponse = z.object({
  game: gameView,
  colonists: z.array(colonistView),
  journal: z.array(journalLineView),
});

export const advanceResponse = z.object({
  game: gameView,
  colonists: z.array(colonistView),
  journal: z.array(journalLineView),
});

export type GameView = z.infer<typeof gameView>;
export type ColonistView = z.infer<typeof colonistView>;
export type JournalLineView = z.infer<typeof journalLineView>;
export type GetGameResponse = z.infer<typeof getGameResponse>;
export type AdvanceResponse = z.infer<typeof advanceResponse>;
