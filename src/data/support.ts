// ---------------------------------------------------------------------------
// Help & feedback plumbing (Settings → About → Help menu).
//
// TV Tracker is a backend-less PWA, so "Report a problem" and "Request a feature"
// need somewhere to go. When VITE_SUPPORT_ENDPOINT is set it points at the
// feedback worker (see worker-feedback/), which files a GitHub issue — the form
// POSTs JSON there and the screenshot (if any) rides along. When it's unset the
// forms gracefully fall back to opening a pre-filled email in the user's mail
// app (mailto can't carry an attachment, so the screenshot is dropped there).
//
// "Contact support" is always a plain mailto to the support address.
// ---------------------------------------------------------------------------

/** Where "Contact support" and the mailto fallback send to. Overridable, but
 *  defaults to the project's public support address. */
export const SUPPORT_EMAIL =
  import.meta.env.VITE_SUPPORT_EMAIL?.trim() || 'browncoatjayson@alteriorfantasy.com'

/** The feedback worker URL (trailing slash trimmed). Undefined = mailto fallback. */
const ENDPOINT = import.meta.env.VITE_SUPPORT_ENDPOINT?.trim().replace(/\/+$/, '') || undefined

export type FeedbackKind = 'bug' | 'feature'

/** True when a submit endpoint is configured — the forms can then send in-app
 *  (with the screenshot). When false they open an email instead. */
export function hasSupportEndpoint(): boolean {
  return !!ENDPOINT
}

/** Non-identifying context attached to a report to help triage. No account, no
 *  email, no IP — just build + environment. */
function supportMeta(): Record<string, string> {
  let display = 'browser'
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) display = 'standalone'
  } catch {
    // matchMedia unavailable — leave the default.
  }
  return {
    build: typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'unknown',
    url: location.href,
    userAgent: navigator.userAgent,
    display,
    lang: navigator.language,
  }
}

/** Open the user's mail app with a pre-filled message to the support address. */
export function openSupportEmail(subject: string, body = ''): void {
  const parts = [`subject=${encodeURIComponent(subject)}`]
  if (body) parts.push(`body=${encodeURIComponent(body)}`)
  location.href = `mailto:${SUPPORT_EMAIL}?${parts.join('&')}`
}

export type SubmitResult = { ok: true; url?: string } | { ok: false; error: string }

/**
 * Submit a problem report or feature request. POSTs to the feedback worker when
 * configured (returns the created issue URL when the worker provides one), else
 * opens a pre-filled email as a fallback (the image can't be attached that way).
 */
export async function submitFeedback(input: {
  kind: FeedbackKind
  description: string
  image?: string | null
}): Promise<SubmitResult> {
  const label = input.kind === 'bug' ? 'Bug report' : 'Feature request'

  if (!ENDPOINT) {
    const lines = [input.description.trim()]
    if (input.image) lines.push('\n(Screenshot selected — please attach it to this email.)')
    lines.push('\n\n---', ...Object.entries(supportMeta()).map(([k, v]) => `${k}: ${v}`))
    openSupportEmail(`TV Tracker — ${label}`, lines.join('\n'))
    return { ok: true }
  }

  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: input.kind,
        description: input.description.trim(),
        image: input.image ?? null,
        meta: supportMeta(),
      }),
    })
    const data: unknown = await res.json().catch(() => null)
    const ok = res.ok && !!data && typeof data === 'object' && (data as { ok?: boolean }).ok === true
    if (!ok) {
      const err =
        (data && typeof data === 'object' && (data as { error?: string }).error) ||
        `Request failed (${res.status})`
      return { ok: false, error: String(err) }
    }
    return { ok: true, url: (data as { url?: string }).url }
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'Network error' }
  }
}
