import { z } from 'zod';

export const gameCreatedPayload = z.object({
  type: z.literal('game_created'),
  seed: z.number().int(),
  name: z.string(),
});

export const tickAdvancedPayload = z.object({
  type: z.literal('tick_advanced'),
  day: z.number().int().positive(),
  tick: z.number().int().nonnegative(),
  rngPositions: z.record(z.string(), z.number().int().nonnegative()),
});

export const colonistArrivedPayload = z.object({
  type: z.literal('colonist_arrived'),
  colonistId: z.number().int(),
  name: z.string(),
});

export const colonistDepartedPayload = z.object({
  type: z.literal('colonist_departed'),
  colonistId: z.number().int(),
  name: z.string(),
});

export const journalPayload = z.discriminatedUnion('type', [
  gameCreatedPayload,
  tickAdvancedPayload,
  colonistArrivedPayload,
  colonistDepartedPayload,
]);

export type JournalPayload = z.infer<typeof journalPayload>;
export type GameCreatedPayload = z.infer<typeof gameCreatedPayload>;
export type TickAdvancedPayload = z.infer<typeof tickAdvancedPayload>;
export type ColonistArrivedPayload = z.infer<typeof colonistArrivedPayload>;
export type ColonistDepartedPayload = z.infer<typeof colonistDepartedPayload>;
