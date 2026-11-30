import { useRef, useState } from 'react'
import { hasSupportEndpoint, submitFeedback, type FeedbackKind } from '../data/support'
import { resizeImageToDataUrl } from '../utils/image'
import { UploadIcon } from './ImageDrop'

// Modal form behind "Report a problem" / "Request a feature" in the Help menu.
// Shares one component (the only difference is wording + the kind sent). When a
// feedback endpoint is configured it submits in-app with the screenshot; without
// one, Submit opens a pre-filled email (and the screenshot field is hidden, since
// mailto can't attach it — see data/support).

// A screenshot is downscaled before sending so the JSON payload stays small.
const SHOT_MAX = 1600

const COPY: Record<FeedbackKind, { title: string; placeholder: string; cta: string }> = {
  bug: {
    title: 'Report a problem',
    placeholder: 'What happened? What did you expect instead? Steps to reproduce help a lot.',
    cta: 'Send report',
  },
  feature: {
    title: 'Request a feature',
    placeholder: "What would you like to see? What problem would it solve for you?",
    cta: 'Send request',
  },
}

export default function FeedbackDialog({
  kind,
  onClose,
}: {
  kind: FeedbackKind
  onClose: () => void
}) {
  const copy = COPY[kind]
  const canAttach = hasSupportEndpoint()
  const [description, setDescription] = useState('')
  const [image, setImage] = useState<string | null>(null)
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle')
  const [error, setError] = useState('')
  const [issueUrl, setIssueUrl] = useState<string | undefined>()
  const fileRef = useRef<HTMLInputElement>(null)

  async function pickImage(file: File | undefined): Promise<void> {
    if (!file) return
    try {
      setImage(await resizeImageToDataUrl(file, SHOT_MAX, SHOT_MAX))
    } catch {
      // Unsupported/corrupt image — leave the field empty.
    }
  }

  async function send(): Promise<void> {
    if (!description.trim() || status === 'sending') return
    setStatus('sending')
    setError('')
    const res = await submitFeedback({ kind, description, image: canAttach ? image : null })
    if (res.ok) {
      setIssueUrl(res.url)
      setStatus('sent')
      // With no endpoint we just handed off to the mail app — close out.
      if (!canAttach) onClose()
    } else {
      setError(res.error)
      setStatus('error')
    }
  }

  return (
    <div
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={copy.title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal">
        <h3>{copy.title}</h3>

        {status === 'sent' ? (
          <>
            <p className="badge badge--ok">Thanks — your {kind === 'bug' ? 'report' : 'request'} was sent.</p>
            {issueUrl && (
              <p className="muted">
                Tracked here:{' '}
                <a href={issueUrl} target="_blank" rel="noopener">
                  {issueUrl.replace(/^https?:\/\//, '')}
                </a>
              </p>
            )}
            <div className="modal__actions">
              <button type="button" className="btn" onClick={onClose}>
                Done
              </button>
            </div>
          </>
        ) : (
          <>
            {!canAttach && (
              <p className="muted">This opens a pre-filled email in your mail app.</p>
            )}

            <label className="field">
              <span>Description</span>
              <textarea
                className="feedback__text"
                rows={5}
                placeholder={copy.placeholder}
                value={description}
                maxLength={5000}
                autoFocus
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>

            {canAttach && (
              <div className="field">
                <span>Screenshot (optional)</span>
                {image ? (
                  <div className="feedback__shot">
                    <img src={image} alt="Attached screenshot preview" />
                    <button
                      type="button"
                      className="feedback__shot-remove"
                      aria-label="Remove screenshot"
                      title="Remove screenshot"
                      onClick={() => setImage(null)}
                    >
                      −
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="feedback__attach"
                    onClick={() => fileRef.current?.click()}
                  >
                    <UploadIcon />
                    <span>Attach an image</span>
                  </button>
                )}
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={(e) => {
                    void pickImage(e.target.files?.[0])
                    e.target.value = ''
                  }}
                />
              </div>
            )}

            {status === 'error' && <p className="badge badge--warn">Couldn’t send: {error}</p>}

            <div className="modal__actions">
              <button type="button" className="btn btn--ghost" onClick={onClose}>
                Cancel
              </button>
              <button
                type="button"
                className="btn"
                disabled={!description.trim() || status === 'sending'}
                onClick={() => void send()}
              >
                {status === 'sending' ? 'Sending…' : canAttach ? copy.cta : 'Open email'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
