// ---------------------------------------------------------------------------
// Flavor text for "airing soon" notifications.
//
// Turns a generic reminder into a show-specific nudge — "Get your gear. NCIS is
// on soon." — with almost no data: the show *title* is the only per-show value,
// slotted into a rotating pool of lines. A line is picked per episode (hashed
// from the air time) so it's varied between shows/episodes yet stable across the
// repeated re-syncs that scheduling does.
//
// Three tiers, most specific wins:
//   3. BESPOKE  — hand-written lines for a specific show (by its TMDB id)
//   2. GENRE    — lines matched to the show's TMDB genres
//   1. GENERIC  — fits anything
// Sports games have their own pool. Every line may contain {title}.
//
// This is all client-side and a few KB — no server, works offline. To grow the
// bespoke set (Tier 3), add entries to BESPOKE keyed by the show's TMDB id (a
// tracked show's id is "show:<tmdbId>", which you can read from its URL).
// ---------------------------------------------------------------------------

import { gameFlavorLine } from './notifySports'
import { GENERATED_BESPOKE } from './notifyBespoke.generated'

export interface FlavorShow {
  /** TrackedItem id, e.g. "show:1396". */
  itemId: string
  title: string
  /** TMDB genre names, e.g. ["Crime", "Drama"]. */
  genres?: string[]
  kind?: 'episode' | 'game'
  /** ESPN league key (games only), for sport-specific flavor. */
  league?: string
}

// Tier 1 — generic, fits any show.
const GENERIC: string[] = [
  'Another episode of {title} starts soon.',
  '{title} is about to start.',
  'Time to settle in — {title} is on soon.',
  'Grab a snack, {title} starts shortly.',
  'Press play soon: {title} is almost on.',
  '{title} is calling. New episode incoming.',
]

// Tier 2 — matched to the show's TMDB genres (tags are lower-cased genre names).
const GENRE: { tags: string[]; lines: string[] }[] = [
  {
    tags: ['crime', 'mystery'],
    lines: [
      'Get your gear. {title} is on soon.',
      'The case reopens — {title} starts soon.',
      'Follow the clues: {title} is almost on.',
    ],
  },
  {
    tags: ['action & adventure', 'action', 'war & politics', 'war'],
    lines: [
      'Gear up — {title} starts soon.',
      'Hold onto something: {title} is about to start.',
    ],
  },
  {
    tags: ['comedy'],
    lines: [
      'Get ready to laugh — {title} is on soon.',
      'Comedy incoming: {title} starts shortly.',
    ],
  },
  {
    tags: ['drama'],
    lines: ['Feelings incoming — {title} starts soon.', 'Settle in for {title}, on soon.'],
  },
  {
    tags: ['sci-fi & fantasy', 'science fiction', 'fantasy'],
    lines: ['Adventure awaits — {title} starts soon.', 'Worlds away: {title} is almost on.'],
  },
  {
    tags: ['horror', 'thriller'],
    lines: ['Keep the lights on — {title} starts soon.', 'Brace yourself: {title} is on soon.'],
  },
  {
    tags: ['animation', 'kids', 'family'],
    lines: ['Toon in — {title} is on soon.', 'Grab the couch: {title} starts shortly.'],
  },
  {
    tags: ['reality', 'talk', 'documentary'],
    lines: ['The latest {title} is almost on.', 'Tune in — {title} starts soon.'],
  },
]

// (Sports flavor lives in notifySports — team rally cries + per-sport fallbacks.)

// Tier 3 — bespoke lines, keyed by TMDB id, using a line the show is known for.
// Keys verified against TMDB (a tracked show's id is "show:<tmdbId>", from its
// URL). A wrong id simply never matches (falls back to genre/generic), so it's
// safe to extend freely. Add entries from scripts/popular-shows.json.
const BESPOKE: Record<string, string[]> = {
  'show:456': ["D'oh! A new Simpsons is on soon."], // The Simpsons
  'show:1434': ['Giggity — Family Guy is on soon.'], // Family Guy
  'show:1433': ['Good morning, USA! American Dad! is on soon.'], // American Dad!
  'show:2710': ["The Gang's back — It's Always Sunny is on soon."], // It's Always Sunny
  'show:4614': ['Gear up — a new NCIS drops soon.'], // NCIS
  'show:1416': ["Scrub in — Grey's Anatomy starts soon."], // Grey's Anatomy
  'show:549': ['Dun dun — Law & Order is on soon.'], // Law & Order
  'show:42009': ['Mind the screen — Black Mirror is on soon.'], // Black Mirror
  'show:2912': ['This is Jeopardy! — a new episode is on soon.'], // Jeopardy!
  'show:1667': ['Live from New York — SNL is on soon!'], // Saturday Night Live
  'show:37854': ['Set sail — One Piece is on soon.'], // One Piece
  'show:30983': ['One truth prevails — Detective Conan is on soon.'], // Detective Conan
  'show:45140': ['Titans, go! Teen Titans Go! is on soon.'], // Teen Titans Go!
  'show:502': ['Sunny days — Sesame Street is on soon.'], // Sesame Street
  // Well-known shows beyond the current airing list (safe regardless of status):
  'show:1396': ['Say my name — Breaking Bad is on soon.'], // Breaking Bad
  'show:60059': ['Better call it — Better Call Saul is on soon.'], // Better Call Saul
  'show:1399': ["Brace yourself — Game of Thrones is on soon."], // Game of Thrones
  'show:66732': ['Head to the Upside Down — Stranger Things is on soon.'], // Stranger Things
  'show:2316': ["That's what she said — The Office is on soon."], // The Office (US)
  'show:1668': ['Could it BE any sooner? Friends is almost on.'], // Friends
  'show:57243': ['Allons-y! Doctor Who starts soon.'], // Doctor Who (2005)
  'show:1418': ['Bazinga — The Big Bang Theory is on soon.'], // The Big Bang Theory
  'show:60625': ['Wubba lubba dub dub — Rick and Morty is on soon.'], // Rick and Morty
  'show:2190': ['Oh my God — South Park is on soon.'], // South Park
  'show:387': ['Are you ready? SpongeBob is on soon.'], // SpongeBob SquarePants
  'show:82856': ['This is the Way — The Mandalorian is on soon.'], // The Mandalorian
  'show:1402': ['Stay alive — The Walking Dead is on soon.'], // The Walking Dead
  'show:117488': ['Buzz, buzz — Yellowjackets is on soon.'], // Yellowjackets
}

/** djb2 string hash → non-negative int, for a stable-but-varied pool pick. */
function hash(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** The applicable text pool for an episode, most specific tier first:
 *  hand-curated bespoke → generated bespoke (the LLM pass) → genre → generic. */
function poolFor(show: FlavorShow): string[] {
  const bespoke = BESPOKE[show.itemId]
  if (bespoke?.length) return bespoke
  const generated = GENERATED_BESPOKE[show.itemId]
  if (generated) return [generated]
  const genres = (show.genres ?? []).map((g) => g.toLowerCase())
  if (genres.length) {
    const lines: string[] = []
    for (const entry of GENRE) {
      if (entry.tags.some((t) => genres.includes(t))) lines.push(...entry.lines)
    }
    if (lines.length) return lines
  }
  return GENERIC
}

/**
 * A flavored, title-filled line for one show or game. `seed` keeps the choice
 * stable per episode/game (pass the air time) so re-scheduling doesn't reshuffle
 * the wording. Games delegate to the sports flavor (rally cries + per-sport).
 */
export function flavorLine(show: FlavorShow, seed: string): string {
  if (show.kind === 'game') return gameFlavorLine(show.title, show.league, seed)
  const pool = poolFor(show)
  const line = pool[hash(`${show.itemId}|${seed}`) % pool.length]
  return line.replaceAll('{title}', show.title)
}
