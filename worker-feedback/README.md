# tvtracker-feedback worker

Receives **Report a problem** / **Request a feature** submissions from the app
(Settings → About → the lightbulb Help menu) and files a **GitHub issue**. TV
Tracker is a backend-less PWA, so this little worker is what turns in-app feedback
into something you can track. The GitHub token lives as a Worker secret, so it
never ships in the static client.

## What it does

The app POSTs JSON:

```json
{
  "kind": "bug",
  "description": "…what the user typed…",
  "image": "data:image/jpeg;base64,…",   // optional screenshot, already downscaled
  "meta": { "build": "…", "url": "…", "userAgent": "…", "display": "standalone", "lang": "en-US" }
}
```

The worker:

1. Validates the payload (kind, non-empty description, size caps).
2. If a screenshot is present and `ATTACH_IMAGES` is on, commits it to the repo
   under `feedback/<kind>-<timestamp>.jpg` and links it in the issue body.
3. Creates an issue titled `Bug: …` / `Feature: …`, with the description, the
   screenshot link, and the `meta` as a details block, labelled `bug` /
   `enhancement`.
4. Returns `{ ok: true, url }` — the created issue — which the form shows as a
   "Tracked here" link.

## Setup

```bash
cd worker-feedback

# 1. Point it at your repo: edit GITHUB_REPO in wrangler.toml ("owner/repo").

# 2. Create a fine-grained Personal Access Token (github.com → Settings →
#    Developer settings → Fine-grained tokens), scoped to that ONE repo:
#      Issues:   Read and write        (always)
#      Contents: Read and write        (only if ATTACH_IMAGES stays "true")
#    Then store it as a secret:
wrangler secret put GITHUB_TOKEN

# 3. Deploy
wrangler deploy
```

Then point the app at it: set **`VITE_SUPPORT_ENDPOINT`** (repo build secret + your
local `.env`) to the deployed worker URL, e.g.
`https://tvtracker-feedback.<subdomain>.workers.dev`. Leave it unset and the forms
fall back to opening a pre-filled email instead (no attachment).

Optionally set **`VITE_SUPPORT_EMAIL`** to override the "Contact support" address
and the email fallback (defaults to the project's support address).

## Screenshots: public vs private repo

`ATTACH_IMAGES` commits the screenshot into the repo and embeds its raw URL.

- **Public repo** → the image renders in the issue for everyone. 
- **Private repo** → the raw URL needs auth, so GitHub's image proxy can't load
  it and the embed shows broken. Either set `ATTACH_IMAGES = "false"` (issue text
  only), use a dedicated public repo for images, or keep the repo public.

Committing images also adds a commit + file per report. If you'd rather not, set
`ATTACH_IMAGES = "false"`; the description still comes through.

## Issue "type" (Bug / Feature)

This worker uses **labels** (`bug` / `enhancement`) because they work on any repo,
including personal ones. GitHub's native **issue Types** are currently an
organization-level feature — if your repo lives in an org that has them enabled,
you can add `type: "Bug"` / `type: "Feature"` to the issue-create payload in
`src/index.js`.

## Notes / limits

- **Abuse**: like the stats worker, this endpoint is openly POST-able (CORS is a
  browser courtesy, not a server-side gate). Validation caps description and image
  size, but if you ever see spam issues, put the worker behind **Cloudflare
  Turnstile** or add a simple per-IP KV rate limit.
- **No PII**: `meta` carries only build/environment info (no email, account, or
  IP). The reporter is anonymous unless they name themselves in the description.
- **Email instead?** Emailing from a Worker now needs a third-party email API
  (MailChannels is no longer free for Workers). Filing an issue directly — what
  this does — avoids that and is the end state you wanted anyway.
