import { api, ApiError, availableAtOf } from '@/lib/api'

export type RedeemedPromo = {
  /** Machine-readable name of the promotion. For analytics, never for copy. */
  effectCode: string
  /**
   * Spanish copy authored **server-side**, per promotion, in the database — so
   * it is the one string in this feature that can be corrected without a
   * deploy. Render it verbatim; do not switch on `effectCode` to write our own.
   */
  effectDescription: string
}

export type RedeemPromoResult =
  | { ok: true; promo: RedeemedPromo }
  /** Not 8 digits. The field stays editable — let them retype. */
  | { ok: false; reason: 'invalid' }
  /** No such code. Also let them retype. */
  | { ok: false; reason: 'notFound' }
  /** Somebody already used this code. Stop offering a retry of THIS code. */
  | { ok: false; reason: 'claimed' }
  /** The promotion itself is over. Nothing the user can do. */
  | { ok: false; reason: 'retired' }
  /** They already have the benefit. Good news, not an error — show it that way. */
  | { ok: false; reason: 'alreadyApplied' }
  /**
   * Too many failed attempts. `availableAt` is ISO 8601 UTC, or **null** when
   * the server sent no date — say "más tarde" rather than inventing one.
   */
  | { ok: false; reason: 'rateLimited'; availableAt: string | null }
  | { ok: false; reason: 'unauthenticated' }
  | { ok: false; reason: 'error' }

/**
 * THE 409 MAPPING IS THE ONE FRAGILE LINE IN THIS FILE.
 *
 * Three different outcomes share status 409 — a spent code, a retired
 * promotion, and a benefit the account already has — and only the `message`
 * tells them apart. Matching on English server copy is the fragility the API's
 * own conventions warn about, and the fix is a machine-readable `reason` in the
 * error body.
 *
 * It is contained here on purpose: the union above does not change when that
 * lands, so the upgrade is this map and nothing else. **Do not spread these
 * strings into components** — every component keys off `reason`.
 */
const CONFLICT_REASONS: Record<string, 'claimed' | 'retired' | 'alreadyApplied'> = {
  'Promo code has already been claimed': 'claimed',
  'This promotion is no longer available': 'retired',
  'This promotion is already applied to your account': 'alreadyApplied',
}

/**
 * Redeems a hand-distributed promotional code on the calling account.
 *
 * A **discriminated union rather than a throw**, like `broadcastCatalog`: this
 * call has six expected outcomes that each want different copy and a different
 * answer to "can they try again?", and re-parsing an `ApiError` at the call
 * site is how those get out of step.
 *
 * Two things the caller must respect. **A rejected code is never consumed** —
 * every check runs server-side before the code is marked claimed, so after any
 * failure but `claimed` the seller still holds a usable code and the copy must
 * not imply otherwise. And **the response does not carry the new cap**: refetch
 * the membership after an `ok`.
 *
 * There is deliberately no way to *check* a code. Redeeming is the check — a
 * lookup endpoint would be a free oracle for guessing the code space — so do
 * not build a "verify code" affordance on top of this.
 */
export async function redeemPromoCode(code: string): Promise<RedeemPromoResult> {
  try {
    const data = await api<{ promo: RedeemedPromo }>('/promo/redeem', {
      method: 'POST',
      // Trimmed here as well as server-side: a code pasted out of WhatsApp
      // arrives with whitespace, and that 400 would be ours to explain.
      body: { code: code.trim() },
    })
    return { ok: true, promo: data.promo }
  } catch (err) {
    if (err instanceof ApiError) {
      switch (err.status) {
        case 400:
          return { ok: false, reason: 'invalid' }
        case 404:
          return { ok: false, reason: 'notFound' }
        case 409:
          // An unknown 409 reads as "this code is dead", never "you already
          // have it" — the second would claim a benefit they do not hold.
          return { ok: false, reason: CONFLICT_REASONS[err.message] ?? 'claimed' }
        case 429:
          return { ok: false, reason: 'rateLimited', availableAt: availableAtOf(err) }
        case 401:
          return { ok: false, reason: 'unauthenticated' }
      }
    }
    return { ok: false, reason: 'error' }
  }
}
