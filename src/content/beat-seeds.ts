import type { Trait } from './traits.js';

// Authored beat seeds (docs/07 "Seed library", Phase 4 Contract 2): 21 seeds across three
// scheduler classes and three modes. `situation` briefs the AI and ends with the mode's
// instruction (decision seeds pause addressed to the keeper; autonomous seeds play the moment
// through; window seeds stop at the brink). Authored seeds do not contain substitute narration.
// The two system seeds (`colony-news`, `continuing-thread`) are built by the scheduler, not here.

export type SeedClass = 'colonist_player' | 'tavern_decision' | 'colonist_colonist';
export type SeedMode = 'decision' | 'autonomous' | 'window';
export type SeedCast = 'none' | 'single' | 'pair';
/** Pair kinds include the Phase 4 romance kinds (docs/05); the sim type gains them in Step 6. */
export type PairKind = 'neutral' | 'friends' | 'rivals' | 'lovers' | 'partners' | 'estranged';

/** Single-cast hints. The `keeper*` hints read the colonist->player edge; a missing edge counts
 * as affinity 0, romance 0. */
export interface CastingHints {
  traits?: Trait[];
  moodBelow?: number;
  moodAbove?: number;
  minIntoxication?: number;
  cashAtMost?: number;
  keeperAffinityAtLeast?: number;
  keeperAffinityAtMost?: number;
  keeperRomanceAtLeast?: number;
}

/** Evaluated on the two directed edges of an unordered pair; a missing edge counts as affinity 0,
 * romance 0, kind `neutral`. */
export interface PairConditions {
  /** min(aff a->b, aff b->a) <= value */
  lowAffinityAtMost?: number;
  /** min(aff a->b, aff b->a) >= value */
  highAffinityAtLeast?: number;
  /** The pair's kind (from the a->b edge) is in the list. */
  kinds?: PairKind[];
  /** max(romance a->b, romance b->a) >= value */
  romanceAtLeast?: number;
  /** At least one of the pair has one of these traits. */
  traitsAny?: Trait[];
  /** Both colonists have intoxication >= value. */
  minIntoxicationEach?: number;
}

export interface BeatSeed {
  id: string;
  class: SeedClass;
  mode: SeedMode;
  cast: SeedCast;
  /** Single casting only. */
  castingHints: CastingHints;
  /** Required when `cast === 'pair'`. */
  pairConditions?: PairConditions;
  /** Single casting only: true = no fallback to all present colonists when nobody matches. */
  strict: boolean;
  /** `minPresent` defaults to 1. `payday` uses the Day 7, 14, ... rule. */
  requires?: { payday?: true; minDay?: number; minPresent?: number };
  colonyEventBoost?: { eventId: string; factor: number };
  weight: number;
  situation: string;
}

export const BEAT_SEEDS: BeatSeed[] = [
  {
    id: 'confides-in-you',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { traits: ['private', 'melancholy', 'homesick'] },
    strict: false,
    weight: 1,
    situation:
      'A regular who has been nursing one drink for an hour finally sets the glass down and looks at the keeper like they have decided to say something they have been holding back all night. It is not a big confession — a worry, a regret, something small and true — but it costs them something to say it. Write the moment they work up to saying it, and let the beat pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'had-too-many',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { minIntoxication: 3 },
    strict: false,
    weight: 1,
    situation:
      'A colonist several drinks in is getting loud and unsteady — the kind of drunk that could turn funny or turn into a problem depending on what happens next. Others in the room are starting to notice. Write the moment it tips toward needing the keeper to do something, and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'price-complaint',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: {},
    strict: false,
    weight: 1,
    situation:
      "A colonist slaps a hand on the bar, loudly unhappy about tonight's prices, loud enough that others look over. It's not really about the money — it's been a long week on the rock — but it needs an answer. Write the complaint landing, and pause there, addressed to the keeper, awaiting their response.",
  },
  {
    id: 'short-on-scrip',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { cashAtMost: 5 },
    strict: true,
    weight: 1,
    situation:
      'A colonist who has been coming in all week is down to their last few scrip and trying to hide it, turning a glass over, counting under the bar, asking what the cheapest thing on the shelf is without quite asking. Pride and thirst are pulling in opposite directions, and it needs the keeper to say something. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'payday-round',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { traits: ['gregarious', 'generous'] },
    strict: false,
    requires: { payday: true },
    weight: 2,
    situation:
      'It is payday on the rock and a colonist with money in their pocket and a good mood is feeling expansive. They want to buy the room a round, loudly, and they are looking to the keeper to make it happen and maybe to name a price. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'song-from-home',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { traits: ['homesick'] },
    strict: true,
    weight: 1,
    situation:
      'Somebody humming at the end of the bar turns out to be a half-remembered song from back home. A homesick colonist has gone quiet around it and is asking the keeper, a little sheepishly, whether the tavern could put something on, or whether they could sing it themselves. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'warm-regular',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { keeperAffinityAtLeast: 30 },
    strict: true,
    weight: 1,
    situation:
      'A colonist who has come to like the keeper drops onto their usual stool and treats the bar like a living room. They have a small favor or a bit of news to share, the kind of thing you only say to someone you trust, and they are waiting to see how the keeper takes it. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'lingering-look',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { keeperRomanceAtLeast: 10 },
    strict: true,
    weight: 1.5,
    situation:
      "A colonist lingers at the bar after the others have drifted off, finding reasons to stay: one more drink, a question about the shift, a glance held a moment too long. Nothing has been said, but something is plainly being offered, gently, and it is the keeper's move. Write the moment and pause there, addressed to the keeper, awaiting their response.",
  },
  {
    id: 'old-grievance',
    class: 'colonist_player',
    mode: 'decision',
    cast: 'single',
    castingHints: { keeperAffinityAtMost: -30 },
    strict: true,
    weight: 1.5,
    situation:
      'A colonist who has not forgiven the keeper for something comes in anyway and sits where they cannot be ignored. They have been rehearsing what to say. It comes out tight and controlled, and it is clear that how the keeper answers will matter more than what is said. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'health-inspector',
    class: 'tavern_decision',
    mode: 'decision',
    cast: 'none',
    castingHints: {},
    strict: true,
    requires: { minDay: 3 },
    colonyEventBoost: { eventId: 'company-inspection', factor: 3 },
    weight: 1,
    situation:
      'A company inspector with a tablet and a polite smile has come in during the evening rush. They are working down a checklist, glancing at the cooler, the taps, and the register, and they pause at the bar with a question the keeper has to answer, with the room pretending not to listen. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'card-game',
    class: 'tavern_decision',
    mode: 'decision',
    cast: 'pair',
    castingHints: {},
    pairConditions: {},
    strict: true,
    weight: 1,
    situation:
      'Two colonists have set up a card game at the corner table and the stakes have quietly crept up. A small crowd is gathering. They look over to the keeper, wanting the house to host it, to bless it, or to put a stop to it before somebody loses more than they can spare. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'company-rep-cut',
    class: 'tavern_decision',
    mode: 'decision',
    cast: 'none',
    castingHints: {},
    strict: true,
    requires: { minDay: 5 },
    colonyEventBoost: { eventId: 'quota-squeeze', factor: 3 },
    weight: 1,
    situation:
      "A company representative has stopped by with a polite message and a clipboard: a quiet word about the tavern's numbers, a new expectation passed down from above, and an offer or a threat folded inside it. They are waiting for the keeper to decide how to respond. Write the moment and pause there, addressed to the keeper, awaiting their response.",
  },
  {
    id: 'cooler-failure',
    class: 'tavern_decision',
    mode: 'decision',
    cast: 'none',
    castingHints: {},
    strict: true,
    requires: { minDay: 2 },
    weight: 1,
    situation:
      'The cooler behind the bar has started to whine and the temperature readout is climbing. Someone has already noticed. There is a way to save the stock, and a way that costs more, and a way that costs the evening, and the keeper has to pick one. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'lost-comm-unit',
    class: 'tavern_decision',
    mode: 'decision',
    cast: 'none',
    castingHints: {},
    strict: true,
    weight: 1,
    situation:
      'Somebody has left a comm unit on the end of the bar and it keeps lighting up with messages from a name the keeper does not know. The room has noticed. Whoever it belongs to will want it back, and what the keeper does with it is a small test of what kind of place this is. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'shift-boss-noise',
    class: 'tavern_decision',
    mode: 'decision',
    cast: 'none',
    castingHints: {},
    strict: true,
    requires: { minDay: 2 },
    weight: 1,
    situation:
      'A shift boss leans in at the door to say the noise from the tavern has been reaching the bunks and there have been complaints. It is polite, for now. They want to hear what the keeper plans to do about it, and the room is waiting to hear the answer too. Write the moment and pause there, addressed to the keeper, awaiting their response.',
  },
  {
    id: 'argument-flares',
    class: 'colonist_colonist',
    mode: 'window',
    cast: 'pair',
    castingHints: {},
    pairConditions: { lowAffinityAtMost: -15 },
    strict: true,
    weight: 1.5,
    situation:
      'Two colonists who have never gotten along end up at neighboring stools, and an old complaint finally gets said out loud. Voices rise, chairs creak, and the people nearby go quiet. It could go either way, and the keeper is close enough to step in. Write it up to the brink, before anyone has chosen what happens next, and stop there.',
  },
  {
    id: 'quiet-reconciliation',
    class: 'colonist_colonist',
    mode: 'autonomous',
    cast: 'pair',
    castingHints: {},
    pairConditions: { lowAffinityAtMost: -5, kinds: ['neutral', 'estranged'] },
    strict: true,
    weight: 1,
    situation:
      'Two colonists who have been cold to each other end up sharing a table because there is nowhere else to sit. Neither wants to speak first. Something small breaks the ice, a shared complaint, a borrowed lighter, a dry joke, and for a little while they talk like they used to. Play the moment all the way through and let it settle, without waiting on the keeper.',
  },
  {
    id: 'flirtation-across-the-bar',
    class: 'colonist_colonist',
    mode: 'window',
    cast: 'pair',
    castingHints: {},
    pairConditions: {
      traitsAny: ['romantic'],
      highAffinityAtLeast: 10,
      kinds: ['neutral', 'friends'],
    },
    strict: true,
    weight: 1,
    situation:
      'Two colonists who like each other have been trading looks across the bar all evening, and one of them, the romantic one, has finally crossed the room with two drinks. They are standing close, and the next thing either of them says will decide what this is. The room has gone a little quieter. Write it up to the brink, before anyone has chosen what happens next, and stop there.',
  },
  {
    id: 'old-friends-toast',
    class: 'colonist_colonist',
    mode: 'autonomous',
    cast: 'pair',
    castingHints: {},
    pairConditions: { kinds: ['friends', 'lovers', 'partners'] },
    strict: true,
    weight: 1,
    situation:
      'Two colonists who are close raise glasses to nothing in particular, to the rock, to surviving another week, to each other. They trade a story the rest of the room has heard before, and the telling is the point. It is warm and a little ridiculous. Play the moment all the way through and let it settle, without waiting on the keeper.',
  },
  {
    id: 'arm-wrestling',
    class: 'colonist_colonist',
    mode: 'window',
    cast: 'pair',
    castingHints: {},
    pairConditions: { traitsAny: ['gregarious', 'hot_headed'], minIntoxicationEach: 2 },
    strict: true,
    weight: 1,
    situation:
      "Two colonists with a few drinks in them have cleared a spot on the bar and locked hands for an arm-wrestling match. A crowd is forming and bets are being muttered. Neither wants to lose in front of the room, and the tavern's furniture is not rated for this. Write it up to the brink, before anyone has chosen what happens next, and stop there.",
  },
  {
    id: 'rivals-sniping',
    class: 'colonist_colonist',
    mode: 'autonomous',
    cast: 'pair',
    castingHints: {},
    pairConditions: { kinds: ['rivals'] },
    strict: true,
    weight: 1,
    situation:
      "Two colonists who are openly at odds keep finding reasons to cross paths, trading barbed remarks about work, the weather, each other's choice of drink. It is a performance for the room as much as for each other. Play it through to the last word, and who gets it. Play the moment all the way through and let it settle, without waiting on the keeper.",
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
