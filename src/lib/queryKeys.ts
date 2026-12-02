/**
 * Every cache key in the app.
 *
 * Keys are built here and nowhere else, so two call sites can never disagree on
 * one — the whole point of the cache is that the Home tile and the catalog
 * editor land on the *same* entry. They are hierarchical so a prefix can
 * invalidate a subtree.
 *
 * **If a query is not in this file, it is not cached.** Anything owned by
 * somebody else — the public catalog, questions, orders, chat — is deliberately
 * absent: those rows have a different staleness contract and must not inherit
 * the defaults in `queryClient.ts`.
 */
export const queryKeys = {
  /** The authenticated user's own profile. */
  profile: () => ['profile'] as const,
  /** The authenticated owner's catalog — every user has exactly one. */
  myCatalog: () => ['catalog', 'mine'] as const,
  /** The items of one catalog, owner view. */
  catalogItems: (catalogId: string) => ['catalog', catalogId, 'items'] as const,
  /** The viewer's own subscription rows. Owner-owned: only this client writes them. */
  subscriptions: () => ['subscriptions'] as const,
  /**
   * The authenticated account's entitlements — today, the item cap behind
   * `GET /membership`.
   *
   * It earns a key on the same terms `profile` does: account-scoped, read on a
   * screen the owner returns to, and changed by exactly one thing this client
   * does — redeeming a promo code. So the defaults in `queryClient.ts` are
   * right, and the redeem writes the fresh row back with `setQueryData` rather
   * than invalidating. (`POST /promo/redeem` does not answer with the new cap,
   * so that write is a second `fetchMembership`, not the mutation's response —
   * the one place in the app where it has to be.)
   *
   * **Never persisted.** Nothing gates it, exactly like the owner's own catalog
   * and for the same reason: an allowance changed server-side would render here
   * forever. One read per cold start is the whole cost.
   */
  membership: () => ['membership'] as const,

  /* --- Someone else's shop ------------------------------------------------
   *
   * The public catalog is the one cached thing this user does not write, so it
   * cannot use the defaults in `queryClient.ts`. It is safe to cache only
   * because `GET /updated/:id` makes "did anything change?" a ~80-byte question
   * — see `usePublicCatalogFreshness`.
   *
   * `publicCatalog(id)` doubles as the invalidation **prefix** over exactly the
   * three payloads the stamp covers together — metadata, items and questions.
   * One stamp, one invalidate.
   */
  publicCatalog: (catalogId: string) => ['catalog', 'public', catalogId] as const,
  publicCatalogItems: (catalogId: string) => ['catalog', 'public', catalogId, 'items'] as const,
  publicCatalogQuestions: (catalogId: string) =>
    ['catalog', 'public', catalogId, 'questions'] as const,

  /**
   * The freshness stamp as the server currently reports it. A **sibling** of the
   * payload prefix, not a child: nested under it, every payload invalidation
   * would also refetch the stamp and get the same value back — one wasted
   * request per change, forever.
   */
  catalogStamp: (catalogId: string) => ['catalog', 'stamp', catalogId] as const,

  /**
   * The stamp the *currently cached payload* was fetched against.
   *
   * This is the handoff's rule 2 ("store the stamp with the payload") made
   * durable. A `useRef` would do within one mount, but it dies on reload — and a
   * restored payload with no recorded stamp cannot be checked, so the first
   * change after a cold start would be missed entirely. Persisted alongside the
   * payloads, in the same atomic blob, so the two can never disagree.
   */
  catalogSynced: (catalogId: string) => ['catalog', 'synced', catalogId] as const,

  /**
   * A catalog's location. Its own scope, and deliberately **outside** the
   * `publicCatalog` prefix, because it is the one visitor-facing thing the
   * freshness stamp does not cover: editing a location does not move the stamp
   * (`followup.CatalogLocationStamp.md` is the ask to fix that).
   *
   * So it is bounded by time instead of by the stamp, and it is **never
   * persisted** — a wrong address is the one staleness here with a real-world
   * cost, and a reload must always re-read it. See `useCatalogLocation`.
   */
  catalogLocation: (catalogId: string) => ['catalog', 'location', catalogId] as const,

  /* --- The newest-catalogs showcase --------------------------------------
   *
   * Public, global, and not owned by this user — the same position the public
   * catalog is in, so the same shape of answer: a ~60-byte `GET /newest/updated`
   * is what makes the list cacheable, and a time bound catches the one thing
   * that stamp cannot see (a removal — see `useNewestCatalogs`).
   *
   * Nested under one root for readability only: the three are **siblings**. The
   * list is `['newest', 'list']` and not `['newest']` because `invalidateQueries`
   * matches by prefix — keyed at the root, every list invalidation would also
   * refetch the stamp and get the same value back, which is one wasted request
   * per change, forever.
   */
  /**
   * The 25 rows, plus the stamp they were built from. The only one of the three
   * that is persisted: it is gated two ways (the stamp for an addition, a
   * `staleTime` for a removal).
   *
   * There is deliberately no `newestSynced` companion. The public catalog needs
   * one because `GET /catalog/:id` returns no stamp, so its baseline has to be
   * inferred and stored beside it; `GET /newest` carries its own `updated`, so
   * the baseline is a field of this payload — durable because this is persisted,
   * and incapable of drifting out of step because there is nothing to keep in
   * step with.
   */
  newestCatalogs: () => ['newest', 'list'] as const,
  /**
   * The showcase stamp as the server currently reports it. **Never persisted**:
   * restored, it would equal the payload's own stamp, the gate would see no
   * change, and the server would never be asked — which is the one thing it must
   * always do.
   */
  newestStamp: () => ['newest', 'stamp'] as const,
  /**
   * The live stamp the gate has already refetched against — a loop guard, not a
   * baseline.
   *
   * The two endpoints are computed independently, so if they ever disagree
   * permanently (a row the list filters out but the stamp was taken from), an
   * unguarded gate would refetch on every mount and focus forever. Held here
   * rather than in a `useRef` because Home remounts on every visit to "/".
   * Never persisted: that would silence the gate in the case it exists for, and
   * rebuilding it costs at most one request per cold start.
   */
  newestChecked: () => ['newest', 'checked'] as const,

  /* --- Deliberately absent: the news feed ---------------------------------
   *
   * TODO(cache): admin announcements stay on component state (`useAsyncSection`
   * in `HomePage`) until the API grows a freshness endpoint for them —
   * `followup.NewsCacheStamp.md` is the ask.
   *
   * They cannot use the defaults in `queryClient.ts`. News changes on a clock
   * this client cannot see: an announcement expires when its server-side
   * `duration` runs out, or the moment an admin retracts it, and neither event
   * is anything the user did here. With `staleTime: Infinity` a retracted
   * announcement would keep rendering for a whole `gcTime`; on disk it would
   * render forever. One fetch per mount is not an oversight — it is what makes
   * an expiry observable at all.
   *
   * Adding a key here therefore means picking a real `staleTime` and writing
   * down why, the way `queryClient.ts` asks — or better, waiting for the stamp
   * and gating it the way `publicCatalog` is gated.
   */
}
