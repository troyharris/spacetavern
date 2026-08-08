// Curated, fixed trait list (docs/04): "the AI may not invent traits." Casting and prompt
// assembly (Chunk 4) reference this list; validation never accepts a trait outside it.
export const TRAITS = [
  'hot_headed',
  'melancholy',
  'gregarious',
  'private',
  'romantic',
  'stoic',
  'generous',
  'suspicious',
  'homesick',
  'dry_witted',
] as const;

export type Trait = (typeof TRAITS)[number];
