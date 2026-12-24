import type { CastRoster } from '../sim/cast.js';
import { TRAITS } from './traits.js';

// Roster data for archetype rolling (docs/04, Phase 3 Contract 1). The sim never imports content,
// so this is passed into `rollCastArchetypes`. Hints are seeds of tension for the AI to flesh out
// into a colonist; they are not shown to the player verbatim.

export const CAST_ROSTER: CastRoster = {
  jobs: [
    { job: 'hauler', count: 5, wageMin: 16, wageMax: 19 },
    { job: 'welder', count: 3, wageMin: 19, wageMax: 22 },
    { job: 'driller', count: 3, wageMin: 18, wageMax: 21 },
    { job: 'mechanic', count: 3, wageMin: 19, wageMax: 22 },
    { job: 'geologist', count: 3, wageMin: 21, wageMax: 24 },
    { job: 'med-tech', count: 2, wageMin: 21, wageMax: 24 },
    { job: 'comms', count: 2, wageMin: 17, wageMax: 20 },
    { job: 'admin', count: 2, wageMin: 16, wageMax: 19 },
    { job: 'botanist', count: 2, wageMin: 16, wageMax: 19 },
  ],
  traits: TRAITS,
  conflictingTraitPairs: [
    ['gregarious', 'private'],
    ['stoic', 'hot_headed'],
  ],
  hints: [
    'sends most of their pay home',
    'on a second contract after a divorce',
    'owes a debt to someone on the station',
    'came out here to outrun a bad reputation',
    'is quietly saving to buy out their contract',
    'was passed over for a promotion and has not forgiven it',
    'writes long letters nobody answers',
    'is the unofficial peacemaker of their shift',
    'keeps a small illegal still in a maintenance closet',
    'lost a crewmate in an accident and does not talk about it',
    'is a former colony-ship child who never knew Earth',
    'gambles small sums on everything',
    'is trying to quit drinking and failing politely',
    'has a talent for repairing things that are not theirs to repair',
    'falsified a certification to get the posting',
    'is the best-liked person on the station and lonely anyway',
    'carries a grudge against the company over a denied transfer',
    'is raising a younger sibling by remote schooling',
    'collects scrap and old-world trinkets',
    'is secretly applying for a posting on another station',
    'tells wildly exaggerated stories about the last colony',
    'blames themselves for a failed project',
    'is fiercely proud of their shift record',
    'sleeps badly and wanders the corridors at odd hours',
    'is unusually devout in a station of skeptics',
    'speaks little and notices everything',
    'is waiting on a letter that determines their future',
    'feuds amiably with their shift supervisor',
    'once refused an order and has been watched since',
    'organizes the colony card nights and keeps the pot',
    'is recovering from a long illness and hiding how tired they are',
    'left a family on Earth and calls them every rest-day',
  ],
};
