import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Ticket } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { redeemPromoCode, type RedeemPromoResult } from '@/sections/auth/actions/redeemPromoCode'
import { useRefreshMembership } from '@/sections/auth/hooks/useMembership'

/** Exactly 8 digits — a leading zero is significant, so this is a string throughout. */
const CODE_LENGTH = 8

/**
 * What the seller is told, keyed off the result's `reason` and **never off a
 * server message**. Every string the API returns is English by convention; the
 * Spanish is ours. The one exception is `effectDescription` on a success, which
 * is authored per promotion server-side and rendered verbatim.
 */
type RedeemFailure = Extract<RedeemPromoResult, { ok: false }>

const FAILURE_COPY: Record<RedeemFailure['reason'], string> = {
  invalid: 'El código tiene 8 dígitos. Revísalo.',
  notFound: 'No encontramos ese código. Revísalo.',
  claimed: 'Ese código ya fue usado.',
  retired: 'Esa promoción ya terminó.',
  alreadyApplied: 'Ya tienes este beneficio en tu cuenta.',
  rateLimited: 'Demasiados intentos. Vuelve a intentar más tarde.',
  unauthenticated: '',
  error: 'No pudimos canjear el código. Inténtalo más tarde.',
}

/**
 * `alreadyApplied` is **not an error** and must not be styled as one: the seller
 * did nothing wrong and already holds exactly what they were promised. A red box
 * there reads as a bug in the product.
 */
const GOOD_NEWS = new Set<string>(['alreadyApplied'])

/** Reasons where retrying *this* code cannot help, so the field is cleared. */
const CODE_IS_SPENT = new Set<string>(['claimed', 'retired', 'alreadyApplied'])

type Outcome =
  | { kind: 'success'; description: string; newLimit: number | null }
  | { kind: 'info'; message: string }
  | { kind: 'error'; message: string }

export function RedeemPromoCard() {
  const [code, setCode] = useState('')
  const [pending, setPending] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  /** Epoch ms the rate limiter said we may try again, or 0. */
  const [blockedUntil, setBlockedUntil] = useState(0)
  const refreshMembership = useRefreshMembership()
  const navigate = useNavigate()

  const isBlocked = blockedUntil > Date.now()
  const canSubmit = code.length > 0 && !pending && !isBlocked

  async function handleRedeem() {
    if (!canSubmit) return
    setOutcome(null)

    /*
      The length check runs here rather than only on the server, and it is not
      merely a nicety: the endpoint is rate-limited on **failures**, 10 per 15
      minutes, and that budget is shared with /login, /refresh, /reset and
      /phone/verify. Spending one of those on a code we can already see is the
      wrong length could lock the seller out of signing in. The copy is the same
      either way — a 400 maps to this same `invalid` reason — so nothing about
      the branch becomes unreachable.
    */
    if (code.length !== CODE_LENGTH) {
      setOutcome({ kind: 'error', message: FAILURE_COPY.invalid })
      return
    }

    setPending(true)
    try {
      const result = await redeemPromoCode(code)

      if (result.ok) {
        setCode('')
        // `POST /promo/redeem` deliberately does not answer with the new cap, so
        // it is re-read here. The catalog editor is a different tab and reads the
        // same cache entry, so nothing stale is left on screen — and this does
        // not reach into that context to invalidate it.
        let newLimit: number | null = null
        try {
          newLimit = (await refreshMembership()).maxItems
        } catch {
          // The benefit is applied either way; the editor will read it on its
          // next mount. A failed confirmation must not look like a failed redeem.
        }
        setOutcome({
          kind: 'success',
          description: result.promo.effectDescription,
          newLimit,
        })
        return
      }

      if (result.reason === 'unauthenticated') {
        navigate('/login', { replace: true })
        return
      }

      if (result.reason === 'rateLimited' && result.availableAt) {
        const at = Date.parse(result.availableAt)
        if (!Number.isNaN(at)) setBlockedUntil(at)
      }

      // Every rejection but `claimed` leaves the code usable — the server runs
      // each check before marking it claimed — so the field is only cleared
      // where retyping the same code genuinely cannot work.
      if (CODE_IS_SPENT.has(result.reason)) setCode('')

      setOutcome({
        kind: GOOD_NEWS.has(result.reason) ? 'info' : 'error',
        message: FAILURE_COPY[result.reason],
      })
    } finally {
      setPending(false)
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-2xl border-2 border-ink bg-card p-4">
      <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        <Ticket size={14} />
        Código promocional
      </h2>

      <Label htmlFor="promo-code" className="text-muted-foreground">
        Si te dieron un código, escríbelo aquí.
      </Label>

      <div className="flex items-start gap-2">
        {/*
          `type="text"` with `inputMode="numeric"`, never `type="number"`: a
          leading zero is significant and a number input would eat it. Digits
          only, so a code pasted out of a chat arrives clean.
        */}
        <Input
          id="promo-code"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          maxLength={CODE_LENGTH}
          placeholder="8 dígitos"
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))}
          // Enter submits, but there is deliberately no auto-submit on the 8th
          // keystroke: a failed attempt costs rate budget shared with /login.
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void handleRedeem()
            }
          }}
          className="flex-1"
        />
        <Button onClick={() => void handleRedeem()} disabled={!canSubmit}>
          {pending ? 'Canjeando…' : 'Canjear'}
        </Button>
      </div>

      {outcome?.kind === 'success' && (
        <div role="status" className="flex flex-col gap-1 text-sm">
          <p className="flex items-start gap-2 font-medium text-foreground">
            <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-primary" />
            {/* Authored server-side, per promotion. Rendered as-is. */}
            {outcome.description}
          </p>
          {outcome.newLimit !== null && (
            <p className="text-xs text-muted-foreground">
              Ahora puedes publicar hasta {outcome.newLimit} artículos.
            </p>
          )}
        </div>
      )}

      {outcome?.kind === 'info' && (
        <p role="status" className="flex items-start gap-2 text-sm font-medium">
          <CheckCircle2 size={16} className="mt-0.5 shrink-0 text-primary" />
          {outcome.message}
        </p>
      )}

      {outcome?.kind === 'error' && (
        <p role="alert" className="text-sm text-destructive">
          {outcome.message}
        </p>
      )}
    </section>
  )
}
