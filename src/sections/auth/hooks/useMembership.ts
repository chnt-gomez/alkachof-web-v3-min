import { useQuery, useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/lib/queryKeys'
import { fetchMembership, type Membership } from '../actions/fetchMembership'

/**
 * The account's entitlements, as one shared cache entry.
 *
 * It lives in `auth/hooks/` rather than inside either consumer because it has
 * two, in different sections: the catalog editor needs `maxItems` to show the
 * seller what still fits, and the promo card on `/profile` needs it to show the
 * number that just changed. A copy in either would be a second source of truth
 * for the cap.
 *
 * `enabled` exists for the same reason it does on `useMyCatalog`: the entry is
 * account-scoped, so a query must not be live for a session that has ended.
 */
export function useMembership(enabled = true) {
  return useQuery({
    queryKey: queryKeys.membership(),
    queryFn: fetchMembership,
    enabled,
  })
}

/**
 * Re-reads the membership and writes it into the cache.
 *
 * Called after a successful redeem, which is the only thing in the app that
 * changes the cap. It is a **refetch written back with `setQueryData`**, not an
 * `invalidateQueries`: there is no invalidation anywhere in this app, and the
 * reason this needs a second request at all is narrow and worth naming —
 * `POST /promo/redeem` deliberately does not answer with the new cap, so unlike
 * every other mutation here there is no row in hand to write.
 */
export function useRefreshMembership() {
  const queryClient = useQueryClient()
  return async function refreshMembership(): Promise<Membership> {
    const membership = await fetchMembership()
    queryClient.setQueryData<Membership>(queryKeys.membership(), membership)
    return membership
  }
}
