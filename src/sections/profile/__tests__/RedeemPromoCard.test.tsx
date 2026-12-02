import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setTokens } from '@/lib/auth'
import { ProfilePage } from '../ProfilePage'
import { AuthProvider } from '@/sections/auth/AuthContext'
import { withQueryClient } from '@/test/renderWithProviders'
import type { Profile } from '@/sections/auth/types'

vi.mock('@/sections/auth/actions/fetchProfile')
vi.mock('@/sections/auth/actions/updateProfile')
vi.mock('@/sections/auth/actions/uploadProfileImage')
vi.mock('@/sections/auth/actions/redeemPromoCode')
vi.mock('@/sections/auth/actions/fetchMembership')

import { fetchProfile } from '@/sections/auth/actions/fetchProfile'
import { redeemPromoCode } from '@/sections/auth/actions/redeemPromoCode'
import { fetchMembership } from '@/sections/auth/actions/fetchMembership'

const sampleProfile: Profile = {
  _id: 'profile1',
  userId: 'user1',
  alias: 'artesano_mx',
  profileDescription: 'Vendo artesanías hechas a mano',
  profile_picture_url: '',
}

function renderPage() {
  return render(
    withQueryClient(
      <MemoryRouter initialEntries={['/profile']}>
        <AuthProvider>
          <Routes>
            <Route path="/profile" element={<ProfilePage />} />
            <Route path="/login" element={<div>Pantalla de ingreso</div>} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>,
    ),
  )
}

/** Renders, waits for the card, and returns the field and the button. */
async function openCard() {
  renderPage()
  const field = await screen.findByLabelText('Si te dieron un código, escríbelo aquí.')
  return { field, button: screen.getByRole('button', { name: 'Canjear' }) }
}

beforeEach(() => {
  vi.clearAllMocks()
  setTokens('test-token', 'test-refresh')
  vi.mocked(fetchProfile).mockResolvedValue(sampleProfile)
  vi.mocked(fetchMembership).mockResolvedValue({
    membershipType: null,
    broadcastAvailabilityCooldown: null,
    maxItems: 25,
  })
})

afterEach(() => {
  localStorage.clear()
})

describe('RedeemPromoCard — the field', () => {
  it('keeps a leading zero, so the code is a string end to end', async () => {
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({
      ok: true,
      promo: { effectCode: 'increase_inventory_75', effectDescription: 'Ya tienes 75.' },
    })
    const { field, button } = await openCard()

    await user.type(field, '04312345')
    expect(field).toHaveValue('04312345')
    await user.click(button)

    // "04312345", never 4312345 — a `type="number"` input would have eaten it.
    await waitFor(() => expect(redeemPromoCode).toHaveBeenCalledWith('04312345'))
  })

  it('strips what is not a digit, so a pasted code arrives clean', async () => {
    const user = userEvent.setup()
    const { field } = await openCard()

    await user.type(field, ' 0431-2345 ')

    expect(field).toHaveValue('04312345')
  })

  it('does not submit on the eighth keystroke', async () => {
    // A failed attempt costs rate budget shared with /login, so this is never
    // automatic — the seller presses the button.
    const user = userEvent.setup()
    const { field } = await openCard()

    await user.type(field, '04312345')

    expect(redeemPromoCode).not.toHaveBeenCalled()
  })

  it('rejects a short code without spending a request', async () => {
    // The budget counts failures and is shared with /login, /refresh, /reset
    // and /phone/verify: burning one on a code we can see is malformed could
    // lock the seller out of signing in.
    const user = userEvent.setup()
    const { field, button } = await openCard()

    await user.type(field, '0431')
    await user.click(button)

    expect(await screen.findByRole('alert')).toHaveTextContent('El código tiene 8 dígitos. Revísalo.')
    expect(redeemPromoCode).not.toHaveBeenCalled()
  })

  it('offers nothing to press on an empty field', async () => {
    const { button } = await openCard()
    expect(button).toBeDisabled()
  })
})

describe('RedeemPromoCard — a successful redeem', () => {
  beforeEach(() => {
    vi.mocked(redeemPromoCode).mockResolvedValue({
      ok: true,
      promo: {
        effectCode: 'increase_inventory_75',
        effectDescription:
          'Incrementa el numero de articulos o servicios disponibles para publicar en tu cuenta a 75.',
      },
    })
    vi.mocked(fetchMembership).mockResolvedValue({
      membershipType: 'early-tester',
      broadcastAvailabilityCooldown: null,
      maxItems: 75,
    })
  })

  it("renders the server's own description verbatim", async () => {
    const user = userEvent.setup()
    const { field, button } = await openCard()

    await user.type(field, '11111111')
    await user.click(button)

    // Authored per promotion in the database so the wording can be fixed
    // without a deploy. The client must not rewrite it or switch on effectCode.
    expect(
      await screen.findByText(
        'Incrementa el numero de articulos o servicios disponibles para publicar en tu cuenta a 75.',
      ),
    ).toBeInTheDocument()
  })

  it('re-reads the membership, because the redeem does not answer with the cap', async () => {
    const user = userEvent.setup()
    const { field, button } = await openCard()

    await user.type(field, '11111111')
    await user.click(button)

    expect(await screen.findByText('Ahora puedes publicar hasta 75 artículos.')).toBeInTheDocument()
  })

  it('clears the field, so the code cannot be sent twice', async () => {
    const user = userEvent.setup()
    const { field, button } = await openCard()

    await user.type(field, '11111111')
    await user.click(button)

    await waitFor(() => expect(field).toHaveValue(''))
  })

  it('still reports the benefit when the confirming read fails', async () => {
    // The benefit is applied either way, and the editor reads the cap on its
    // next mount. A failed confirmation must not look like a failed redeem.
    vi.mocked(fetchMembership).mockRejectedValue(new Error('Network down'))
    const user = userEvent.setup()
    const { field, button } = await openCard()

    await user.type(field, '11111111')
    await user.click(button)

    expect(await screen.findByRole('status')).toHaveTextContent(/Incrementa el numero/)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('does not show the account type to the user', async () => {
    const user = userEvent.setup()
    const { field, button } = await openCard()

    await user.type(field, '11111111')
    await user.click(button)

    await screen.findByRole('status')
    // `early-tester` drives nothing and is not a label anyone has designed.
    expect(screen.queryByText(/early-tester/)).not.toBeInTheDocument()
  })
})

describe('RedeemPromoCard — the refusals', () => {
  it.each([
    ['notFound', 'No encontramos ese código. Revísalo.'],
    ['invalid', 'El código tiene 8 dígitos. Revísalo.'],
    ['claimed', 'Ese código ya fue usado.'],
    ['retired', 'Esa promoción ya terminó.'],
    ['error', 'No pudimos canjear el código. Inténtalo más tarde.'],
  ])('shows the copy for %s', async (reason, copy) => {
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({
      ok: false,
      reason,
    } as Awaited<ReturnType<typeof redeemPromoCode>>)
    const { field, button } = await openCard()

    await user.type(field, '22222222')
    await user.click(button)

    expect(await screen.findByRole('alert')).toHaveTextContent(copy)
  })

  it('keeps a retypeable code in the field, because a refusal does not consume it', async () => {
    // Every server check runs before the code is marked claimed, so after a
    // `notFound` the seller still holds a usable code.
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({ ok: false, reason: 'notFound' })
    const { field, button } = await openCard()

    await user.type(field, '44444444')
    await user.click(button)

    await screen.findByRole('alert')
    expect(field).toHaveValue('44444444')
    expect(button).toBeEnabled()
  })

  it('clears a spent code, since retyping it cannot help', async () => {
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({ ok: false, reason: 'claimed' })
    const { field, button } = await openCard()

    await user.type(field, '22222222')
    await user.click(button)

    await screen.findByRole('alert')
    expect(field).toHaveValue('')
  })

  it('styles "you already have this" as good news, not as an error', async () => {
    // The seller did nothing wrong and already holds what they were promised.
    // A red error box there reads as a bug in the product.
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({ ok: false, reason: 'alreadyApplied' })
    const { field, button } = await openCard()

    await user.type(field, '11111111')
    await user.click(button)

    expect(await screen.findByRole('status')).toHaveTextContent('Ya tienes este beneficio en tu cuenta.')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('says "later" on a 429 and stops accepting taps', async () => {
    // A seller on a CGNAT connection can hit this through no fault of their
    // own, so the copy never says they are blocked.
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({
      ok: false,
      reason: 'rateLimited',
      availableAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    })
    const { field, button } = await openCard()

    await user.type(field, '55555555')
    await user.click(button)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Demasiados intentos. Vuelve a intentar más tarde.',
    )
    expect(button).toBeDisabled()
  })

  it('does not lock the button when the 429 carried no date', async () => {
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({
      ok: false,
      reason: 'rateLimited',
      availableAt: null,
    })
    const { field, button } = await openCard()

    await user.type(field, '55555555')
    await user.click(button)

    await screen.findByRole('alert')
    expect(button).toBeEnabled()
  })

  it('sends an unauthenticated seller to the login screen', async () => {
    const user = userEvent.setup()
    vi.mocked(redeemPromoCode).mockResolvedValue({ ok: false, reason: 'unauthenticated' })
    const { field, button } = await openCard()

    await user.type(field, '11111111')
    await user.click(button)

    expect(await screen.findByText('Pantalla de ingreso')).toBeInTheDocument()
  })

  it('offers no way to check a code without redeeming it', async () => {
    // Redeeming *is* the check: a lookup endpoint would be a free oracle for
    // guessing the code space, and there is deliberately no such endpoint.
    await openCard()

    expect(screen.queryByRole('button', { name: /verificar|revisar|validar/i })).not.toBeInTheDocument()
  })
})
