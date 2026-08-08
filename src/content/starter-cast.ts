import type { Trait } from './traits.js';

// Hand-authored slice cast (docs/04, docs/14 Tier 1: "hand-authored cast of ~5"). Ids,
// names, and sociability match the Phase 0 walking-skeleton cast so the golden lineage
// stays traceable; job/traits/backstory/bio_facts are new for the Phase 1 slice. Tensions
// are written in on purpose (a debt, a promotion nobody's forgiven, a homesickness) so the
// Chunk 4 beat seeds have real material to cast against.

export interface ColonistSeed {
  id: number;
  name: string;
  age: number;
  pronouns: string;
  sociability: number;
  job: string;
  wageRate: number;
  traits: Trait[];
  mood: number;
  cash: number;
  backstory: string;
  bioFacts: string[];
}

export const STARTER_CAST: ColonistSeed[] = [
  {
    id: 1,
    name: 'Okafor',
    age: 38,
    pronouns: 'she/her',
    sociability: 90,
    job: 'hauler',
    wageRate: 18,
    traits: ['gregarious', 'generous'],
    mood: 20,
    cash: 45,
    backstory:
      "Okafor signed a five-year hauler contract before she'd ever set foot off Earth, sight " +
      "unseen, because the recruiter's number was the only one that called back. Three years " +
      'into Krieger Station, she runs the loading bay like her own small kingdom — manifests ' +
      'filed on time, crates stacked true, and a standing card game every third night that the ' +
      "company pretends not to know about. She's fronted rent, bail, and bar tabs for half the " +
      'crew at one point or another, and never once brought it up afterward. People trust her ' +
      'with things they would not tell a priest. She likes the tavern loud, the drinks cheap, ' +
      'and the company loyal. She has not been home in three years and has stopped counting the days.',
    bioFacts: [
      'Runs a standing card game in the loading bay every third night.',
      'Has fronted bar tabs and favors for half the crew.',
    ],
  },
  {
    id: 2,
    name: 'Dmitri',
    age: 34,
    pronouns: 'he/him',
    sociability: 70,
    job: 'welder',
    wageRate: 20,
    traits: ['hot_headed', 'private'],
    mood: -10,
    cash: 30,
    backstory:
      'Dmitri came up from Novaya Zemlya mining stock — three generations underground before ' +
      'he ever saw open sky, and he traded that sky for a welding torch on a station with none ' +
      "at all. He's good at his job, better than his temper deserves credit for, and he knows " +
      "it, which makes the temper worse. He lost forty scrip to Okafor's card game two months " +
      'back and has never quite let it go, insisting to anyone who will listen that the deck was ' +
      "marked. He keeps a photo of a kid — nobody's asked whose — folded into his ID case, and " +
      'gets quiet, not mean, when someone spots it. He drinks fast and leaves early most nights.',
    bioFacts: [
      "Insists Okafor's card game was rigged; still owes her forty scrip.",
      'Keeps a photo of a kid in his ID case.',
    ],
  },
  {
    id: 3,
    name: 'Reyes',
    age: 42,
    pronouns: 'she/her',
    sociability: 55,
    job: 'med-tech',
    wageRate: 22,
    traits: ['stoic', 'dry_witted'],
    mood: 5,
    cash: 50,
    backstory:
      'Reyes trained as a trauma surgeon on a world with actual hospitals and ended up patching ' +
      "burns and broken fingers in a mining outpost's med-bay instead, for reasons she does not " +
      "discuss and nobody is rude enough to ask twice about. She's stitched up half the regulars " +
      "at the tavern at one point or another — Dmitri's knuckles more than once — and has a " +
      "bartender's gift for listening without reacting. She comes most nights, drinks slow, and " +
      'watches the room the way she used to watch vitals: for the thing about to go wrong before ' +
      'it does. Dry humor, steady hands, no patience for self-pity, including her own.',
    bioFacts: [
      "Has patched up half the tavern's regulars at the med-bay.",
      'Trained as a trauma surgeon before Krieger Station.',
    ],
  },
  {
    id: 4,
    name: 'Chen',
    age: 29,
    pronouns: 'she/her',
    sociability: 40,
    job: 'admin',
    wageRate: 16,
    traits: ['suspicious', 'private'],
    mood: -5,
    cash: 60,
    backstory:
      "Chen made shift admin four months ago, the youngest to hold the post in the company's " +
      'records for this outpost, and the crew has been finding small ways to remind her she ' +
      'has not earned it since. She has not decided if they are wrong. She checks every ' +
      "manifest twice, every tab three times, and trusts nobody's math but her own — habits " +
      "that keep the colony's books balanced and her evenings mostly solitary. She comes to " +
      'the tavern less for company than to keep an ear on morale, sipping one drink slowly ' +
      'while she reads the room like a ledger. She notices everything. She says less than she notices.',
    bioFacts: [
      "Made shift admin four months ago; the crew hasn't forgiven her.",
      'Checks every manifest and every bar tab twice.',
    ],
  },
  {
    id: 5,
    name: 'Ilsa',
    age: 31,
    pronouns: 'she/her',
    sociability: 25,
    job: 'botanist',
    wageRate: 17,
    traits: ['homesick', 'melancholy'],
    mood: -20,
    cash: 25,
    backstory:
      "Ilsa signed on as the colony's botanist because the posting promised a real greenhouse " +
      'dome, and for the first year it delivered — tomatoes, real dirt, something green under ' +
      "real light. Then the funding for dome maintenance got cut along with half the company's " +
      'other promises, and now she coaxes a single cracked pot of basil along under grow-lamps ' +
      'in a supply closet, which she guards like scripture. She writes her mother letters every ' +
      'week that mostly go unanswered, and has stopped pretending that does not bother her. She ' +
      'comes to the tavern because the alternative is her bunk, and sits at the edges, nursing ' +
      "one drink, listening to other people's louder lives.",
    bioFacts: [
      "Grows the station's only basil in a cracked pot under grow-lamps.",
      'Writes her mother every week; the letters mostly go unanswered.',
    ],
  },
];

// Golden-seed default for new games (matches src/sim/golden/evening-seed-1.json).
export const DEFAULT_SEED = 1;
