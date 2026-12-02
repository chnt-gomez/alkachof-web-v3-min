import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: vi.fn(),
}))

import { api, ApiError } from '@/lib/api'
import { createItem } from '../actions/createItem'

const newItem = {
  catalogId: 'cat1',
  name: 'Pan de muerto',
  description: 'Recién hecho',
  price: 4500,
  image: null,
  type: 'product' as const,
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('createItem — the account item cap', () => {
  it('turns the 403 into a sentence the seller can read', async () => {
    // The server's own message is the English "Max items reached", and left
    // alone it reached the item form as an unknown error.
    vi.mocked(api).mockRejectedValue(new ApiError('Max items reached', 403))

    await expect(createItem(newItem)).rejects.toThrow(
      'Alcanzaste el límite de artículos de tu cuenta.',
    )
  })

  it('keeps the 403 status, so a caller can still key off it', async () => {
    vi.mocked(api).mockRejectedValue(new ApiError('Max items reached', 403))

    await expect(createItem(newItem)).rejects.toMatchObject({ status: 403 })
  })

  it('does not name a number, because the cap is per-account', async () => {
    vi.mocked(api).mockRejectedValue(new ApiError('Max items reached', 403))

    // A seller who redeemed a code has 75. The action does not know which, and
    // `ProductGrid` is already showing the right one two lines away.
    const err = await createItem(newItem).then(
      () => null,
      (e: Error) => e,
    )
    expect(err?.message).toBeTypeOf('string')
    expect(err?.message).not.toMatch(/\d/)
  })

  it('leaves every other failure alone', async () => {
    vi.mocked(api).mockRejectedValue(new ApiError('Image too large', 400))

    await expect(createItem(newItem)).rejects.toThrow('Image too large')
  })

  it('still returns the created row on success', async () => {
    vi.mocked(api).mockResolvedValue({ item: { _id: 'item1', name: 'Pan de muerto' } })

    await expect(createItem(newItem)).resolves.toMatchObject({ _id: 'item1' })
  })
})
