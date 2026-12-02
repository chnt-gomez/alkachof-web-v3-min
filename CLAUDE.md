# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev       # start dev server (Vite)
npm run build     # type-check + production build
npm run lint      # ESLint
npm run preview   # serve the production build locally
```

## Architecture

Small-screen-first e-commerce platform. All UI targets phone resolutions — no desktop layouts.

### Stack

- **Vite 6** + **React 19** + **TypeScript 5.8**
- **Tailwind CSS v4** via `@tailwindcss/vite` — no `tailwind.config.js`; theme tokens live in `src/index.css` under `@theme {}`
- **Shadcn-style** UI primitives in `src/components/ui/` (hand-written, not CLI-generated); uses `cva`, `clsx`, `tailwind-merge`, `@radix-ui/react-slot`
- **React Router v7** — routes declared in `src/router/AppRouter.tsx`

### Routing

All routes are registered in `src/router/AppRouter.tsx`. Adding a section = create the folder + register one `<Route>` there.

Current routes:

Public, outside `NavShell`:
- `/about` → `AboutPage`
- `/join` → `JoinPage`
- `/login`, `/signup`, `/recover`, `/reset`, `/verify` → auth pages (the reset/verify code is typed into a form field, not read from a URL param)

Split by session:
- `/` → `RootRoute` — **`AboutPage` for a guest, `NavShell` + `HomePage` for a
  seller.** It is not behind `ProtectedRoute`: `app.alkachof.mx` is the address
  being promoted, and a root that redirects a stranger to `/login` cannot be
  indexed, previewed or quoted. `AboutPage` is therefore served at two URLs and
  both declare `/` as canonical. See *Findability* below.

Public, inside `NavShell` (the header's guest variant):
- `/catalog/:catalogId` → `PublicCatalogPage` (visitor view of a catalog by id)

Protected (wrapped in `NavShell` + `ProtectedRoute`):
- `/catalog` → `CatalogPage` (owner's own catalog editor — resolved from the auth token, no id in the URL)
- `/product/:id` → `ProductPage`
- `/transactions` → `TransactionsPage` (the "Pedidos" tab — buyer/seller order history, product orders *and* service requests)
- `/requests` → redirect to `/transactions` (alias for notifications stored with a path that never shipped)
- `/profile` → `ProfilePage`
- `/chats` → `ChatListPage`

Protected, **outside** `NavShell` — these own the viewport, so there are no bottom tabs:
- `/map` → `MapSearchPage` (full-screen catalog search on a map)
- `/chats/new` → `ChatThreadPage` (the unsaved draft; the static segment wins over the param, so a real chat id never collides with it)
- `/chats/:chatId` → `ChatThreadPage`

- `*` → `NotFoundPage`

Note: each user owns exactly one catalog. `/catalog` (no id) is the owner editing their own catalog; `/catalog/:catalogId` is the public visitor view. **The shopping cart has no route** — it's a client-side drawer accessible from within the `PublicCatalogPage`.

### Notification deep links

The API owns the route shapes it sends in `notification.metadata.navigationUrl`
(`api/services/navigationUrlService.js` in `alkachof-api` — single file, single owner).
Orders and service requests both deep-link to the Pedidos page:

```
/transactions?highlight=<transactionId|requestId>&role=<buyer|seller>
```

`role` is the *recipient's* side of the deal — without it the page opens on Ventas and a
buyer's row isn't in the list it fetched. `useTransactionDeepLink` reads both params,
switches tabs, then scrolls to and pulses the card. **If a route shape changes here, change
`navigationUrlService.js` too** — already-stored notifications keep the path they were
created with, so retired paths need an alias route (see `/requests`).

### Sections pattern

Each feature lives in `src/sections/<name>/`:

```
sections/<name>/
├── <Name>Page.tsx      # route-level orchestrator component
├── components/         # section-local presentational components
└── hooks/              # section-local custom hooks
```

`<Name>Page.tsx` is the only file imported by the router. Everything else is internal to the section.

### Theming

CSS custom properties are defined in `src/index.css` using Tailwind v4's `@theme {}` block (e.g. `--color-primary`, `--color-muted-foreground`). Components reference these via Tailwind utilities like `bg-primary`, `text-muted-foreground`. Do not add a `tailwind.config.js` — extend the theme in `index.css` instead.

### Caching (TanStack Query)

Reads that **the owner also writes** go through `@tanstack/react-query`. Blueprint:
`blueprint.LocalCaching.md`.

- **`src/lib/queryKeys.ts` is the closed list of cache keys.** If a query is not in
  that file, it is not cached. Anything *another user* writes — the public catalog,
  questions, Pedidos, chat, notifications — is deliberately absent: those rows have
  a different staleness contract and must not inherit the defaults below.
- **`src/lib/queryClient.ts` inverts every library default** — `staleTime: Infinity`,
  no refetch on focus / reconnect / mount, `retry: 1`. This app runs on a phone on
  mobile data, and the cached rows change only through mutations this client
  performs. Do not re-enable a refetch trigger without a reason in the PR. `gcTime`
  must stay longer than a session: with `refetchOnMount: false`, a collected entry
  refetches on the next mount and silently undoes the cache.
- **A mutation writes its response into the cache; it does not invalidate.** The
  mutations already return the updated row — put it in the cache with
  `setQueryData`. An invalidation is an admission that the server changed something
  we cannot reconstruct; there is **no such path left in the app**, and a new one
  needs a reason in the PR.
- **Logout clears the cache** (`resetAppCache`, called from `logout` and from the
  401 give-up path in `api.ts`). Security, not housekeeping: the client is
  module-scope, so it outlives the React tree, and two users on one phone is an
  ordinary case for this product.
- **Tests build their own client per test** — `src/test/renderWithProviders.tsx`.
  Never share one: an entry written by an earlier test would satisfy a later one's
  query and the test would pass for the wrong reason.

#### Where the tokens live

`src/lib/auth.ts` is the only module that knows, and the four exports
(`getToken`, `getRefreshToken`, `setTokens`, `clearTokens`) are the only way to
reach them. They are **cookies** — `alk.token` and `alk.refreshToken`,
host-only, `path=/; SameSite=Strict`, `Secure` only over https (a `Secure`
cookie set over `http://localhost:5173` is discarded silently and `npm run dev`
could not log in). `src/lib/cookies.ts` owns that format and nothing else.

- **The cookie is not `HttpOnly`, and cannot be.** The API authenticates with an
  `Authorization: Bearer` header the client builds, so the token must be
  readable by JavaScript. **This is not an XSS mitigation** — script execution
  reads `document.cookie` as easily as any other client storage. What it buys is
  a browser-enforced expiry, so an abandoned device does not keep a live refresh
  token indefinitely; storage that survives Safari private mode; and the shape
  the real fix needs if the API ever sets `HttpOnly; Secure; SameSite` cookies
  itself, which is the only thing that would harden this against XSS.
- **Both cookies carry the refresh token's lifetime** (7 days, the API's TTL,
  re-armed on every `/refresh` since it rotates the pair). Not the access
  token's: `AuthProvider` seeds `hasSession` from `Boolean(getToken())`, so an
  access cookie that evaporated beside a live refresh token would boot the app
  as logged out with nothing left to call `/refresh`. The access token's real
  expiry is its `exp` claim — read by `getTokenExpiryMs`, enforced by the API.
- **`alk.session` in `localStorage` is not a credential and must not be
  deleted as dead weight.** It is a random id with no meaning to the API, whose
  *removal* is the only cross-tab signal that a session ended — cookies fire no
  `storage` event. `AuthContext`'s listener keys off it; `setTokens` and
  `clearTokens` are its only writers, so it cannot drift out of step.
- **A failed cookie write throws** (`CookieWriteError`). A cookie over ~4 KB is
  a no-op the browser does not report, which would surface as a login that
  appears to work and a next request that goes out unauthenticated. Tokens
  measure ~210 bytes today, so this is a tripwire, not a constraint.
- **`migrateLegacyTokens()` in `auth.ts` is scheduled for deletion.** It runs
  once at module scope to carry a signed-in seller across the deploy that
  introduced cookies. Delete it, and its test, one release after that ship.
- The persisted query cache (`alkachof.query`) lives in `localStorage` and stays
  there — it is megabytes at the wrong end of a 4 KB cookie limit, and unrelated
  to auth.
- **`auth.ts` is not the only cookie owner any more.** `alk.lastLoc` (the map's
  remembered position, `src/lib/lastLocation.ts`) is the second, and the split is
  the one `cookies.ts` documents: that module owns the *format*, each caller owns
  its own name, lifetime and meaning. It is not a credential, it is not cleared on
  logout — it says nothing about who was signed in — and unlike `setTokens` its
  write failure is swallowed.

**Shipped:** `/profile`, the owner's catalog and its items, and the account's
membership (the item cap — see *The catalog item cap* below), plus persistence
across reloads for the first of those. See `blueprint.LocalCaching.md` and
`blueprint.CachePersistence.md`.

`AuthProvider` backs `profile` with a query but its `AuthState` is unchanged, so
`useAuth()` consumers see nothing new. Two rules it encodes:

- **`logout` clears the client it was injected with**, not `resetAppCache()`. In
  the app they are the same instance; under a test that mounts its own provider
  the singleton is the wrong client. `resetAppCache()` is for `api.ts`, which has
  no context to read from.
- **Whether a session exists is React state, not a render-time `getToken()`.**
  Clearing the cache while an observer still reads `enabled: true` is a reason for
  it to refetch — a `/profile` call for a session that just ended.

#### The owner catalog entries

`src/sections/catalogs/hooks/useOwnerCatalog.ts` owns the pair. Home's "Mi
catálogo" tile and the catalog editor read the **same** two keys, so moving
between Inicio and Catálogo costs nothing and the editor's second visit skips its
spinner entirely.

- `EditCatalogProvider` is an adapter over those entries, not a store. Its
  exported `EditCatalogState` is unchanged, so its six consumers were untouched.
- **Every mutation there writes the API's response with `setQueryData`** —
  create, update and delete included. There is no `invalidateQueries` here, and
  none in the app.
- `useCatalogItems` is a dependent query — disabled until `useMyCatalog` yields
  an id. It reads the **authenticated** `/catalog/:id/items`; the public visitor
  view uses a different action and is not cached. Do not point it at this key.

#### Persistence (`src/lib/queryPersist.tsx`)

The profile, the viewer's subscriptions and the newest-catalogs showcase survive a
reload; nothing else does.

- **`PERSISTED_KEYS` is an allowlist, never "everything that succeeded".** Adding a
  key is a decision about staleness, not a performance tweak. The **owner's own**
  catalog and items are held back: nothing gates them, so a product deleted on
  another device would render here forever. Never persist Pedidos, chat,
  notifications, the catalog's **location** (editing it does not move the freshness
  stamp), or anything built on a third-party CDN url (those links expire).
- **A gate is what earns a key its place on disk, not ownership.** The
  newest-catalogs showcase is a public list and is persisted anyway, because it is
  gated twice over — see below. Its two companions are held back for the same
  reason the catalog's live stamp is: a restored live stamp equals the payload's
  own, and a gate that sees no change never asks.
- **A *public* catalog persists only while the viewer subscribes to it** — see the
  freshness section below. Subscription is the bound on blob size; persisting every
  shop a visitor opens would need an LRU.
- **The `buster` is `__CACHE_BUSTER__`, injected per build by `vite.config.ts`.**
  Nothing validates a rehydrated row's shape, so a cached type that gains a field
  would surface as a runtime error on the boot path. A hand-maintained version
  constant only works if every author remembers to bump it; deriving it from the
  build makes that impossible to forget. Do not replace it with a literal.
- **Restore is synchronous and hand-rolled on purpose.**
  `PersistQueryClientProvider` restores through a promise, and for that tick the
  profile query has no data — which `ProtectedRoute` reads as "not authenticated"
  and bounces a signed-in user to /login. `restoreFromDisk()` runs in a `useState`
  initialiser, before children render. The *write* half is still
  `persistQueryClientSubscribe`, so throttling and dehydration stay library-owned.
- **The blob is dropped on every session end** — `logout`, the 401 give-up path in
  `api.ts`, and a `storage` event from another tab. That last one is not optional:
  without it this tab re-persists the previous user's rows after a logout elsewhere.

#### Public catalog freshness (`GET /updated/:catalogId`)

Contract: `followup.LocalCacheApi.md`. Every catalog has one timestamp that moves
whenever anything a visitor can see about it changes — metadata, image, items, and
any question asked or answered. Reading it is ~80 bytes and needs no auth, which is
what makes someone else's shop cacheable at all.

`usePublicCatalogFreshness` owns the gate; `PublicCatalogContext` and `CatalogFaq`
hold the three payloads it covers, under the `queryKeys.publicCatalog(id)` prefix.

- **Compare for inequality, never ordering.** `!==`, not `>`. The stamp is the
  server's wall clock; if it ever steps backward, `>` pins the client to stale data
  permanently while `!==` self-heals on the next write.
- **`catalogSynced` records which stamp the cached payload matches, and is
  persisted with it.** A `useRef` would do within one mount but dies on reload, and
  a restored payload with no recorded stamp cannot be checked — the first change
  after a cold start would be missed entirely.
- **The *live* stamp (`catalogStamp`) is never persisted.** Restored, it would equal
  `catalogSynced`, the gate would see no change, and the server would never be
  asked. It must come from the network on every cold start.
- **`refetchOnMount: true` and `refetchOnWindowFocus: true` override the app
  defaults, and both are load-bearing.** With the app's `refetchOnMount: false` the
  entry would still be in memory from the last visit and nothing would ever ask the
  server again. **No interval poll** — a backgrounded tab polling a shop nobody is
  reading is the waste this feature removes.
- **There is no error case.** An unknown, deleted or never-edited catalog all answer
  `200` with the epoch; that is an ordinary comparison token, not "not found"
  (`GET /catalog/:id`'s 404 owns that). On a network failure keep serving the cache
  — a failed check is not evidence anything changed.
- **One stamp covers metadata, items and questions together.** Any change refetches
  all three; per-item stamps do not exist.
- **The catalog's location is not covered by the stamp**, so it is bounded by
  *time* instead: `staleTime` of 5 minutes in `useCatalogLocation`, and **never
  persisted** (`queryPersist` allows only the `public` and `synced` scopes), so the
  window cannot span a reload. A stale address is the one staleness here with a
  cost in the physical world. The gate does invalidate it when the stamp moves for
  another reason — belt and braces, not a guarantee. `followup.CatalogLocationStamp.md`
  is the ask to fix this properly; when it lands, delete `LOCATION_STALE_MS`, move
  the key under the `publicCatalog` prefix and allow the `location` scope on disk.

#### The newest-catalogs showcase (`GET /newest`)

Contract: `docs.NewestCatalogs.frontend.md`. Design record: `blueprint.NewestCatalogs.md`.
The 25 newest shops on the platform, rendered at the foot of Home's **Mis cosas** tab, below
the news. Both endpoints are public and ignore a token, so both actions pass
`authenticated: false`.

`useNewestCatalogs` (`src/sections/home/hooks/`) owns the gate and **mirrors
`usePublicCatalogFreshness`** — same situation, same answer: a list this user does not
write, made cacheable by a ~60-byte `GET /newest/updated`. Everything that is load-bearing
there is load-bearing here: `refetchOnMount` and `refetchOnWindowFocus` overridden **on**
for the stamp, `retry: 0`, **no interval poll**, and comparison for **inequality, never
ordering**. Three things are its own:

- **The row carries everything a card shows** — `alias`, `image`, `createdOn` — so there is
  **no follow-up read per catalog**. Fanning out `GET /catalog/:id` 25 times would spend the
  global rate budget (600 / 15 min, which `/newest` is counted by and `/newest/updated` is
  exempt from) on data already in hand, and none of those calls would be gated.
- **There is no `newestSynced` key, deliberately.** The public catalog needs one because
  `GET /catalog/:id` returns no stamp; `GET /newest` carries its own `updated`, so the
  baseline is a field of the payload — durable because the payload is persisted, and unable
  to drift out of step with it.
- **The stamp is `max(createdOn)`, so it misses two things** — a **removal** (a deletion
  cannot move a maximum forward) and an **edit to a listed shop** (naming a catalog or
  uploading its image moves that catalog's own stamp, not this one). So the payload also
  carries a `staleTime` plus the `refetchOnMount` override — the same remedy, for the same
  reason, as `useCatalogLocation`'s time bound. Do not hand-roll a `fetchedAt` either;
  React Query dehydrates `dataUpdatedAt`, so the bound survives a reload on its own.
  The removal is **not** fixable: there is no endpoint for it and none is planned, so do not
  try to detect one. The edit **is**, at the stamp — `followup.NewestCatalogsStamp.md` asks
  for it and the deployed gate needs no change to pick it up.
- **`NEWEST_MAX_AGE_MS` is 10 minutes, and that is a temporary overpay.** An hour was the
  shipped value and is still the right one for the removal case; ten minutes is priced for
  the edit case, so the placeholder card corrects itself while the seller who just fixed it
  is still looking. It costs one `GET /newest` per Home visit per user — and Home lands on
  the panel this block sits on, so that is close to one per app open, which is the thing the
  30-byte stamp read exists to save. **Raise it back towards an hour the day the stamp ask
  lands.** It is the only lever to touch before then; never the gate, and do not patch rows
  into `['newest','list']` from the catalog editor's mutations — that fixes one device and
  dies on the same day.

`queryKeys.newestChecked()` is a **loop guard, not a baseline**: the list and the stamp are
computed independently, so a stamp taken from a row the list filters out would never
reconcile, and an unguarded gate would refetch on every mount and focus forever. It holds
the live value already acted on, in the cache rather than a `useRef`, because Home remounts
on every visit to `/`. `NewestCatalogsFreshness.test.tsx` pins it.

The payload key is `['newest', 'list']` and **not `['newest']`**: `invalidateQueries` matches
by prefix, so a root-keyed payload would drag the stamp into every refetch. The gate also
passes `exact: true` — there is one payload here, so there is no subtree to invalidate.

There is **no error case on either endpoint**. An empty showcase answers `200` with the
epoch as its stamp; that is an ordinary comparison token, never "not found". A failed stamp
read changes nothing and a failed list refetch keeps the rows in hand — the section reads
`data` before `isError`, so the error block only appears when there is nothing to show.

### Findability (SEO, link previews, AI answers)

Strategy and the measured before/after: `blueprint.SEO.md`. **`app.alkachof.mx`
is the canonical host** — the address that gets ranked, shared and quoted.
`alkachof.mx` is reserved for a company site and redirects here (an ops change,
not in this repo).

The problem this solves, in one number: the served HTML contained **one word**
of readable text. Googlebot runs JavaScript, but the crawlers that matter most
here do not — WhatsApp, Instagram and Facebook preview bots, `ClaudeBot`,
`GPTBot`, `PerplexityBot` — so the entire product was, to them, the string
"Alkachof". Everything below exists to put words in the file.

- **`scripts/prerender.mjs` bakes `/` and `/about` into real HTML** at build
  time, from the SSR bundle `vite.ssr.config.ts` produces. `npm run build` runs
  client build → SSR build → prerender, in that order. It **fails the build on
  failure**, deliberately: a silent no-op ships the one-word page again, and the
  symptom only appears weeks later as a missing search result.
- **Anything prerendered must render with no session, no browser and no API.**
  That is the constraint on `AboutPage` and anything it imports. A hook that
  reads auth, `localStorage` or the network either crashes the build or bakes a
  signed-out error state into the HTML every crawler reads.
- **`src/lib/seo.ts` owns the tags, and two things write them** — the prerender
  at build time, `useDocumentMeta` at runtime. A client-side route change does
  not refetch the document, so without the hook every route after the first
  keeps the previous page's title. Changing a default means rebuilding, not
  reloading.
- **Never ship the bare brand as a `<title>`.** `alkachof` is one letter from
  `alcachofa` — artichoke — and engines substitute the vegetable against a deep
  commercial corpus. Every title pairs the name with the category.
- **`public/robots.txt` does not block AI crawlers.** That is a decision, not an
  oversight: for a brand nobody has heard of, being quotable is distribution.
  Note it does **not** `Disallow: /catalog` — the prefix would take the public
  `/catalog/:catalogId` view down with the owner's editor.
- **`api/catalog-preview.ts` gives a shared catalog link its own preview card.**
  `vercel.json` routes **only known crawler user-agents** there, so a real
  visitor never pays the extra API hop. It fails open to the generic shell,
  holds no token, and escapes every seller-authored value it interpolates — a
  shop name is free text going into an HTML attribute. Googlebot is
  deliberately absent from that list while catalog indexability is still an open
  product decision (`blueprint.SEO.md` §10).
- **`og:image` is never a third-party CDN url** — those links expire and a card
  built on one rots silently. The catalog's own image, or the static card.
- **`scripts/make-og-image.mjs` is run by hand, never in the build.** It shells
  out to `qlmanage` and `sips`, which are macOS-only; wiring it into
  `npm run build` would break the deploy. The PNGs are committed. It authors on
  a **square** canvas and crops, because `qlmanage` fits the longest side — a
  1200×630 source silently comes back zoomed 1.9× with the words off the edge.
- **Static files beat the SPA rewrite on Vercel** (the filesystem is checked
  first), which is why `public/` works at all. `/version.json` has always proved
  it.

Still open, and owned outside this repo: the apex/`www` redirect, Search Console
and Bing verification, and the seller-education content. `blueprint.SEO.md` §12
is the running order.

### Versioning

Every build says what it is, on two surfaces that can be read **without opening
the app** — `vite.config.ts`'s `alkachof-version` plugin owns both:

- **`<meta>` tags in `index.html`** — `app-version`, `build-sha`, `build-time`.
  View-source on app.alkachof.mx and the answer is there.
- **`/version.json`** — the same four fields, machine-readable, for a deploy
  check or an uptime probe. Emitted unhashed on purpose: a fingerprinted name
  would be unfindable.

The facts come from two clocks, and both halves are needed. `version` is
`package.json`'s, **owned by a human** and bumped with `npm version` — it is what
a release is called out loud. `sha` and `builtAt` are **derived from the build**
and so cannot be forgotten, which is what makes them trustworthy when it matters:
"0.4.0" covers every deploy made under it, and the sha names exactly one commit.
A build from a dirty tree is marked `-dirty`, because it corresponds to no commit
at all.

Rules:

- **nginx must not cache `/version.json` or `index.html`.** A confidently wrong
  answer from a week-old cache is worse than no endpoint. `Cache-Control:
  no-cache` on both; the hashed assets under `/assets/` stay immutable.
- **`__CACHE_BUSTER__` is now the build id** (`version+sha.timestamp`), so the
  persisted-cache buster and the version are the same fact. The timestamp is
  load-bearing — rebuilding one commit is ordinary, and the buster must differ on
  every build. Do not reduce it to the sha.
- **A build with no `.git` reports `sha: "unknown"` rather than failing.** The
  build may legitimately run from a tarball or a Docker context that excluded it.
- **Read the injected globals through `src/lib/version.ts`**, never directly —
  they are undefined under any runner that does not replicate the `define` block.
  `vitest.config.ts` pins all four to fixed strings so no assertion depends on
  the machine's git state.
- `logVersion()` prints one line at boot. It stays: view-source is not available
  on the phones this app runs on, and a remote-inspected console is how a build
  gets identified when a seller reports something.
- Nothing is shown to end users. If an "Acerca de" line ever wants it,
  `VERSION_LABEL` (`v0.1.0 (a1b2c3d)`) is the string.

### Path alias

`@/` maps to `src/` (configured in both `vite.config.ts` and `tsconfig.app.json`).

### Language

All text **visible to the end user** (labels, messages, placeholders, tooltips, error strings rendered in the UI) must be written in **Spanish**. The target audience is Latin American users. Use `es-MX` locale for formatting (e.g. currency).

Everything developer-facing stays in English: code identifiers, comments, variable names, file names, test descriptions, and log messages.

### Testing

**Stack:** Vitest + React Testing Library + jsdom. Setup file at `src/test/setup.ts` (imports `@testing-library/jest-dom`).

**Commands:**
```bash
npm test          # single run
npm run test:watch  # watch mode
```

**File location:** co-locate tests inside the section under `__tests__/`:
```
sections/<name>/
└── __tests__/
    └── <Name>Page.test.tsx
```

**Strategy:** Test at the page level by rendering `<NamePage>` inside a `MemoryRouter`. Mock action modules with `vi.mock` — never mock the context or individual components. Assert on DOM output (text, roles), not component internals.

**Do not test** presentational components in isolation — the page-level integration test covers their output.

**Test descriptions** stay in English (developer-facing).

### Component locations

Key components and their file paths for quick reference:

| Component | Path |
|-----------|------|
| `PublicCatalogPage` | `src/sections/publicCatalog/PublicCatalogPage.tsx` |
| `CatalogJumbotron` | `src/sections/publicCatalog/components/CatalogJumbotron.tsx` |
| `CatalogItemList` | `src/sections/publicCatalog/components/CatalogItemList.tsx` |
| `ProductDetailDialog` | `src/sections/publicCatalog/components/ProductDetailDialog.tsx` |
| `CatalogFaq` | `src/sections/publicCatalog/components/CatalogFaq.tsx` |
| `PublicCatalogContext` | `src/sections/publicCatalog/context/PublicCatalogContext.tsx` |
| `CartDrawer` | `src/sections/cart/components/CartDrawer.tsx` |
| `GuestCheckoutPrompt` | `src/sections/cart/components/GuestCheckoutPrompt.tsx` |
| `TransactionsPage` | `src/sections/transactions/TransactionsPage.tsx` |
| `TransactionDetailDialog` | `src/sections/transactions/components/TransactionDetailDialog.tsx` |
| `MapSearchPage` | `src/sections/mapSearch/MapSearchPage.tsx` |
| `NewestCatalogList` | `src/sections/home/components/NewestCatalogList.tsx` |
| UI primitives | `src/components/ui/` (`button.tsx`, `card.tsx`) |
| Shared formatters | `src/lib/format.ts` (`formatPrice` cents→MXN, `formatDate` es-MX, `formatDistance` m/km) |

### Shopping cart section (`src/sections/cart/`)

The shopping cart is **entirely client-side**: items are added, updated, and removed without any backend calls. State persists in `localStorage` (key: `alkachof.cart`) across browser reloads. Only the `checkout` operation calls the backend.

**Architecture:**
- `CartProvider` wraps the whole app and manages cart state via `useCart()` hook
- Cart state is organized by catalog: `StoredCart` is `Record<string, CartLine[]>` (catalogId → items)
- Only `checkout` makes a backend call via `checkoutCartAction`; all other operations are synchronous

**Operations (all from `useCart()`):**
- `addItem(item, quantity)` — adds or increments an item in the catalog's cart
- `setQuantity(catalogId, itemId, quantity)` — sets quantity to a value; quantity ≤ 0 removes the line
- `removeLine(catalogId, itemId)` — removes a single line item
- `clearCart(catalogId)` — empties the entire cart for a catalog
- `linesFor(catalogId)` — returns `CartLine[]` for a catalog (empty if no cart)
- `countFor(catalogId)` — returns total item count (sum of quantities)
- `checkout(catalogId)` — sends items to backend and clears the local cart on success

**CartDrawer component** is the UI that renders the shopping cart as a drawer (not a page). It's only visible when a user is on a catalog page.

### Public catalog & guest (unauthenticated) access

The public catalog (`/catalog/:catalogId`) is reachable without logging in. `PublicCatalogPage` sits inside `AuthProvider`, so its components use `useAuth()` to gate behavior:

- **Guests may browse and add items to the cart** — the cart is client-side (`localStorage`) and requires no account.
- **Checkout is the auth gate.** In `CartDrawer`, a guest who taps "Finalizar pedido" gets the `GuestCheckoutPrompt` dialog (encourages "Crear cuenta" / "Ya tengo cuenta", passing the catalog path as `location.state.from` so login returns them here). No checkout backend call is made for guests. Authenticated users check out normally.
- **The "Suscribirme" button (`CatalogJumbotron`) renders only for authenticated users** — hidden entirely for guests.
- **Questions (`CatalogFaq`) are read-only for everyone, owner included.** There is no answer or flag control anywhere in the section — answering is a separate effort. It renders the questions, keeps the "Haz una pregunta" form (auth-gated) and hides `inappropriate`-flagged questions from non-owners.

### Transactions section (`src/sections/transactions/`)

The "Pedidos" page (4th `NavShell` tab) lists the user's transactions split by role — **Compras** (buyer) and **Ventas** (seller) — with status-chip filtering, "Cargar más" pagination, and a per-transaction detail dialog. State lives in the `useTransactions` hook (role/filter/skip pagination, accumulates pages); no Context — it's a read-mostly page. `Transaction` is a domain type owned here (`types.ts`) and re-exported from `src/sections/cart/types.ts`.

It talks to these backend endpoints: `GET /transaction/all?role&status&limit&skip` and `GET /transaction/history?…` (both → `TransactionListResult`), plus `GET /transaction/:id/purchases` (→ `PurchaseLine[]`). Money is cents everywhere; format with `formatPrice`. Deferred (Phase 2): action buttons in the detail dialog wired to the existing `/transaction/:id` status/code/confirm endpoints.

#### The feed is filtered: active vs history (`OrdersScope`)

The API leaves **finished** orders (`DELIVERED`/`REJECTED`/`RETURNED` for products, `COMPLETED`/`REJECTED`/`CANCELED` for services) and ones with **no activity for 5 days** out of `/{entity}/all`, so this screen stays short without anything being deleted — an order belongs to both parties, so one side clearing their view must never destroy the other's record. `/{entity}/history` is the same shape over everything and is the **only** route to an archived row.

`useOrdersFeed` owns a single `scope: OrdersScope` (`'active' | 'history'`) and passes it to **both** halves, which must switch together — a screen showing active products beside archived services would be incoherent. The `ScopeToggle` in the page header flips it; the empty active list also offers a way in, and words itself as *"no tienes … activas"* rather than the history's absolute *"aún no has recibido …"*, because a user whose orders are all archived still has orders.

**Both halves paginate.** `/request/all` answers with a page envelope (`RequestListResult`) and at most `limit` rows, so nothing may treat that array as complete — read `total`. `useRequests` therefore accumulates pages exactly like `useTransactions`, and `loadMore` asks only the halves that still have rows (asking an exhausted one refetches its last page and duplicates rows). Both hooks dedupe on append via `appendNew`: skip-based paging over a dataset where rows can un-archive mid-session can legitimately hand back a row the client already holds.

The client **never** applies the archive rule itself — the server owns it, in `api/util/orderFeedQuery.js`, and no copy of it exists here or should. Read the API if you need to know what counts as archived. Full contract: `followup.OrdersFeedPagination.md`.

### The catalog item cap (per-account, and promotional codes)

A catalog holds a capped number of items, products and services **together** —
25 by default, 75 for a seller who redeemed a promotional code. Frontend guide:
`docs.PromoCodes.frontend.md`; wire contract: `followup.PromoCodesApi.md` in
`alkachof-api`. Note the guide's opening claims about this repo (no react-query,
a `src/mocks/` layer behind `IS_DEV_STAGE`) describe an **older** client and are
wrong; its §4 code sample predates `EditCatalogContext` becoming a cache
adapter. Everything else in it holds.

- **The cap is not a constant and must never be hardcoded.** It comes from
  `GET /membership`'s `maxItems`, through `useMembership()`
  (`src/sections/auth/hooks/`). `src/lib/catalogLimits.ts` no longer exports a
  number — only `remainingCatalogSlots(count, limit)` — and that deletion is the
  point: a literal 25 would be confidently wrong for exactly the sellers who
  redeemed a code. `maxItems` can also be **lower** than 25, so never clamp it
  or `Math.max` it with anything.
- **`itemLimit: null` means "not known yet" and must not collapse to a number.**
  `EditCatalogContext` exposes `itemLimit` and `isAtItemLimit`; while it loads,
  `ProductGrid` shows a bare count with no denominator and offers no free slots.
  The membership is deliberately **not** folded into the editor's `isLoading` or
  `error`: the counter is a courtesy, so an unreachable membership degrades to a
  missing number, never to a spinner or an error over the whole editor.
- **The server is what enforces it**: `catalogService.createItem` refuses the
  item past the cap with **403 `"Max items reached"`**, which
  `catalog/actions/createItem.ts` maps to *"Alcanzaste el límite de artículos de
  tu cuenta."* — keyed off the status, never the message. The sentence names no
  number, because this action does not know the account's.
- `ProductGrid` spends the cap three ways: the *"N / 25 artículos"* heading, the
  "Casilla libre" rows (up to four), and the *"Quedan N de 25 casillas"* line —
  every one of those numbers from the server — plus a sentence at the cap telling
  the seller to delete something.
- **The membership entry is cached and never persisted.** `queryKeys.membership()`
  is account-scoped and changed by exactly one thing this client does, so the
  `queryClient.ts` defaults are right; it stays out of `PERSISTED_KEYS` for the
  same reason the owner's own catalog does — nothing gates it, so an allowance
  changed server-side would render here forever.

#### Redeeming a code (`/profile`)

`RedeemPromoCard` (`src/sections/profile/components/`) is a card on **Mi perfil**,
not a route: a code is handed to a seller in person, so they are *told* where to
type it. A `/promo` route is the move the day the studio wants a sendable link.

- **`code` is a string of 8 digits, `type="text"` with `inputMode="numeric"`.** A
  leading zero is significant, and `type="number"` would eat it.
- **`redeemPromoCode` returns a discriminated union, not a throw** — six expected
  outcomes that each want different copy and a different answer to "can they
  retry?". All Spanish is keyed off `reason`. The one exception is the success
  message: `effectDescription` is authored per promotion **server-side** and is
  rendered verbatim, so wording can be fixed without a deploy. Never switch on
  `effectCode` to write our own.
- **`CONFLICT_REASONS` is the one fragile line**: three outcomes share 409 and
  only the English `message` tells them apart. It is contained in that action so
  a machine-readable `reason` in the error body changes nothing else — do not
  spread those strings into components. An unrecognised 409 reads as `claimed`,
  never `alreadyApplied`, which would claim a benefit the seller lacks.
- **`alreadyApplied` is good news and is styled as such** (`role="status"`, not
  `role="alert"`). The seller did nothing wrong and already holds what they were
  promised; a red box there reads as a bug in the product.
- **A rejected code is never consumed** — every server check runs before the code
  is marked claimed — so the field is cleared only for `claimed`, `retired` and
  `alreadyApplied`, and no copy may imply they burned it.
- **The length check runs client-side before the request, and that is not a
  nicety.** The endpoint is rate-limited on **failures**, 10 per 15 minutes,
  shared with `/login`, `/refresh`, `/reset` and `/phone/verify` — spending one on
  a code we can see is malformed could lock the seller out of signing in. For the
  same reason there is **no auto-submit** on the eighth keystroke. A 429 says
  "más tarde", never "you are blocked": Mexican carriers run CGNAT, so a seller
  can hit it through no fault of their own.
- **After a success the card re-reads the membership itself** and writes it with
  `setQueryData`. This is the one place in the app that needs a second request
  for a mutation's result — `POST /promo/redeem` deliberately does not answer
  with the new cap — and it is still not an `invalidateQueries`. It does not reach
  into the catalog context either; that tab reads the same cache entry.
- **There is no way to check a code without redeeming it, and none should be
  built.** Redeeming *is* the check: a lookup endpoint would be a free oracle for
  guessing the code space. There is also no list of redeemed promos, no way to
  revoke a benefit, no notification on redemption, and no admin composer for
  minting — codes come from `alkachof-admin`, by hand, in person.
- **`membershipType` drives nothing** and is never shown: `early-tester` is not a
  label anyone has designed. `broadcastAvailabilityCooldown` rides the same
  payload and the broadcast screen does not read it.

### Location-based catalog search (`src/sections/mapSearch/`)

A full-screen map for finding catalogs nearby, reached from a card at the top of Home's
**Comprar** panel (`MapSearchCard`, in `src/sections/home/components/`). Design record:
`blueprint.LocationBasedSearch.md`.

Shops come from `GET /location/lookup` — public, no auth. Contract:
`followup.LocationSearchApi.md`. The lookup is **one call per circle, not per drag**:
`useNearbyCatalogs` holds the point a call was made at (`P`, the starting point) and the radius
the **server echoed**, and asks again only when the map's centre leaves that circle.
`useMapSearchLocation` owns the fix and feeds it in; every settled viewport goes through the same
gate.

- **`REFETCH_AT_FRACTION` is the whole rule.** `1` refetches exactly when the centre leaves the
  loaded circle. The trade-off it accepts: at that moment the far half of the viewport is already
  outside the loaded area, so a steady pan shows a thinning edge for the second the request takes.
  The API's handover suggests 0.6–0.7 to keep a loaded margin, at the cost of more calls — one
  constant, if that trade is re-made.
- **Measure against `radiusMeters` from the response, never a local 7000.** The server clamps, and
  the default *is* the contract — which is also why the client sends `lat`/`lng` and nothing else:
  hardcoding `radius=7000` would mean a server-side change needs a client release.
- **The client keeps its own 10 s floor between lookups** (`MIN_CALL_INTERVAL_MS`). The server's
  budget is 6 per 60 s per IP and deliberately a different shape — Mexican carriers run CGNAT, so
  many real users share one address. A lookup under the floor is **deferred, not dropped** (nothing
  else will ask again until the user moves), and a newer viewport back inside the circle cancels
  the deferred one.
- **Coordinates are validated before they are sent.** A **400 counts against the rate budget**, so
  six malformed calls would lock the client out for a minute.
- **A 429 means "keep showing what you have".** Never an error state: the design is that a 7 km
  circle is already in hand, so the map goes *"· sin actualizar"* and `P` stays put so the next pan
  past it asks again. `availableAt` sets the floor; never retry tighter than the header says.
- **A 404 is terminal** — proximity search is off on that deployment (`LOCATION_SEARCH_ENABLED`).
  Say it once, never ask again, and offer no retry.
- **`results.length` is the number to display. Never `total`** — it counts rows *before* the
  active-seller filter, so it includes shops the API deliberately withheld. `truncated` is the only
  honest "there is more"; it cannot be derived from the other two.
- **An empty circle is a valid answer**, not a failure state.
- **Results are not cached and not in `queryKeys`.** The gate here is geographic, not temporal, and
  a persisted circle would keep drawing a seller who has since removed their pin.

**The coordinates are approximate on purpose** — snapped to a ~110 m grid so a nano-seller's home
address cannot be enumerated, and `distanceMeters` rounded to 100 m (`0` means "under 50 m").
Three consequences the UI must keep:

- **Never present a result as an address.** No "ubicado en", no reverse geocoding, and no "abrir
  en mi app de mapas" anywhere on this screen — `CatalogLocationDialog` does offer that, but it
  reads the catalog's *own* exact location, which the seller chose to publish.
- **`shopIcon` is a badge, not a teardrop pin**, and nothing auto-zooms to a marker at street
  level. A pointed pin claims a doorstep the data does not know. The round blue dot stays reserved
  for "you are here".
- **Two shops in one block collide on the same point.** `plotShops` pushes overlapping markers
  onto a small deterministic ring (18 m, well inside the grid) so neither is unreachable. It never
  de-duplicates by coordinate — `catalogId` is the identity.

**A pin is the catalog's own image**, through `shopIcon(resolveMediaUrl(shop.image))`:

- **`object-fit:contain`, never `cover`.** The golden rule holds at 40px exactly as `CatalogThumb`
  holds it at 44 — which is also why the badge is a rounded square: a contained image inside a
  circle is a thin band across the middle. A catalog with no image gets a bag glyph, drawn *behind*
  the image so a url that 404s uncovers it.
- **One icon object per url, cached in `mapIcons.ts`.** `Marker` compares `icon` by identity, so
  building a fresh `divIcon` per render would tear down and rebuild every marker's DOM — with up to
  200 shops on screen.
- **Leaflet injects `html` through `innerHTML`**, so the url is `encodeURI`'d *and* html-escaped.
  Both passes are needed: the first takes `"`/`<` out of play, the second stops a literal `&quot;`
  in a url from being decoded back into a quote by the parser.
- **The thumbnails are full-size catalog images** (the `catalogs` preset is 1600px) shown at 40px,
  so they carry `loading="lazy"` and `decoding="async"` and off-screen pins do not download. A
  thumbnail variant from the API is the real fix if a dense circle ever gets expensive.

**Tapping a pin navigates straight to `/catalog/:catalogId`** — client-side, so coming back lands
on the map with its circle still in hand. There is deliberately no intermediate card: the shop's
own page already carries its image, description and items, so a card on the map would be a second,
thinner copy of it. The pin's `title` is therefore the whole accessible name and carries the
distance (`Pan de Ana, a 1.1 km`), which is the only place `distanceMeters` is shown.

**The search field is still inert** (see below): `/location/lookup` has no `?q=`, and text search
is a different index and a different feature.

#### Being on the map is the seller's choice (`is_discoverable`)

`/location/lookup` returns a catalog only when its owner opted in **and** the row has a usable
pin. The flag lives on the **`Location`** resource, defaults to `false`, and the control is
`DiscoverabilityToggle` in the catalog editor's *Ubicación* block. Contract:
`docs.OptInMapDiscoverable.frontend.md`.

- **"Off" is not privacy, and the copy must never say it is.** It removes the shop from one
  endpoint's results. The public URL, the shared link and the QR keep working, and
  `GET /location/catalog/:id` is **public and ungated** — so the full address stays readable and
  `CatalogLocationDialog` still draws the exact pin on the shop's own page. That scope is
  **settled**: a seller publishing their catalog's location chose to, and this flag is not about
  taking it back. The destructive "take my address out of the product" control is still the
  two-null update (`followup.LocationSearchApi.md` §7), and it is a different thing.
- **Every seller starts off the map, and no migration will change that.** The flag defaults to
  `false` and **there is no backfill** — nobody is opted into being published by default. So do not
  build anything on an assumption that sellers arrive listed, and do not add a prompt nudging an
  unplaced or unlisted seller: the catalog is their sandbox, and the editor showing the state plus
  the way to change it is the whole of our job here. `docs.OptInMapDiscoverable.frontend.md` §9
  records these as decisions.
- **`setCatalogDiscoverable` is the only writer, and the flag is deliberately absent from
  `LocationInput`.** The API refuses the key on create and ignores it on `/location/:id/update`;
  keeping it off the address form's type is this client's half of that bargain, because a form
  posts every field it holds and a flag riding along would take a seller off the map whenever they
  fixed a typo in their street. `CatalogPage.test.tsx` pins the absence.
- **The 409 copy is ours, keyed off the status.** Every message the API returns is English and
  this is the one refusal a seller can cause, so `isMissingLocationError` reads
  `ApiError.status`, never the string — the same rule as `isCodeDestroyedError`.
- **Opting *out* is never gated.** `hasValidCoords` disables only the way *in*; a seller whose
  coordinates are unusable is exactly the one who wants off the map, and the API agrees.
- **The coordinate check is courtesy.** Search indexes a derived field the API does not expose, so
  a row can pass `hasValidCoords` and still earn a 409. That answer is the one that counts.
- **No new query key.** It rides `queryKeys.catalogLocation(id)` — already outside the
  `publicCatalog` prefix, time-bounded, and never persisted, which is what stops a seller who
  opted out on another device from reopening the editor to a switch that says *on*. The write does
  `setQueryData`; there is still no invalidation in this app.
- **The invitation line fires on first placement only**, not on every address save — nagging a
  seller who is deliberately off the map is the failure mode that rule exists to prevent.

- **`MIN_ZOOM` (12) is an abuse guard, not a style choice.** It bounds how much ground one
  viewport can cover (~14 km across), which is what keeps a pan-driven lookup proportionate to the
  7 km circle it is gating — and it bounds the bill the screen already has: OSM's public tile
  servers forbid heavy use, and a map at z=5 fetches tiles for a continent. Constants live in
  `mapView.ts` with the arithmetic. **Zooming out is not a bigger radius**: the API accepts up to
  50 km but a wider circle is a bigger, slower response, so the client stays on the 7 km default
  and lets the user pan.
- **There is deliberately no pan leash** (`maxBounds`). Panning to the next colonia is the
  gesture this screen exists for, and panning does not make one query larger — it makes queries
  more frequent, which is bounded by rate, not by a fence.
- **The map renders in every location state**, centred on `DEFAULT_CENTER` at `MIN_ZOOM` until a
  fix arrives. Never a blank screen and never a full-screen spinner: an empty map someone can
  pan beats a spinner, and a cold GPS fix takes seconds.
- **The recenter button never hides.** With a position known it is a pure map move; without one
  it asks again — the only way back for someone who tapped "block" by reflex. `unsupported` is
  terminal with **no** retry: a button that cannot change its own outcome is worse than no
  button.
- **`getCurrentPosition`, never `watchPosition`.** A watch drains battery to move a marker
  nobody asked to move, which is why the button exists.
- **The position is not a cache entry and is never sent.** Not in `queryKeys` (a GPS fix is
  neither an API read nor something a mutation writes back), and there is nothing to send it to.
- **The last fix is remembered in a cookie** (`alk.lastLoc`, owned by `src/lib/lastLocation.ts`),
  so a cold start opens near the user instead of on the fallback centre. It is a **hint for the
  first frame, not a location**: the live fix still arrives and the map flies to it, which turns a
  cross-country flight into a short pan. Three rules hold it in place — only a real device fix is
  ever written (never the fallback, never a viewport the user panned to), it is rounded to **3
  decimals (~110 m)** because a cookie is also written into the web server's access log on every
  page load, and it is **validated on read**, because `flyTo([NaN, NaN])` throws inside Leaflet and
  would take the screen down over a cosmetic optimisation. `saveLastLocation` never throws: a hint
  that cannot be stored costs one animation.
- **The hint does not draw the position dot.** The blue dot means "you are here"; a remembered
  position is where the map *looks*. It seeds `center`, never `coords`.
- **The search field is present and `disabled`, with a caption saying so.** An enabled input
  that accepts text and does nothing on Enter is the shape that produces bug reports. Its
  `value`/`onChange` are already lifted into the page, so wiring a real query is a change in one
  file. There is no `?q=` on `/location/lookup` — text search is a different index and a different
  feature — so do not word it as a global name search.
- **`src/lib/geolocation.ts` is the only module that asks for the device position**, and
  `src/lib/mapIcons.ts` the only one that builds a marker. Both are shared with the catalog's
  `LocationMapPicker`: the two screens must fail with the same sentence, and the reason Leaflet's
  default icon renders *invisible* under Vite needs exactly one home. `getDeviceLocation()`
  never rejects — it resolves `{ ok: false, reason }` so no caller has to guess which failure it
  caught inside a `catch`.

### Chat section (`src/sections/chat/`)

Private 1:1 conversations. Contract: `followup.ChatApi.md`. `ChatProvider` (mounted in
`AppRouter` inside `AuthProvider`) is the app-wide store: it loads `/chat/recent` on
login, clears on logout, and exposes everything through `useChat()` — the inbox
(`ChatListPage`, `/chats`) and the full-screen thread (`ChatThreadPage`,
`/chats/:chatId` and `/chats/new`) are both views over it.

- **REST is the source of truth**; sending is a REST POST rendered optimistically.
- **There is no second socket.** Live delivery rides the same `/live` connection
  notifications owns, through the in-process bus in `src/lib/liveEvents.ts`: the socket
  layer publishes, `ChatProvider` subscribes to `chatMessage`. Do not open another
  connection or couple the two providers. The socket is best-effort — history recovers
  everything on load — and a message from an unknown chat triggers a `syncChats` so a
  brand-new conversation appears in the inbox.
- **`findChatWith` is a pure lookup and `createChatWith` persists.** Call the second
  only at the moment of the first send, never on intent to chat, or a visitor who opens
  a thread and leaves strands an empty conversation on the seller's inbox.
- **The thread is outside `NavShell`** — a full-screen conversation has no bottom tabs.
- `type` ('incoming' / 'outgoing') is server-computed on history reads and **absent from
  the socket payload**; compute it from `sender` there (`LiveChatMessage`).

### Service requests (`src/sections/requests/`)

The exception to the sections pattern: **no page, no route.** `/requests` is an alias
onto Pedidos, and this folder is the library of service-request pieces that
`transactions` and `publicCatalog` import — `RequestCard`, `RequestDetailDialog`,
`RequestStatusBadge`, the `transitions.ts` status machine, and the `/request/*` actions.
The `ServiceRequestRow` type lives here and is read from Pedidos. See
`blueprint.ProductServiceType.md`.

### About and Join (`src/sections/about/`, `src/sections/join/`)

Two standalone public pages, both **outside `NavShell`**:

- `/about` → `AboutPage`, the product pitch. Its word list is placeholder content.
- `/join` → `JoinPage`, the invitation landing page: reads a catalog id from the query
  string, shows the seller's card and subscribes the visitor. Reuses
  `fetchPublicCatalog`, `useCatalogSubscription` and `CatalogNotFound` from
  `publicCatalog` rather than redeclaring them. See `blueprint.InvitationPage.md`.

### Notifications section (`src/sections/notifications/`)

App-wide live notifications (contract: `followup.LiveNotificationsApi.md`). `NotificationsProvider` (mounted in `AppRouter` inside `AuthProvider`) owns the list: on login it fetches `GET /notification/recent` (REST is the source of truth) and opens a best-effort **Socket.IO v4** connection to the `/live` namespace on the API origin (`connectLiveSocket` in `liveSocket.ts`, JWT via `auth.token`). `notification:new` prepends + toasts; every socket `connect` re-syncs from REST (missed events are not replayed); `connect_error: Unauthorized` refreshes the token and reconnects; logout disconnects. `markSeen` is optimistic (`POST /notification/:id/seen`, 404 drops the row).

Consumers: `useNotifications()` → `{ notifications, status, unseen, reload, markSeen }`. The `NavShell` header bell shows the `unseen` badge; `HomePage` renders the list via the presentational `NotificationList` (in `src/sections/home/components/`). The `Notification` type and `notificationLink()` (metadata → route) live in `actions/fetchNotifications.ts`. `liveSocket.ts` always attempts the connection: with no reachable API it retries in the background and the UI runs on the REST fetch alone, which is the source of truth either way.

### News feed (announcements)

Admin announcements, rendered on the dashboard by `NewsList` (in `src/sections/home/components/`).
Contract: `followup.NewsApi.md`. **Read-only, pull-only, and not a notification** despite looking
like one: no socket push, no `navigationUrl`, no seen state, and no delete affordance —
`NewsList.test.tsx:26` pins the absence, because an announcement is one global row and a trash
button here would either lie or remove it for every user.

`HomePage` loads it with `useAsyncSection(() => fetchNews(), opened['mis-cosas'])` — component
state, one fetch per mount, on first open of *Mis cosas*. The `News` type and the fetch live in
`sections/home/actions/fetchNews.ts`; the response envelope is `{ news }`.

**Announcements expire server-side** (each carries a `duration` in whole days that is never sent to
the client), so the feed shrinks on its own — a row present on one fetch may be gone from the next,
and that is not an error. The server is the only thing that decides what is live: never re-implement
the window here, and **never persist the feed**. It is deliberately absent from `PERSISTED_KEYS`,
and unlike a subscribed catalog it has no `GET /updated/:id` stamp to gate a stored copy with, so a
persisted feed would render expired — or admin-retracted — announcements indefinitely. Moving it
onto React Query needs an explicit `staleTime`; the `Infinity` default would hold an expired row for
a day.

**News is meant to join the cache system, but not yet.** `followup.NewsCacheStamp.md` asks the API
for a `GET /news/updated` stamp — the news equivalent of `GET /updated/:catalogId` — because a
retraction is precisely what a stamp-less cache would defeat. Until it ships the feed stays on
component state; the TODOs in `fetchNews.ts` and `src/lib/queryKeys.ts` (where the absence is
recorded) point at that document, and the plan for the day it lands is written down there.

There are **no news mutations**: `/news/create`, `/news/:id/update` and `/news/:id/delete` answer
404. `GET /news/:id` exists and has **no caller** — the list payload already carries the full
`message`, so `NewsDetailDialog` opens from data in hand. Unused is not dead: do not delete it from
the contract, and do not start calling it.

There is **no admin composer and never will be.** The API has no write route to build one against,
deliberately — an announcement reaches every user at once. Do not scaffold one.

### Newest catalogs showcase

The 25 newest shops on the platform, the last block on Home's **Mis cosas** tab — the panel
Home lands on — below *Noticias*. Design record: `blueprint.NewestCatalogs.md`; the caching
rules are in the Caching section above, and they are most of the feature.

**No page, no route and no section folder** — like the news feed, it is a Home block:
`actions/fetchNewestCatalogs.ts`, `hooks/useNewestCatalogs.ts` and
`components/NewestCatalogList.tsx`, all in `src/sections/home/`. Promoting it to
`src/sections/newestCatalogs/` is the move for the day it gets a route of its own, and not
before.

- **A blank name and a missing image are the normal case, not an error.** A catalog enters
  the showcase when its owner verifies their phone, before they have necessarily named or
  photographed it. Rows go through `publicCatalogName` (the **public** voice — the owner's
  "Mi" would be someone else's shop) and `CatalogThumb`'s own placeholder, and **neither
  fallback is ever written back**. `image` goes through `resolveMediaUrl`.
- **An empty showcase is a valid answer**, not a failure state: a new environment, one where
  the backend's backfill has not run, or a production where every listed seller is
  deactivated at once.
- **A card links to `/catalog/:catalogId`**, never `/join?catalogId=…` — that one is for a
  cold arrival scanning a printed QR, and someone already inside the app is not that.
- **All 25 rows, no client-side cap and no "ver todos".** The cap is the server's and the
  response is the whole list; there is no pagination and nothing to page to.
- **The showcase is not gated on `is_discoverable`** — that is the map's flag and the map's
  only. A seller cannot opt out of the showcase; nothing in the UI may imply they can.
- **Not on `AboutPage`.** Anything prerendered must render with no session, no browser and
  **no API** (see *Findability*), so putting a live list there would fail the build.

### Environment

There is no mock layer. Every environment — dev included — runs against a real
API, and `npm run dev` needs one reachable at `VITE_API_BASE_URL`. Point
`.env.development` at whichever API you are working against — a local
`alkachof-api` on `http://localhost:3001`, or the deployed one it currently
holds. There is no offline mode: without a backend the app does not work.

**Adding a new action is therefore one step:** write the `api()` call. There is
no paired file to create, no flag to branch on, and nothing to register in a
barrel.

**Do not reintroduce a mock layer.** If offline development is wanted, it
belongs at the network boundary (MSW), as its own decision with its own
blueprint — never as a branch inside every action, which is what this codebase
had and paid for.

Tests are unaffected by any of this: they `vi.mock` the action module directly,
which replaces it before any network call is reached.

## Golden rules

### Image display

Images are the primary marketing channel for sellers. Violating these rules degrades the product.

- **Never use `object-cover`** on product images — it crops content.
- **Never apply a fixed height** to an image container — it forces blank space or cropping when the aspect ratio doesn't match.
- **Always use `object-contain` + `w-full`** so the image scales to fit its column width while preserving its natural aspect ratio and expanding the container vertically.
- For dialogs showing enlarged product images: cap the dialog at `max-h-[90vh]` with `overflow-y-auto` so very tall images remain scrollable without overflowing the viewport.

### Image uploads

Every pick is shrunk on the client before it is sent (`src/lib/resizeImage.ts`),
so a 5 MB phone photo leaves the device at ~150 KB. This saves the user's upload
bandwidth on mobile data and keeps the resize work off the cheap VPS.

- **`ImageUploadField` requires a `preset`** — `profiles` (512² square crop),
  `products` (1200) or `catalogs` (1600). It bounds the pick in *both* modes:
  upload-now and deferred (`onFileSelect`), because a deferred file is submitted
  as-is by its parent form.
- **Optimising is a visible phase.** The field shows *"Optimizando imagen para
  internet…"* while it shrinks, because on a low-end phone this takes seconds and
  would otherwise look like a frozen picker. The work does not block the UI — the
  decode runs off the main thread and the encode is async.
- **A form containing an image field must disable its submit while the field is
  busy.** Pass `onBusyChange` and fold it into the button's `disabled`. In
  deferred mode the resized file *is* what the form sends, so saving mid-optimise
  submits without the image. `ItemFormDialog` and `EditCatalogScreen` do this;
  `ProfilePage` needs no guard because its image persists on its own endpoint
  with no adjacent submit.
- **`src/lib/imagePresets.ts` mirrors the API's `CONSTANTS.IMAGE`** in
  `alkachof-api/api/constants/constants.js`. Keep the two in step.
- **`resizeImage` never throws.** Every failure path — no `createImageBitmap`, a
  codec the canvas cannot encode, a HEIC the browser cannot decode — returns the
  original file. The API re-encodes whatever it receives, so this stays a pure
  optimisation. **Never assume an uploaded file is already bounded.**
- Output is WebP, and the API accepts JPEG/PNG/WebP. Bad uploads answer 400 with
  a readable message.

### Product grid layout

Use a **CSS `columns-2`** masonry layout (not `grid grid-cols-2`) for product lists. This stacks items down each column so cards with different image heights never leave trailing blank cells.

```tsx
<ul className="columns-2 gap-3">
  <li className="mb-3 break-inside-avoid"> … </li>
</ul>
```

### Test data.
Data has been seeded for testing the UI
Public Catalog available ids: 6a0365fdf74fdcb617a8a5b6, 6a0365fdf74fdcb617a8a5c3, 6a0365fdf74fdcb617a8a5d0

Users/Passwords:    user@admin.com / password
                    user2@admin.com / password
                    user3@admin.com / password


