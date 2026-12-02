/**
 * How many items one catalog may hold — **a per-account number the server owns,
 * not a constant.**
 *
 * It used to be `MAX_CATALOG_ITEMS = 25`, mirrored from the API's
 * `CONSTANTS.CATALOG.MAX_ITEMS` the way `imagePresets.ts` still mirrors its
 * constants. A redeemed promotional code can now raise it (to 75 today), and an
 * account can legitimately carry a number *below* 25, so a literal here would
 * be confidently wrong for exactly the sellers who paid attention. The
 * authority is `GET /membership`'s `maxItems`, read through
 * `useMembership()` — there is nothing left to mirror, which is why the
 * constant is gone rather than merely unused.
 *
 * The server is still what enforces it: `catalogService.createItem` refuses the
 * item past the cap with `Max items reached`, which `createItem` maps to
 * readable copy. Everything here is courtesy — it exists so a seller is told
 * what fits *before* they pick, rather than after.
 *
 * The cap counts **products and services together**. If the editor ever splits
 * the two lists, the count passed here must still be the total.
 */

/**
 * How many more items this catalog can take.
 *
 * `limit` is `null` while the membership is loading, and the answer is then
 * `0` — not a guessed 25. Every caller uses this to decide whether to *offer*
 * something, so zero means "offer nothing yet", which is the safe reading: the
 * alternative invites a seller into a slot that may not exist.
 *
 * Never negative. A catalog can end up over its cap — the allowance was
 * lowered, an admin wrote rows directly — and "you may add -2" is worse than a
 * plain zero.
 */
export function remainingCatalogSlots(itemCount: number, limit: number | null): number {
  if (limit === null) return 0
  return Math.max(0, limit - itemCount)
}
