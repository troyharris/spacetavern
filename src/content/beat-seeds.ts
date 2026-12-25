import type { Trait } from './traits.js';

// Authored colonist<->player decision-beat seeds (docs/07, docs/14 Tier 1: "one narrated
// colonist<->player decision beat per evening (authored seeds)"). Three seeds at slice —
// enough for casting variety without pretending toward the ~20-seed MVP library (docs/07).
// `situation` briefs the AI; authored seeds do not contain substitute narration.

export interface CastingHints {
  traits?: Trait[];
  moodBelow?: number;
  moodAbove?: number;
  minIntoxication?: number;
}

export interface BeatSeed {
  id: string;
  class: 'colonist_player';
  castingHints: CastingHints;
  situation: string;
}

export const BEAT_SEEDS: BeatSeed[] = [
  {
    id: 'confides-in-you',
    class: 'colonist_player',
    castingHints: { traits: ['private', 'melancholy', 'homesick'] },
    situation:
      'A regular who has been nursing one drink for an hour finally sets the glass down and looks at the keeper like they have decided to say something they have been holding back all night. It is not a big confession — a worry, a regret, something small and true — but it costs them something to say it. Write the moment they work up to saying it, and let the beat pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'had-too-many',
    class: 'colonist_player',
    castingHints: { minIntoxication: 3 },
    situation:
      'A colonist several drinks in is getting loud and unsteady — the kind of drunk that could turn funny or turn into a problem depending on what happens next. Others in the room are starting to notice. Write the moment it tips toward needing the keeper to do something, and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'price-complaint',
    class: 'colonist_player',
    castingHints: {},
    situation:
      "A colonist slaps a hand on the bar, loudly unhappy about tonight's prices, loud enough that others look over. It's not really about the money — it's been a long week on the rock — but it needs an answer. Write the complaint landing, and pause there, addressed to the keeper, awaiting their response.",
  },
];

/** The brief seed for an unprompted player action (docs/08). Not in `BEAT_SEEDS`: the scheduler
 * never casts it, and spotlight history ignores it. */
export const UNPROMPTED_SEED_ID = 'unprompted';
export const UNPROMPTED_SEED: { id: string; class: 'unprompted'; situation: string } = {
  id: UNPROMPTED_SEED_ID,
  class: 'unprompted',
  situation: 'The keeper does something unprompted while the room carries on.',
};
