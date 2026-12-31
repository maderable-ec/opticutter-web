import type { ListSort } from 'src/shared/components/FilterSortSection'

// What a work bills by: the count its code says, per piece (`2P (L)`); each piece; each assembly of
// `assemblyLayers`; or nothing on its own.
export type ServiceCharge = 'manual' | 'count' | 'piece' | 'assembly'

export interface AdditionalService {
  id: string
  name: string
  price: number
  isActive: boolean
  // Work the shop does on a piece, written on the cut list by its `code`; false = only a charge.
  createsWork: boolean
  code: string | null
  chargeBy: ServiceCharge
  assemblyLayers: number | null
}

export interface AdditionalServicePayload {
  name: string
  price: number
  isActive: boolean
  createsWork: boolean
  code: string | null
  chargeBy: ServiceCharge
  assemblyLayers: number | null
}

export interface AdditionalServiceListParams {
  search?: string
  // Omit to list active and inactive alike (what the catalog admin needs).
  isActive?: boolean
  sort?: ListSort
  offset?: number
  limit?: number
}
