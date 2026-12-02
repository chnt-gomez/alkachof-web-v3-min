# Frontend Integration Guide: Promotional codes and the item cap

The web-team half of `followup.PromoCodesApi.md`. That file is the wire contract; this one is how it
lands in `alkachof-web-v3-min`, written against the conventions actually in that repo today —
`src/lib/api.ts`'s `api<T>()`, one file per call under `sections/*/actions/`, a `mocks/mockX.ts`
behind `IS_DEV_STAGE`, and `EditCatalogContext` for the owner's catalog.

> **Do not use `docs.NewestCatalogs.frontend.md` as a template.** It is written against
> `src/lib/queryKeys.ts`, `PERSISTED_KEYS` in `queryPersist.tsx` and a `usePublicCatalogFreshness`
> hook. **None of those exist in this client** — there is no react-query at all (deps are
> react-router, leaflet, radix, socket.io-client). That guide describes a structure that was never
> built. This one describes what is there.

---

## 1. The mental model

Two unrelated-looking pieces of work, one feature:

1. **A seller types an 8-digit code** into a "redeem code" screen. One `POST`. On success their
   account's publishable item cap goes from 25 to 75, permanently.
2. **The item cap stops being a constant.** It is now per-account, so the client must *ask* for it.
   It never could before — until this shipped, the only way to discover the cap was to add a 26th
   item and get a 403.

Piece 2 is the one with real reach, and it is worth doing even if the redeem screen is deferred:
`createItem` currently surfaces the cap as a generic failure, which is the worst version of it.

Codes are handed out in person by the studio. **There is no endpoint to check whether a code is
valid** — redeeming *is* the check, deliberately, because a lookup endpoint would be a free oracle
for guessing the code space. Do not build a "verify code" affordance.

---

## 2. The contract, in brief

Full detail, every status, in `followup.PromoCodesApi.md` §1–§2.

### `POST /promo/redeem` — authenticated

```jsonc
// →
{ "code": "04312345" }
// ← 200
{ "message": "Promo code redeemed",
  "promo": {
    "effectCode": "increase_inventory_75",
    "effectDescription": "Incrementa el numero de articulos o servicios disponibles para publicar en tu cuenta a 75."
  } }
```

**`code` is a string, not a number.** A leading zero is significant: `"04312345"` and `4312345` are
different things and only the string matches. Keep the input `type="text"` with
`inputMode="numeric"`, never `type="number"`.

**Render `effectDescription` verbatim.** It is the one Spanish string the API owns — authored per
promotion in the database so wording can be fixed without a deploy. Do not switch on `effectCode`
to write your own copy; `effectCode` is for analytics and for the day a promotion needs different
client behaviour.

### `GET /membership` — authenticated

```jsonc
// ← 200
{ "membership": {
    "membershipType": "early-tester",      // null when no row is stored; nothing branches on it
    "broadcastAvailabilityCooldown": null, // ISO-8601 or null
    "maxItems": 25                         // ALWAYS an integer
  } }
```

`maxItems` is always a number, including for accounts with no stored membership — the API resolves
the default server-side. **Never hardcode 25 in the client, and never treat a missing field as a
signal.**

---

## 3. Two action files and two mocks

Both mirror `sections/catalog/actions/broadcastCatalog.ts`, which is the house pattern for a call
with expected failure modes: a **discriminated union result** rather than a throw, so the caller
switches on `reason` instead of re-parsing an `ApiError`.

**Both go in `sections/auth/actions/`**, which is where every account-scoped call already lives
(`fetchProfile`, `updateProfile`, `uploadProfileImage`, …). Note that `sections/profile/` has **no
`actions/` directory** — it is components only, and `ProfilePage` imports its actions from `auth`.
A membership is an account entitlement rather than a property of the catalog, so `catalogs/actions/`
(which holds only `fetchMyCatalog`) is the wrong neighbour even though the catalog page is the main
consumer.

### `src/sections/auth/actions/fetchMembership.ts`

```ts
import { api } from '@/lib/api'
import { IS_DEV_STAGE } from '@/lib/stage'
import { mockFetchMembership } from '@/mocks'

export type Membership = {
  /** null when the account has no membership row stored yet. */
  membershipType: string | null
  /** ISO 8601, or null. */
  broadcastAvailabilityCooldown: string | null
  /**
   * How many items (products AND services combined) this account may publish.
   * Always a number — the server resolves the platform default for accounts
   * with no stored allowance, so there is nothing to default to here.
   */
  maxItems: number
}

/** GET /membership — the caller is resolved from the auth token. */
export async function fetchMembership(): Promise<Membership> {
  if (IS_DEV_STAGE) return mockFetchMembership()
  const data = await api<{ membership: Membership }>('/membership')
  return data.membership
}
```

This one **throws** rather than returning a union, like `fetchMyCatalog` beside it: a failed read
has exactly one meaning and `EditCatalogContext` already has an error branch.

### `src/sections/auth/actions/redeemPromoCode.ts`

```ts
import { api, ApiError } from '@/lib/api'
import { IS_DEV_STAGE } from '@/lib/stage'
import { mockRedeemPromoCode } from '@/mocks'

export type RedeemedPromo = {
  /** Machine-readable name of the promotion. For analytics, not for copy. */
  effectCode: string
  /** Spanish copy authored server-side. Show it as-is. */
  effectDescription: string
}

export type RedeemPromoResult =
  | { ok: true; promo: RedeemedPromo }
  /** Not 8 digits. The field is still editable — let them retype. */
  | { ok: false; reason: 'invalid' }
  /** No such code. Also let them retype. */
  | { ok: false; reason: 'notFound' }
  /** Somebody already used this code. Stop offering a retry of THIS code. */
  | { ok: false; reason: 'claimed' }
  /** The promotion itself is over. Nothing the user can do. */
  | { ok: false; reason: 'retired' }
  /** They already have the benefit. Good news, not an error — show it that way. */
  | { ok: false; reason: 'alreadyApplied' }
  /** Too many failed attempts. `availableAt` is ISO 8601 UTC. */
  | { ok: false; reason: 'rateLimited'; availableAt: string }
  | { ok: false; reason: 'unauthenticated' }
  | { ok: false; reason: 'error' }

/**
 * THE 409 MAPPING IS THE ONE FRAGILE LINE IN THIS FILE.
 *
 * Three different outcomes share status 409 — a spent code, a retired
 * promotion, and a benefit the account already has — and only the `message`
 * tells them apart. Matching on English server copy is exactly the fragility
 * the API's own CLAUDE.md §L warns about, and the fix is a machine-readable
 * `reason` in the error body (see §7 of this guide).
 *
 * It is contained here on purpose: the union above does not change when that
 * lands, so the upgrade is this function and nothing else. Do not spread these
 * strings into components.
 */
const CONFLICT_REASONS: Record<string, 'claimed' | 'retired' | 'alreadyApplied'> = {
  'Promo code has already been claimed': 'claimed',
  'This promotion is no longer available': 'retired',
  'This promotion is already applied to your account': 'alreadyApplied',
}

export async function redeemPromoCode(code: string): Promise<RedeemPromoResult> {
  if (IS_DEV_STAGE) return mockRedeemPromoCode(code)

  try {
    const data = await api<{ promo: RedeemedPromo }>('/promo/redeem', {
      method: 'POST',
      // Trimmed here as well as server-side: a code pasted out of WhatsApp
      // arrives with whitespace and the 400 would be ours to explain.
      body: { code: code.trim() },
    })
    return { ok: true, promo: data.promo }
  } catch (err) {
    if (err instanceof ApiError) {
      const body = err.body as { availableAt?: string } | undefined
      switch (err.status) {
        case 400:
          return { ok: false, reason: 'invalid' }
        case 404:
          return { ok: false, reason: 'notFound' }
        case 409:
          // Unknown 409 → the safe reading is "this code is dead", never
          // "you already have it", which would claim a benefit they lack.
          return { ok: false, reason: CONFLICT_REASONS[err.message] ?? 'claimed' }
        case 429:
          return {
            ok: false,
            reason: 'rateLimited',
            availableAt: body?.availableAt ?? new Date(Date.now() + 15 * 60 * 1000).toISOString(),
          }
        case 401:
          return { ok: false, reason: 'unauthenticated' }
      }
    }
    return { ok: false, reason: 'error' }
  }
}
```

### The mocks

`src/mocks/mockFetchMembership.ts` and `src/mocks/mockRedeemPromoCode.ts`, both re-exported from
`src/mocks/index.ts` like every other one. Keep the two in one shared module-level store so a
redeem in dev stage actually raises the cap the catalog page then reads — `mockCatalogImageStore.ts`
and `mockRequestStore.ts` are the precedent for a mock that holds state.

Codes worth hardcoding in the mock, so every branch is reachable without a backend:

| code | result |
|---|---|
| `11111111` | `ok` — raises the mock cap to 75 |
| `22222222` | `claimed` |
| `33333333` | `retired` |
| anything else, 8 digits | `notFound` |
| not 8 digits | `invalid` |

Second redeem of `11111111` after a success → `alreadyApplied`, so the good-news branch is
reachable too.

---

## 4. The cap belongs in `EditCatalogContext`, and nowhere else

`sections/catalog/context/EditCatalogContext.tsx` already loads the owner's catalog and its items on
mount and owns `createItem`. That makes it the one place the cap is needed and the one place it
should live — a component reading `maxItems` for itself would be a second source of truth.

```ts
// state
const [itemLimit, setItemLimit] = useState<number | null>(null)

// import { fetchMembership } from '@/sections/auth/actions/fetchMembership'
// in the existing mount effect, beside fetchMyCatalog
fetchMyCatalog()
  .then(async (catalogData) => {
    const [itemsData, membership] = await Promise.all([
      fetchCatalogItems(catalogData._id),
      fetchMembership(),
    ])
    setCatalog(catalogData)
    setItems(itemsData)
    setItemLimit(membership.maxItems)
  })
```

Expose on the context value:

```ts
/** null while loading. Never guess a number — the server owns it. */
itemLimit: number | null
/** items.length >= itemLimit. False while itemLimit is null. */
isAtItemLimit: boolean
```

**`itemLimit: null` must not collapse to 25.** A spinner or a hidden counter is correct while it
loads; a wrong number shown confidently is not, and it is the one bug a hardcoded fallback
guarantees.

### Then two UI changes

**Show the count.** `12 / 25` next to the item list heading on `CatalogPage`. The denominator is
`itemLimit`, and a promoted seller sees `12 / 75` with no further work.

**Disable "add item" at the cap**, with the reason visible rather than a disabled button that does
not say why:

> *Alcanzaste el límite de 25 artículos. Elimina uno para publicar otro.*

That is a courtesy, not enforcement — the server decides, and `createItem` must still handle the
403 (below).

### `createItem` should name the cap

`sections/catalog/actions/createItem.ts` throws whatever `api()` threw today, so hitting the cap
reads as an unknown error. The server answers **403 `"Max items reached"`**. Map it, in the action,
to something the form can show:

> *Alcanzaste el límite de artículos de tu cuenta.*

Keep `createItem`'s current throw-based signature — the whole form already has an error path — and
only improve the message. This is the single most valuable half-hour in this guide: it is the one
failure a seller can hit **today**, with no promo code anywhere.

---

## 5. Where the redeem screen goes

**Recommendation: a section on `/profile`, no new route.** "Mi perfil" is already the account
screen, it is in the bottom nav, `ProfilePage` is small, and the whole interaction is one input and
one button. A seller who was handed a code by a person will be *told* where to type it, so
discoverability is not the constraint — and a dedicated route is one more thing in the nav for
something used once per account, ever.

Shape it like the existing edit affordance: a card headed **"Código promocional"**, an input, a
button, and the result in place.

```
┌─────────────────────────────────────────┐
│  Código promocional                     │
│  ┌───────────────────┐  ┌────────────┐  │
│  │ 0 4 3 1 2 3 4 5   │  │  Canjear   │  │
│  └───────────────────┘  └────────────┘  │
│  ✅ Incrementa el numero de articulos…  │  ← effectDescription, verbatim
└─────────────────────────────────────────┘
```

The alternative — a `/promo` route under `ProtectedRoute` in `router/AppRouter.tsx` — is the right
call only if the studio wants a link it can send ("ve a alkachof.mx/promo"). That is a product
decision; ask before building it.

**After a success:** re-read membership so the cap is current. The simplest correct thing is for the
redeem component to call `fetchMembership()` again itself and show the new number; `EditCatalogContext`
re-fetches on its next mount anyway, and `/catalog` is a different tab, so nothing stale is on screen.
Do **not** reach across into the catalog context to invalidate it.

---

## 6. Copy — needs approval before it ships

Every API message is English; all user-facing Spanish is the client's. Keyed off the union's
`reason`, never off `err.message`:

| `reason` | Suggested copy | Can they retry? |
|---|---|---|
| `ok` | `effectDescription` from the response, verbatim | — |
| `invalid` | *El código tiene 8 dígitos. Revísalo.* | yes, keep the field |
| `notFound` | *No encontramos ese código. Revísalo.* | yes, keep the field |
| `claimed` | *Ese código ya fue usado.* | no — clear the field |
| `retired` | *Esa promoción ya terminó.* | no |
| `alreadyApplied` | *Ya tienes este beneficio en tu cuenta.* | no — **style it as success, not an error** |
| `rateLimited` | *Demasiados intentos. Vuelve a intentar más tarde.* | after `availableAt` |
| `unauthenticated` | — | send to `/login` |
| `error` | *No pudimos canjear el código. Inténtalo más tarde.* | yes |

`alreadyApplied` is the one that most wants care: the user did nothing wrong and already has what
they were promised. A red error there reads as a bug in the product.

---

## 7. Sharp edges

**The 409 string-matching is temporary and contained.** §3 explains it. If the API gains a `reason`
field on promo errors, `CONFLICT_REASONS` is the only thing that changes — which is exactly why the
strings must not leak into components.

**A failed redeem does not consume the code.** Every rejection the API can give happens before the
code is marked claimed, so after `invalid`, `notFound`, `retired`, `alreadyApplied`, `rateLimited`
or `error` the user still holds a usable code. Copy must not imply they burned it. The two
exceptions are `claimed` (somebody else used it) and, obviously, `ok`.

**The cap counts products and services together.** A seller with 20 products and 5 services is at
25 of 25. If the UI ever splits the two lists, the counter must still be over the total.

**`maxItems` can be lower than 25.** The field is the authority server-side, so an account can
legitimately carry a smaller number. Do not clamp, do not `Math.max` it with 25 — render what the
server sent.

**`membershipType` drives nothing.** It is in the payload because it is in the document. Do not
branch on it, and do not show it to users — `early-tester` is not a label anyone has designed.

**The redeem endpoint is rate-limited by IP, counting failures only.** 10 failed attempts per 15
minutes, shared with `/login`, `/refresh`, `/reset` and `/phone/verify`. A successful redeem costs
nothing. Two consequences: do not auto-submit on keystroke, and a user on a shared/CGNAT connection
can hit 429 through no fault of their own — which is why that copy says "later", not "you are
blocked".

---

## 8. Not in this contract — don't design around it

- **No code validation endpoint.** Redeeming is the check (§1).
- **No list of a user's redeemed promos.** The claim record is admin-side only.
- **No way to revoke a benefit**, and no UI should suggest one.
- **No notification on redemption.** The 200 is the confirmation.
- **No admin UI for minting.** Codes come from `alkachof-admin`, by hand, in person.
- **`broadcastAvailabilityCooldown` on this payload is not a new feature.** The broadcast screen has
  its own flow; it is here because it is on the document. Ignore it unless you are already
  simplifying that screen.

---

## 9. Suggested order

1. `auth/actions/fetchMembership.ts` + mock, `itemLimit` in `EditCatalogContext`, counter on
   `CatalogPage`.
2. The `createItem` 403 message. **(1 and 2 are worth shipping on their own — they fix a failure
   sellers can hit today.)**
3. `auth/actions/redeemPromoCode.ts` + mock.
4. The "Código promocional" card on `/profile`, once the copy in §6 is approved.

Backend status: **shipped and tested** (`blueprint.PromoCodes.md`, CLAUDE.md §Y). Both endpoints are
live behind `authenticateToken`; no feature flag, nothing to enable.
