// ---------------------------------------------------------------------------
// Feedback worker for TV Tracker.
//
// TV Tracker is a backend-less PWA, so the Settings → Help "Report a problem" and
// "Request a feature" forms need somewhere to send to. This worker receives a
// small JSON payload from the app and files a GitHub issue — optionally committing
// an attached screenshot into the repo and linking it in the issue body.
//
// The GitHub token lives as a Worker SECRET (`wrangler secret put GITHUB_TOKEN`),
// so it never ships in the static client. Nothing is stored here; there's no KV.
//
// Payload (POST, application/json):
//   { kind: "bug" | "feature", description: string,
//     image?: "data:image/...;base64,..." | null,
//     meta?: { build, url, userAgent, display, lang } }
// Response: { ok: true, url } on success (url = the created issue), else { error }.
// ---------------------------------------------------------------------------

const GH_API = 'https://api.github.com'
const MAX_DESC = 5000
const MAX_IMAGE_BYTES = 3 * 1024 * 1024 // ~3MB decoded; the app downscales first

function corsHeaders(env, origin) {
  const allowed = (env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const ok = origin && (allowed.length === 0 || allowed.includes(origin))
  return {
    'Access-Control-Allow-Origin': ok ? origin : allowed[0] || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  }
}

function json(obj, status, headers) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers },
  })
}

// Call the GitHub REST API with the required headers (UA is mandatory).
function gh(env, path, method, body) {
  return fetch(`${GH_API}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'tvtracker-feedback-worker',
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  })
}

// "data:image/<type>;base64,<data>" → { ext, base64 }, or null if it doesn't match.
function parseDataUrl(s) {
  const m =
    typeof s === 'string' &&
    s.match(/^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/=]+)$/)
  if (!m) return null
  return { ext: m[1] === 'jpeg' ? 'jpg' : m[1], base64: m[2] }
}

export default {
  async fetch(req, env) {
    const cors = corsHeaders(env, req.headers.get('Origin'))
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors })
    if (req.method !== 'POST') return json({ error: 'not found' }, 404, cors)
    if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
      return json({ error: 'worker not configured' }, 500, cors)
    }

    let body
    try {
      body = await req.json()
    } catch {
      return json({ error: 'bad body' }, 400, cors)
    }

    const kind = body?.kind === 'feature' ? 'feature' : body?.kind === 'bug' ? 'bug' : null
    const description = typeof body?.description === 'string' ? body.description.trim() : ''
    if (!kind) return json({ error: 'bad kind' }, 400, cors)
    if (!description) return json({ error: 'empty description' }, 400, cors)
    if (description.length > MAX_DESC) return json({ error: 'description too long' }, 400, cors)

    const meta = body && typeof body.meta === 'object' && body.meta ? body.meta : {}
    const repo = env.GITHUB_REPO

    // Optional screenshot → commit into the repo and link it in the issue body.
    // A failed upload is non-fatal: we still file the issue (just without the shot).
    let imageMd = ''
    const attach = (env.ATTACH_IMAGES ?? 'true') !== 'false'
    const img = attach ? parseDataUrl(body?.image) : null
    if (img) {
      if (img.base64.length * 0.75 > MAX_IMAGE_BYTES) {
        return json({ error: 'image too large' }, 400, cors)
      }
      try {
        const path = `feedback/${kind}-${Date.now()}.${img.ext}`
        const up = await gh(env, `/repos/${repo}/contents/${path}`, 'PUT', {
          message: `feedback: ${kind} screenshot`,
          content: img.base64,
        })
        if (up.ok) {
          const data = await up.json()
          const url = data?.content?.download_url
          if (url) imageMd = `\n\n![screenshot](${url})`
        }
      } catch {
        // ignore — file the issue without the image
      }
    }

    const firstLine = description.split('\n')[0].slice(0, 70)
    const title = `${kind === 'bug' ? 'Bug' : 'Feature'}: ${firstLine}`
    const metaLines = Object.entries(meta)
      .map(([k, v]) => `- **${k}:** ${String(v).slice(0, 500)}`)
      .join('\n')
    const issueBody = `${description}${imageMd}\n\n---\n<sub>Submitted from TV Tracker.</sub>\n${metaLines}`
    const label = kind === 'bug' ? env.BUG_LABEL || 'bug' : env.FEATURE_LABEL || 'enhancement'

    const res = await gh(env, `/repos/${repo}/issues`, 'POST', {
      title,
      body: issueBody,
      labels: label ? [label] : undefined,
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      return json({ error: `GitHub ${res.status}`, detail: detail.slice(0, 300) }, 502, cors)
    }
    const issue = await res.json()
    return json({ ok: true, url: issue.html_url }, 200, cors)
  },
}
