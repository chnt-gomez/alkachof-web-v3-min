import { api } from '@/lib/api'

/**
 * The calling account's entitlements.
 *
 * It lives in `auth/actions/` rather than beside the catalog because a
 * membership is an account entitlement, not a property of the catalog — the
 * endpoint takes no id and resolves the caller from the token, the same as
 * `fetchProfile`. The catalog editor is only its largest consumer.
 */
export type Membership = {
  /**
   * `null` when the account has no membership row stored yet. **Nothing
   * branches on it** — it is here because it is on the payload, and
   * `early-tester` is not a label anyone has designed for users to read.
   */
  membershipType: string | null
  /**
   * ISO 8601, or null. Not a new feature: the broadcast screen has its own
   * flow and does not read this. Here because it is on the document.
   */
  broadcastAvailabilityCooldown: string | null
  /**
   * How many items — products **and** services together — this account may
   * publish.
   *
   * Always a number: the server resolves the platform default for accounts
   * with no stored allowance, so there is nothing to default to here and a
   * missing field is not a signal. It can legitimately be **lower** than the
   * old 25, so never clamp it or `Math.max` it with anything.
   */
  maxItems: number
}

/** GET /membership — the caller is resolved from the auth token. */
export async function fetchMembership(): Promise<Membership> {
  const data = await api<{ membership: Membership }>('/membership')
  return data.membership
}
