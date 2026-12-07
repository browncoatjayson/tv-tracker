import { leagueByKey } from '../api/espn'

// ---------------------------------------------------------------------------
// Flavor lines for sports notifications. Two tiers:
//   • TEAM_RALLY — a team's rally cry prefixed to a sport-appropriate line, e.g.
//     "Go Big Red! Nebraska Cornhuskers takes the field soon."
//   • SPORT_LINES — a per-sport fallback (football/basketball/…) for any team
//     without a rally cry, picked from the league's `sport` (see api/espn).
// Keyed off the team name (ESPN's, as stored on sport.teamName) and the league
// key on the tracked item. Extend TEAM_RALLY freely — an unknown team simply
// falls back to its sport's lines.
// ---------------------------------------------------------------------------

// Rally cries by lower-cased full team name (matches sport.teamName from ESPN).
const TEAM_RALLY: Record<string, string> = {
  // College football
  'nebraska cornhuskers': 'Go Big Red!',
  'ohio state buckeyes': 'O-H! I-O!',
  'michigan wolverines': 'Go Blue!',
  'alabama crimson tide': 'Roll Tide!',
  'georgia bulldogs': 'Go Dawgs!',
  'lsu tigers': 'Geaux Tigers!',
  'texas longhorns': "Hook 'em!",
  'oklahoma sooners': 'Boomer Sooner!',
  'notre dame fighting irish': 'Go Irish!',
  'usc trojans': 'Fight On!',
  'penn state nittany lions': 'We Are!',
  'florida gators': 'Go Gators!',
  'auburn tigers': 'War Eagle!',
  'tennessee volunteers': 'Go Vols!',
  'wisconsin badgers': 'On Wisconsin!',
  'oregon ducks': 'Go Ducks!',
  'michigan state spartans': 'Go Green!',
  'iowa hawkeyes': 'Go Hawks!',
  'texas a&m aggies': "Gig 'em!",
  'florida state seminoles': 'Go Noles!',
  // Pro football
  'green bay packers': 'Go Pack Go!',
  'pittsburgh steelers': 'Here we go, Steelers!',
  'dallas cowboys': "How 'bout them Cowboys!",
  'kansas city chiefs': 'Chiefs Kingdom!',
  'philadelphia eagles': 'Fly, Eagles, Fly!',
  'new england patriots': 'Go Pats!',
  'buffalo bills': 'Go Bills!',
  // NBA
  'los angeles lakers': 'Go Lakers!',
  'boston celtics': 'Go Celtics!',
  'golden state warriors': 'Dub Nation!',
  // MLB
  'new york yankees': "Let's go Yankees!",
  'chicago cubs': 'Go Cubs Go!',
  'boston red sox': "Let's go Red Sox!",
  'los angeles dodgers': 'Go Blue!',
}

// Per-sport fallback lines ({title} = team/driver name).
const SPORT_LINES: Record<string, string[]> = {
  football: [
    '{title} takes the field soon.',
    '{title} kicks off shortly.',
    'Game time — {title} is about to play.',
  ],
  basketball: [
    '{title} tips off soon.',
    'Tip-off is coming — {title} is about to play.',
    '{title} hits the court shortly.',
  ],
  baseball: [
    'Play ball — {title} is up soon.',
    'First pitch is coming for {title}.',
    '{title} takes the diamond shortly.',
  ],
  volleyball: [
    "Serve's up — {title} plays soon.",
    '{title} hits the court shortly.',
    '{title} is on soon.',
  ],
  soccer: [
    '{title} takes the pitch soon.',
    'Kickoff is coming for {title}.',
    '{title} plays shortly.',
  ],
  racing: [
    'Start your engines — {title} races soon.',
    '{title} hits the track shortly.',
    'Green flag soon for {title}.',
  ],
  default: ['Game time — {title} is about to play.', '{title} is on soon.'],
}

function hash(s: string): number {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0
  return Math.abs(h)
}

/** A sport-flavored line for a team/game — rally cry when we have one, else a
 *  per-sport line. `seed` (the air time) keeps the choice stable per game. */
export function gameFlavorLine(team: string, leagueKey: string | undefined, seed: string): string {
  const sport = leagueByKey(leagueKey)?.sport ?? 'default'
  const pool = SPORT_LINES[sport] ?? SPORT_LINES.default
  const base = pool[hash(`${team}|${seed}`) % pool.length].replaceAll('{title}', team)
  const rally = TEAM_RALLY[team.trim().toLowerCase()]
  return rally ? `${rally} ${base}` : base
}
