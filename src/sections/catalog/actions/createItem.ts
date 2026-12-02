import { api, ApiError } from '@/lib/api'
import type { ItemType } from '@/lib/item'
import type { Item } from '@/sections/publicCatalog/actions/fetchCatalogItems'

export type NewItemData = {
  catalogId: string
  name: string
  description: string
  /** Price in cents. */
  price: number
  /** The image file itself — uploaded in the same multipart request. */
  image: File | null
  /**
   * Creation is the only chance to set this: the backend rejects any later
   * change. Optional on the wire (omitting it yields a product), but the form
   * always supplies it.
   */
  type: ItemType
}

/**
 * The cap, in the seller's language.
 *
 * The server answers **403 `"Max items reached"`** when the account is full,
 * and left alone that surfaced in the item form as an unknown error — the worst
 * version of the one failure a seller can actually hit. The number is
 * deliberately absent from the sentence: it is per-account now, this action
 * does not know it, and `ProductGrid` is already showing it two lines away.
 *
 * Keyed off the status and not the message, the same rule as
 * `isCodeDestroyedError`. 403 on this endpoint has exactly one cause — it is
 * the owner's own catalog, resolved from their token, so there is no
 * "somebody else's catalog" reading of it to confuse this with.
 */
const AT_ITEM_LIMIT = 'Alcanzaste el límite de artículos de tu cuenta.'

export async function createItem(data: NewItemData): Promise<Item> {
  const { catalogId, image, name, description, price, type } = data
  // The endpoint is multipart: the file rides along under the `image` field and
  // the text fields sit next to it. There is no separate upload call.
  const form = new FormData()
  if (image) form.append('image', image)
  form.append('name', name)
  form.append('description', description)
  form.append('price', String(price))
  form.append('type', type)
  try {
    const result = await api<{ item: Item }>(`/catalog/${catalogId}/item/add`, {
      method: 'POST',
      body: form,
    })
    return result.item
  } catch (err) {
    // Throw-based on purpose: the item form already has an error path and every
    // caller is inside it. Only the message improves.
    if (err instanceof ApiError && err.status === 403) throw new ApiError(AT_ITEM_LIMIT, 403, err.body)
    throw err
  }
}
