// Fetch the ~1000 most popular *still-airing* (Returning Series) TV shows from
// TMDB and write a worklist to scripts/popular-shows.json. This is a worklist for
// authoring catchphrases (Tier 3), NOT bundled into the app. The token is read
// from .env (VITE_TMDB_TOKEN) and never printed.
//
//   node scripts/fetch-popular-shows.mjs [pages]
//
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

function tokenFromEnv() {
  if (process.env.VITE_TMDB_TOKEN) return process.env.VITE_TMDB_TOKEN.trim()
  for (const f of ['.env.local', '.env']) {
    try {
      const txt = readFileSync(join(root, f), 'utf8')
      const m = txt.match(/^\s*VITE_TMDB_TOKEN\s*=\s*(.+)\s*$/m)
      if (m) return m[1].trim().replace(/^["']|["']$/g, '')
    } catch {
      /* next */
    }
  }
  return null
}

const TOKEN = tokenFromEnv()
if (!TOKEN) {
  console.error('No VITE_TMDB_TOKEN found in env or .env — aborting.')
  process.exit(1)
}

const BASE = 'https://api.themoviedb.org/3'
const headers = { Authorization: `Bearer ${TOKEN}`, accept: 'application/json' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function getJson(path) {
  const res = await fetch(`${BASE}${path}`, { headers })
  if (!res.ok) throw new Error(`${path} → ${res.status}`)
  return res.json()
}

const PAGES = Math.max(1, Math.min(500, Number(process.argv[2]) || 50)) // 50 pages × 20 = 1000

async function main() {
  // genre id → name
  const genreList = await getJson('/genre/tv/list?language=en-US')
  const genreName = new Map(genreList.genres.map((g) => [g.id, g.name]))

  const byId = new Map()
  for (let page = 1; page <= PAGES; page++) {
    // with_status=0 → Returning Series (still airing); most popular first.
    const data = await getJson(
      `/discover/tv?include_adult=false&language=en-US&sort_by=popularity.desc&with_status=0&page=${page}`,
    )
    for (const s of data.results ?? []) {
      if (byId.has(s.id)) continue
      byId.set(s.id, {
        itemId: `show:${s.id}`,
        tmdbId: s.id,
        name: s.name,
        genres: (s.genre_ids ?? []).map((id) => genreName.get(id)).filter(Boolean),
        popularity: Math.round(s.popularity),
        firstAir: s.first_air_date || null,
      })
    }
    if (page % 10 === 0) console.log(`  …${byId.size} shows after ${page} pages`)
    await sleep(60) // be polite; TMDB allows ~50 req/s
  }

  const shows = [...byId.values()].slice(0, PAGES * 20)
  const out = join(here, 'popular-shows.json')
  writeFileSync(out, JSON.stringify(shows, null, 2))
  console.log(`Wrote ${shows.length} shows → ${out}`)
}

main().catch((e) => {
  console.error('Failed:', e.message)
  process.exit(1)
})
