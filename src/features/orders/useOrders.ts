import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ApiError } from 'src/shared/api/types'
import { ordersApi } from './ordersApi'
import type {
  OrderListParams,
  UpdateStatusPayload,
  AddPaymentPayload,
  AssociateInvoicePayload,
  ActivityPayload,
  ActivityType,
  PauseActivityPayload,
  ChangeBranchPayload,
  ChangeClientPayload,
  CuttingPlan,
  MarkPieceResponse,
  SetPriorityPayload,
} from './types'

const WORKSHOP_QUEUE_KEY = ['orders', 'workshop-queue'] as const

// Every minute, like the listing: «hace 12 min» reads the clock at render, and a saw that stopped
// should turn red without a reload.
export const useProductionStatus = (branchId?: number) =>
  useQuery({
    queryKey: ['orders', 'production-status', { branchId }],
    queryFn: () => ordersApi.productionStatus(branchId),
    refetchInterval: 60_000,
  })

export const useOrders = (params?: OrderListParams) =>
  useQuery({
    queryKey: ['orders', params],
    queryFn: () => ordersApi.list(params),
    // Every filter edit and page turn is a new query key. Without this the table is torn down to a
    // spinner on each one — the list flashes away under the very toolbar being used to narrow it.
    placeholderData: keepPreviousData,
    // The elapsed-time notes read `Date.now()` at render, so without a refetch they freeze at
    // whatever they said when the page loaded — and this is now a screen people watch.
    refetchInterval: 60_000,
  })

// How many orders a set of filters would return, without the rows: the phone filter sheet's
// "Ver 37 órdenes". The endpoint has no count-only mode, and one row is the cheapest page that
// still carries `pagination.total`. Keyed apart from the listing so it never serves a page of rows.
export const useOrdersTotal = (params: OrderListParams, enabled: boolean) =>
  useQuery({
    queryKey: ['orders', 'total', params],
    queryFn: () => ordersApi.list({ ...params, offset: 0, limit: 1 }),
    select: (res) => res.pagination.total,
    enabled,
    // The previous count stays on the button while the next one loads, rather than blinking back
    // to "Ver resultados" on every tap.
    placeholderData: keepPreviousData,
  })

export const useOrder = (id?: string) =>
  useQuery({
    queryKey: ['orders', id],
    queryFn: () => ordersApi.get(id as string),
    enabled: !!id,
  })

export const useUpdateOrderStatus = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: UpdateStatusPayload }) =>
      ordersApi.updateStatus(id, data),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: ['orders', id] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
      void qc.invalidateQueries({ queryKey: WORKSHOP_QUEUE_KEY })
    },
  })
}

// Rebalancing: moves an order to another branch before the workshop starts cutting.
export const useChangeOrderBranch = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: ChangeBranchPayload }) =>
      ordersApi.changeBranch(id, data),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: ['orders', id] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
      void qc.invalidateQueries({ queryKey: WORKSHOP_QUEUE_KEY })
    },
  })
}

// Correcting the client of a confirmed order. Its quote moves along on the server, so the quotes are
// refreshed too: the quote's detail reads the client off its own record.
export const useChangeOrderClient = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: ChangeClientPayload }) =>
      ordersApi.changeClient(id, data),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['orders'] })
      void qc.invalidateQueries({ queryKey: ['preorders'] })
    },
  })
}

// Priority attention: sales' exception to the workshop's FIFO. Invalidating the board key is the
// point of the mutation — that is the list whose ORDER the flag changes.
export const useSetOrderPriority = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: SetPriorityPayload }) =>
      ordersApi.setPriority(id, data),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: ['orders', id] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
      void qc.invalidateQueries({ queryKey: WORKSHOP_QUEUE_KEY })
    },
  })
}

// --- Attachments (anexos) ---

const attachmentsKey = (id: string) => ['orders', id, 'attachments'] as const

export const useAttachments = (id?: string) =>
  useQuery({
    queryKey: ['orders', id, 'attachments'],
    queryFn: () => ordersApi.listAttachments(id as string),
    enabled: !!id,
  })

export const useUploadAttachment = (orderId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (file: File) => ordersApi.uploadAttachment(orderId, file),
    onSuccess: () => qc.invalidateQueries({ queryKey: attachmentsKey(orderId) }),
  })
}

export const useDeleteAttachment = (orderId: string) => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (attachmentId: number) => ordersApi.deleteAttachment(orderId, attachmentId),
    onSuccess: () => qc.invalidateQueries({ queryKey: attachmentsKey(orderId) }),
  })
}

// --- Workshop board (shared by operador + canteador) ---

export const useWorkshopQueue = () =>
  useQuery({
    queryKey: WORKSHOP_QUEUE_KEY,
    queryFn: () => ordersApi.getWorkshopQueue(),
    // The board is shared: the operador takes an order on the shop-floor panel and, without this,
    // the canteador's screen keeps offering "Tomar" on it until someone reloads. It also keeps each
    // card's "en cola hace N min" moving without a re-render of its own.
    refetchInterval: 15000,
  })

export const useAssociateInvoice = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: AssociateInvoicePayload }) =>
      ordersApi.associateInvoice(id, data),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: ['orders', id] })
    },
  })
}

// --- Activities ---

// Starts/finishes one activity and refreshes the workshop board, the cutting plan and the
// order detail/list. All four, because the order's own status may have moved with it: starting
// the cut takes it out of the queue and closing the last activity finishes it, which changes
// the card, its buttons and the canvas's read-only state at once.
export const useUpdateActivity = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      activity,
      data,
    }: {
      id: string
      activity: ActivityType
      data: ActivityPayload
    }) => ordersApi.patchActivity(id, activity, data),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: WORKSHOP_QUEUE_KEY })
      void qc.invalidateQueries({ queryKey: cuttingPlanKey(id) })
      void qc.invalidateQueries({ queryKey: ['orders', id] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
    },
  })
}

// Pauses an activity (with `pause`) or lifts its pause (without). One mutation for the two so the
// board keeps a single pending/error state per card, like `useUpdateActivity`.
export const usePauseActivity = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({
      id,
      activity,
      pause,
    }: {
      id: string
      activity: ActivityType
      // Absent: resume.
      pause?: PauseActivityPayload
    }) =>
      pause ? ordersApi.pauseActivity(id, activity, pause) : ordersApi.resumeActivity(id, activity),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: WORKSHOP_QUEUE_KEY })
      void qc.invalidateQueries({ queryKey: cuttingPlanKey(id) })
      void qc.invalidateQueries({ queryKey: ['orders', id] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
    },
  })
}

// --- Payments after the sale ---

export const useAddPayment = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, data }: { id: string; data: AddPaymentPayload }) =>
      ordersApi.addPayment(id, data),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: ['orders', id] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
    },
  })
}

export const useVoidPayment = () => {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, paymentId, reason }: { id: string; paymentId: number; reason: string }) =>
      ordersApi.voidPayment(id, paymentId, reason),
    onSuccess: (_data, { id }) => {
      void qc.invalidateQueries({ queryKey: ['orders', id] })
      void qc.invalidateQueries({ queryKey: ['orders'] })
    },
  })
}

const cuttingPlanKey = (id: string) => ['orders', id, 'cutting-plan']

// Optimistic flip for a single piece: updates its board counters and the plan total only if the
// state actually changed (idempotent against double-taps or re-marking).
const applyCut = (plan: CuttingPlan, pieceId: number, cut: boolean): CuttingPlan => {
  let changed = false
  const boards = plan.boards.map((board) => {
    const idx = board.pieces.findIndex((p) => p.id === pieceId)
    if (idx === -1) return board
    const piece = board.pieces[idx]
    if (!piece || piece.cut === cut) return board
    changed = true
    const pieces = board.pieces.slice()
    pieces[idx] = { ...piece, cut }
    const delta = cut ? 1 : -1
    return {
      ...board,
      pieces,
      progress: { ...board.progress, cutPieces: board.progress.cutPieces + delta },
    }
  })
  if (!changed) return plan
  const delta = cut ? 1 : -1
  return {
    ...plan,
    boards,
    progress: { ...plan.progress, cutPieces: plan.progress.cutPieces + delta },
  }
}

// Reconciles the cache with the PATCH response (progress/boardProgress already recalculated by the API).
const reconcile = (plan: CuttingPlan, res: MarkPieceResponse): CuttingPlan => ({
  ...plan,
  progress: res.progress,
  boards: plan.boards.map((board) => {
    const idx = board.pieces.findIndex((p) => p.id === res.piece.id)
    if (idx === -1) return board
    const pieces = board.pieces.slice()
    pieces[idx] = res.piece
    return { ...board, pieces, progress: res.boardProgress }
  }),
})

export const useCuttingPlan = (id?: string, enabled = true) =>
  useQuery({
    queryKey: ['orders', id, 'cutting-plan'],
    queryFn: () => ordersApi.getCuttingPlan(id as string),
    enabled: !!id && enabled,
  })

export const useMarkPiece = (orderId: string) => {
  const qc = useQueryClient()
  const key = cuttingPlanKey(orderId)
  return useMutation({
    mutationFn: ({ pieceId, cut }: { pieceId: number; cut: boolean }) =>
      ordersApi.markPiece(orderId, pieceId, cut),
    onMutate: async ({ pieceId, cut }) => {
      await qc.cancelQueries({ queryKey: key })
      const prev = qc.getQueryData<CuttingPlan>(key)
      if (prev) qc.setQueryData<CuttingPlan>(key, applyCut(prev, pieceId, cut))
      return { prev }
    },
    onError: (err, _vars, ctx) => {
      if (ctx?.prev) qc.setQueryData(key, ctx.prev)
      // 404: local plan is stale (e.g. order was recreated) → invalidate and refetch from server.
      if (err instanceof ApiError && err.status === 404)
        void qc.invalidateQueries({ queryKey: key })
    },
    onSuccess: (res) => {
      // Multi-operator (last write wins): sync with the real counters from the API response.
      qc.setQueryData<CuttingPlan>(key, (cur) => (cur ? reconcile(cur, res) : cur))
    },
  })
}
