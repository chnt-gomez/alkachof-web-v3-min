import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', async (importOriginal) => ({
  // `ApiError` and `availableAtOf` stay real: the status-to-reason mapping is
  // the whole subject here, and a stubbed error class would make `instanceof`
  // pass or fail for reasons unrelated to the code under test.
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: vi.fn(),
}))

import { api, ApiError } from '@/lib/api'
import { fetchMembership } from '../actions/fetchMembership'
import { redeemPromoCode } from '../actions/redeemPromoCode'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('fetchMembership', () => {
  it('unwraps the envelope', async () => {
    vi.mocked(api).mockResolvedValue({
      membership: {
        membershipType: 'early-tester',
        broadcastAvailabilityCooldown: null,
        maxItems: 75,
      },
    })

    await expect(fetchMembership()).resolves.toEqual({
      membershipType: 'early-tester',
      broadcastAvailabilityCooldown: null,
      maxItems: 75,
    })
    expect(vi.mocked(api).mock.calls[0][0]).toBe('/membership')
  })

  it('passes a cap below the old constant through untouched', async () => {
    vi.mocked(api).mockResolvedValue({
      membership: { membershipType: null, broadcastAvailabilityCooldown: null, maxItems: 5 },
    })

    // The server is the authority: never clamped, never `Math.max`-ed with 25.
    await expect(fetchMembership()).resolves.toMatchObject({ maxItems: 5 })
  })

  it('throws, rather than returning a union', async () => {
    vi.mocked(api).mockRejectedValue(new ApiError('Unauthorized', 401))
    await expect(fetchMembership()).rejects.toThrow('Unauthorized')
  })
})

describe('redeemPromoCode', () => {
  it('sends the code as a string, so a leading zero survives', async () => {
    vi.mocked(api).mockResolvedValue({
      promo: { effectCode: 'increase_inventory_75', effectDescription: 'Ahora tienes 75.' },
    })

    const result = await redeemPromoCode('04312345')

    expect(result).toEqual({
      ok: true,
      promo: { effectCode: 'increase_inventory_75', effectDescription: 'Ahora tienes 75.' },
    })
    const [path, options] = vi.mocked(api).mock.calls[0]
    expect(path).toBe('/promo/redeem')
    expect(options).toMatchObject({ method: 'POST', body: { code: '04312345' } })
  })

  it('trims a code pasted out of a chat message', async () => {
    vi.mocked(api).mockResolvedValue({ promo: { effectCode: 'x', effectDescription: 'y' } })

    await redeemPromoCode('  04312345 ')

    expect(vi.mocked(api).mock.calls[0][1]).toMatchObject({ body: { code: '04312345' } })
  })

  it.each([
    [400, 'Promo code must be 8 digits', 'invalid'],
    [404, 'Promo code not found', 'notFound'],
    [401, 'Unauthorized', 'unauthenticated'],
  ])('maps %i to %s', async (status, message, reason) => {
    vi.mocked(api).mockRejectedValue(new ApiError(message, status))
    await expect(redeemPromoCode('04312345')).resolves.toEqual({ ok: false, reason })
  })

  it.each([
    ['Promo code has already been claimed', 'claimed'],
    ['This promotion is no longer available', 'retired'],
    ['This promotion is already applied to your account', 'alreadyApplied'],
  ])('tells the three 409s apart by message: %s', async (message, reason) => {
    vi.mocked(api).mockRejectedValue(new ApiError(message, 409))
    await expect(redeemPromoCode('04312345')).resolves.toEqual({ ok: false, reason })
  })

  it('reads an unrecognised 409 as a dead code, never as a benefit they hold', async () => {
    // The safe reading: `alreadyApplied` would tell a seller they have
    // something they do not. This is the line that protects that if the API's
    // English copy is ever reworded.
    vi.mocked(api).mockRejectedValue(new ApiError('Something new and unmapped', 409))
    await expect(redeemPromoCode('04312345')).resolves.toEqual({ ok: false, reason: 'claimed' })
  })

  it('carries availableAt off a 429', async () => {
    vi.mocked(api).mockRejectedValue(
      new ApiError('Too many attempts', 429, { availableAt: '2026-12-01T18:30:00.000Z' }),
    )

    await expect(redeemPromoCode('04312345')).resolves.toEqual({
      ok: false,
      reason: 'rateLimited',
      availableAt: '2026-12-01T18:30:00.000Z',
    })
  })

  it('reports a null availableAt rather than inventing a window', async () => {
    vi.mocked(api).mockRejectedValue(new ApiError('Too many attempts', 429))

    await expect(redeemPromoCode('04312345')).resolves.toEqual({
      ok: false,
      reason: 'rateLimited',
      availableAt: null,
    })
  })

  it('falls back to a plain error for an unmapped status or a thrown non-ApiError', async () => {
    vi.mocked(api).mockRejectedValue(new ApiError('Server exploded', 500))
    await expect(redeemPromoCode('04312345')).resolves.toEqual({ ok: false, reason: 'error' })

    vi.mocked(api).mockRejectedValue(new TypeError('Failed to fetch'))
    await expect(redeemPromoCode('04312345')).resolves.toEqual({ ok: false, reason: 'error' })
  })
})
