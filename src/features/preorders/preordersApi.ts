import { httpClient } from 'src/shared/api/httpClient'
import { toQuery } from 'src/shared/api/crudApi'
import type {
  PreOrder,
  PreOrderCreate,
  PreOrderListParams,
  PreOrderSummary,
  ReviewLink,
  ReviewLinkInfo,
} from './types'

const BASE = '/api/v1/preorders'

export const preordersApi = {
  // `status` may be an array → repeated params (?status=a&status=b); `toQuery` handles that.
  // Every param must be named in this destructure or `toQuery` never sees it.
  list: ({
    status,
    clientId,
    branchId,
    search,
    createdFrom,
    createdTo,
    sort,
    offset = 0,
    limit = 20,
  }: PreOrderListParams = {}) =>
    httpClient.list<PreOrderSummary>(
      `${BASE}/?${toQuery({
        status,
        clientId,
        branchId,
        search,
        createdFrom,
        createdTo,
        sort,
        offset,
        limit,
      })}`,
    ),
  get: (id: number) => httpClient.get<PreOrder>(`${BASE}/${id}`),
  create: (data: PreOrderCreate) => httpClient.post<PreOrder>(`${BASE}/`, data),
  update: (id: number, data: Partial<PreOrderCreate>) =>
    httpClient.put<PreOrder>(`${BASE}/${id}`, data),
  // Corrects the client of an open quote. Its own PATCH, never part of «Actualizar cotización»: the
  // review link stays and shows the new client.
  changeClient: (id: number, clientId: number) =>
    httpClient.patch<PreOrder>(`${BASE}/${id}/client`, { clientId }),
  // Corrects the branch of an open quote (raised in the wrong one). Same shape: the status and the
  // review link stay, and the order a confirm creates is born in the new branch.
  changeBranch: (id: number, branchId: number) =>
    httpClient.patch<PreOrder>(`${BASE}/${id}/branch`, { branchId }),
  remove: (id: number) => httpClient.delete<null>(`${BASE}/${id}`),
  // Answers with the SUMMARY, not the detail: the endpoint deliberately skips the recompute so the
  // wait lands on the destination page (which has a loading state) instead of on the button.
  duplicate: (id: number) => httpClient.post<PreOrderSummary>(`${BASE}/${id}/duplicate`),
  createReviewLink: (id: number) => httpClient.post<ReviewLink>(`${BASE}/${id}/review-link`),
  getReviewLinkInfo: (id: number) => httpClient.get<ReviewLinkInfo>(`${BASE}/${id}/review-link`),
}
