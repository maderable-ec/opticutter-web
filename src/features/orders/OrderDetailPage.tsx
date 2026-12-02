import { useId, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  CBadge,
  CButton,
  CFormInput,
  CFormLabel,
  CFormSelect,
  CFormTextarea,
  CModalBody,
  CModalFooter,
  CModalHeader,
  CProgress,
  CProgressBar,
} from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import { useCurrentUser, useHasRole } from 'src/features/auth/useAuth'
import { useActiveBranches } from 'src/features/branches/useBranches'
import ActionBar from 'src/shared/components/ActionBar'
import { useBack, useFromHere, useRecordLabel } from 'src/shared/hooks/useShellNav'
import { MASK, track } from 'src/shared/analytics'
import StatusHistoryTable from 'src/shared/components/StatusHistoryTable'
import CutListCards from 'src/shared/components/CutListCards'
import Segments, { segmentClass, useSegmentParam } from 'src/shared/components/Segments'
import PricingBlock from 'src/shared/components/PricingBlock'
import ReferenceNote from 'src/shared/components/ReferenceNote'
import { clientName, fmtDateTime, fmtFileSize, fmtMoney, fmtPercent } from 'src/shared/utils/format'
import type { PricingData } from 'src/features/optimizer/types'
import OrderStatusBadge from './OrderStatusBadge'
import OrderStatusStrip from './OrderStatusStrip'
import { fieldErrorsFromApiError } from 'src/shared/api/errors'
import StockAlert from 'src/features/inventory/StockAlert'
import { stockItemsFromLines } from 'src/features/inventory/stockItems'
import OrderActionsMenu from './OrderActionsMenu'
import OrderBoardsTable from './OrderBoardsTable'
import OrderBandingTable from './OrderBandingTable'
import OrderServicesTable from './OrderServicesTable'
import OrderPiecesTable from './OrderPiecesTable'
import { orderCutList } from './cutList'
import { cutBarColor, cutPct } from './progress'
import OrderAttachmentsModal from './OrderAttachmentsModal'
import CreditPaymentModal from './CreditPaymentModal'
import { PAYMENT_METHOD_LABEL, creditBalance } from './payments'
import { attachmentsLocked, isTerminal, transitionsFor } from './status'
import { ACTIVITY_LABEL, orderedActivities } from './activities'
import type { StatusTransition } from './status'
import {
  useAddPayment,
  useAssociateInvoice,
  useAttachments,
  useChangeOrderBranch,
  useChangeOrderClient,
  useSetOrderPriority,
  useCuttingPlan,
  useOrder,
  useUpdateOrderStatus,
  useVoidPayment,
} from './useOrders'
import { ordersApi } from './ordersApi'
import type { AddPaymentPayload, OrderPayment, OrderStatus } from './types'
import LoadingBlock from 'src/shared/components/LoadingBlock'
import { ErrorState } from 'src/shared/components/QueryState'
import Spinner from 'src/shared/components/Spinner'
import { Modal, ModalTitle } from 'src/shared/components/Modal'
import ChangeClientModal from 'src/features/clients/ChangeClientModal'
import ConfirmDialog from 'src/shared/components/ConfirmDialog'
import type { ConfirmTone } from 'src/shared/components/ConfirmDialog'

// The order as one document on one surface, in the language the quote detail got in #83: an
// identity block that is not a card, a one-line status strip, a single `.surface`, and a pinned
// footer that carries the one action the page is for.
//
// What was here before: twelve `CCard`s. Seven of them announced their own name over content that
// already draws its own borders ("Historial" above a table, "Anexos" above a table), four were
// tinted status blocks that are one subject split four ways, and one — "Acciones" — put the status
// transitions, "Cambiar sucursal" and two warning lines in a frame at the top of a page you had to
// scroll past the whole cut list to leave.

// The order on a phone, in four parts. What the office reads an order for splits cleanly: how it
// stands (Resumen), what the shop has to cut (Trabajo), what was billed and paid (Cobro) and how it
// got here (Historial) — the commercial half apart from the productive one.
const PARTS = ['summary', 'work', 'billing', 'history'] as const
type Part = (typeof PARTS)[number]
const PART_ITEMS: { id: Part; label: string }[] = [
  { id: 'summary', label: 'Resumen' },
  { id: 'work', label: 'Trabajo' },
  { id: 'billing', label: 'Cobro' },
  { id: 'history', label: 'Historial' },
]

interface TransitionModalState {
  visible: boolean
  transition: StatusTransition | null
}

// The transition dialog's title, verb and object: «Cancelar ORD-000043».
const TRANSITION_TITLE: Partial<Record<OrderStatus, (code: string) => string>> = {
  cancelled: (code) => `Cancelar ${code}`,
  queued: (code) => `Regresar ${code} a la cola`,
  dispatched: (code) => `Despachar ${code}`,
}
const transitionTitle = (t: StatusTransition, code: string) =>
  TRANSITION_TITLE[t.to]?.(code) ?? `${t.label} · ${code}`

// A transition's colour, as the dialog's tone: a grey «Regresar a cola» is still the dialog's
// one action.
const toneOf = (color?: string): ConfirmTone =>
  color === 'danger' || color === 'success' ? color : 'primary'

const OrderDetailPage = () => {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  // Back to wherever the order was opened from (the workshop board, Inicio, a notification's screen,
  // the quote), or to Órdenes when it was reached by its URL. The links out of it leave it as theirs.
  const back = useBack()
  const backLabel = `Volver a ${back.name}`
  const fromHere = useFromHere()
  const canManage = useHasRole('administrador', 'vendedor')
  // Voiding a payment takes money back off the books: the admin's alone, like the API.
  const isAdmin = useHasRole('administrador')
  const currentUser = useCurrentUser()
  const { data: order, isLoading, isError, refetch } = useOrder(id)
  // The trail and the tab say «ORD-2026-0041», and so does the «Volver» of what is opened from here.
  useRecordLabel(order?.code)
  // Every order has its cutting plan, frozen when it was confirmed, so it is shown in every status:
  // a `confirmed` order is about to be cut, and a `dispatched` or `cancelled` one is how somebody
  // checks what the shop actually cut when a client disputes it.
  const cuttingPlan = useCuttingPlan(id, !!order)
  const updateStatus = useUpdateOrderStatus()
  const addPayment = useAddPayment()
  const voidPayment = useVoidPayment()
  const associateInvoice = useAssociateInvoice()
  const changeBranch = useChangeOrderBranch()
  const changeClient = useChangeOrderClient()
  const setPriority = useSetOrderPriority()
  const { data: activeBranches = [] } = useActiveBranches()
  // Only for the summary row's count; the dialog owns the upload and delete mutations. React Query
  // serves both from the same `['orders', id, 'attachments']` entry.
  const attachments = useAttachments(id)

  // The cut-list panel lives in a search param, not in component state: `AppContent` keys its
  // ErrorBoundary on `location.pathname`, so a sub-route would remount this page. A search param
  // leaves `pathname` alone, which also makes the browser's Back button close the panel.
  const [searchParams, setSearchParams] = useSearchParams()
  const openPieces = () =>
    setSearchParams((p) => {
      p.set('panel', 'pieces')
      return p
    })
  // `replace` so "Listo" does not stack a second history entry on top of the one that opened it.
  const closePieces = () =>
    setSearchParams(
      (p) => {
        p.delete('panel')
        return p
      },
      { replace: true },
    )

  const [part, setPart] = useSegmentParam(PARTS)
  const [showHistory, setShowHistory] = useState(false)
  const [showAttachments, setShowAttachments] = useState(false)
  const [transitionModal, setTransitionModal] = useState<TransitionModalState>({
    visible: false,
    transition: null,
  })
  const [transitionNote, setTransitionNote] = useState('')
  const noteId = useId()
  const voidId = useId()
  const [invoiceModal, setInvoiceModal] = useState(false)
  const [invoiceId, setInvoiceId] = useState('')
  const [branchModal, setBranchModal] = useState(false)
  const [clientModal, setClientModal] = useState(false)
  const [targetBranchId, setTargetBranchId] = useState('')
  const [branchNote, setBranchNote] = useState('')
  const [priorityModal, setPriorityModal] = useState(false)
  const [priorityNote, setPriorityNote] = useState('')
  // The credit's own dialog: registering a payment, or dispatching (which collects on the way).
  const [creditModal, setCreditModal] = useState<'payment' | 'dispatch' | null>(null)
  const [voiding, setVoiding] = useState<OrderPayment | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [paymentModal, setPaymentModal] = useState(false)
  const [cashInput, setCashInput] = useState('')
  const [transferInput, setTransferInput] = useState('')
  const [creditInput, setCreditInput] = useState('')
  const [paymentNote, setPaymentNote] = useState('')
  // The invoice number is captured HERE and not in the "Asociar factura" modal:
  // entering the queue is the moment the sale is collected, and the server now
  // refuses the transition without it.
  const [invoiceInput, setInvoiceInput] = useState('')
  // The server hangs its 422 off `externalInvoiceId`, so the message lands under
  // the input instead of in the generic block at the bottom of the modal.
  const invoiceError = fieldErrorsFromApiError(updateStatus.error).externalInvoiceId

  const openTransition = (transition: StatusTransition) => {
    setTransitionNote('')
    setTransitionModal({ visible: true, transition })
  }
  const closeTransition = () => {
    setTransitionModal({ visible: false, transition: null })
    updateStatus.reset()
  }

  const closeCredit = () => {
    setCreditModal(null)
    updateStatus.reset()
    addPayment.reset()
  }
  // One form, two destinations: a payment on its own, or the dispatch carrying it.
  const confirmCredit = ({ note, ...payment }: AddPaymentPayload) => {
    if (!id) return
    if (creditModal === 'dispatch') {
      const collects = !!payment.cashAmount || !!payment.transferAmount
      updateStatus.mutate(
        { id, data: { status: 'dispatched', note, payment: collects ? payment : undefined } },
        { onSuccess: closeCredit },
      )
      return
    }
    addPayment.mutate({ id, data: { ...payment, note } }, { onSuccess: closeCredit })
  }
  const closeVoid = () => {
    setVoiding(null)
    setVoidReason('')
    voidPayment.reset()
  }
  const confirmVoid = () => {
    if (!id || !voiding || voidReason.trim().length === 0) return
    voidPayment.mutate(
      { id, paymentId: voiding.id, reason: voidReason.trim() },
      { onSuccess: closeVoid },
    )
  }

  // Trimmed, because the server trims too: a note of three spaces is a 422, not a reason.
  const noteMissing =
    !!transitionModal.transition?.requiresNote && transitionNote.trim().length === 0

  const confirmTransition = () => {
    const { transition } = transitionModal
    if (!id || !transition || noteMissing) return
    updateStatus.mutate(
      { id, data: { status: transition.to, note: transitionNote.trim() || undefined } },
      { onSuccess: closeTransition },
    )
  }

  const openPayment = () => {
    setCashInput('')
    setTransferInput('')
    setCreditInput('')
    setPaymentNote('')
    // Prefilled when one was already associated: the server accepts it again as
    // a no-op, and re-typing what the order already carries is busy work.
    setInvoiceInput(order?.externalInvoiceId ?? '')
    updateStatus.reset()
    setPaymentModal(true)
  }
  const closePayment = () => {
    setPaymentModal(false)
    updateStatus.reset()
  }
  // Credit is the designated balance: typing cash or transfer recomputes it as what is left of the
  // order total. With three methods there is no single "other" field the remainder can go to, so
  // one of them has to be it — and credit is the one the seller is least likely to type first.
  const settleCredit = (cash: string, transfer: string) => {
    const rest = (order?.total ?? 0) - (parseFloat(cash) || 0) - (parseFloat(transfer) || 0)
    setCreditInput(Math.max(rest, 0).toFixed(2))
  }
  const handleCashChange = (raw: string) => {
    setCashInput(raw)
    settleCredit(raw, transferInput)
  }
  const handleTransferChange = (raw: string) => {
    setTransferInput(raw)
    settleCredit(cashInput, raw)
  }
  // Typed directly, credit is taken at face value: it is the saldo only when the other two move.
  const handleCreditChange = (raw: string) => setCreditInput(raw)
  // No shortcut for credit: "todo a crédito" is not a payment the counter registers on the spot,
  // and the field is the balance anyway — zeroing the other two already leaves the whole total there.
  const payAllWith = (method: 'cash' | 'transfer') => {
    const total = (order?.total ?? 0).toFixed(2)
    setCashInput(method === 'cash' ? total : '0.00')
    setTransferInput(method === 'transfer' ? total : '0.00')
    setCreditInput('0.00')
  }
  // Single source for the sum: the modal shows it and the confirm button gates on it.
  const enteredPayment = () =>
    (parseFloat(cashInput) || 0) + (parseFloat(transferInput) || 0) + (parseFloat(creditInput) || 0)
  const confirmPayment = () => {
    if (!id) return
    const cash = parseFloat(cashInput) || 0
    const transfer = parseFloat(transferInput) || 0
    const credit = parseFloat(creditInput) || 0
    const payment: { cashAmount?: number; transferAmount?: number; creditAmount?: number } = {}
    if (cash > 0) payment.cashAmount = cash
    if (transfer > 0) payment.transferAmount = transfer
    if (credit > 0) payment.creditAmount = credit
    updateStatus.mutate(
      {
        id,
        data: {
          status: 'queued',
          payment,
          externalInvoiceId: invoiceInput.trim(),
          note: paymentNote || undefined,
        },
      },
      { onSuccess: closePayment },
    )
  }

  const closeInvoice = () => {
    setInvoiceModal(false)
    setInvoiceId('')
    associateInvoice.reset()
  }
  const confirmInvoice = () => {
    if (!id) return
    associateInvoice.mutate(
      { id, data: { externalInvoiceId: invoiceId } },
      { onSuccess: closeInvoice },
    )
  }

  const openBranchModal = () => {
    setTargetBranchId('')
    setBranchNote('')
    changeBranch.reset()
    setBranchModal(true)
  }
  const closeBranchModal = () => {
    setBranchModal(false)
    changeBranch.reset()
  }
  const confirmBranchChange = () => {
    if (!id || !targetBranchId) return
    changeBranch.mutate(
      { id, data: { branchId: Number(targetBranchId), note: branchNote || undefined } },
      { onSuccess: closeBranchModal },
    )
  }

  const openPriorityModal = () => {
    setPriorityNote('')
    setPriority.reset()
    setPriorityModal(true)
  }
  const closePriorityModal = () => {
    setPriorityModal(false)
    setPriority.reset()
  }
  // Confirmed rather than toggled straight from the menu: it reorders the shop floor's queue, and
  // the dialog is also where the reason gets typed into the order's history.
  const confirmPriorityChange = (next: boolean) => {
    if (!id) return
    setPriority.mutate(
      { id, data: { isPriority: next, note: priorityNote || undefined } },
      { onSuccess: closePriorityModal },
    )
  }

  if (isLoading) return <LoadingBlock variant="detail" label="Cargando la orden…" />

  if (!order) {
    const backButton = (
      <CButton color="secondary" variant="ghost" onClick={back.go}>
        {backLabel}
      </CButton>
    )
    return isError ? (
      <ErrorState
        title="No se pudo cargar la orden."
        onRetry={() => void refetch()}
        action={backButton}
      />
    ) : (
      <ErrorState
        title="No encontramos esta orden."
        hint="Revisa el código o el enlace."
        action={backButton}
      />
    )
  }

  const orderId = order.id
  const transitions = transitionsFor(order.status, currentUser?.roles)
  // The forward move comes first in every row of the graph, so it is the footer's primary; the rest
  // ("Cancelar", "Regresar a cola") ride beside it as outline buttons. Destructive moves are never
  // promoted, however few the status offers: `queued` offers ONLY "Cancelar orden", and a positional
  // `[0]` made it the big brand-coloured call to action on an order the shop is about to cut.
  const primary = transitions.find((t) => !t.destructive)
  const secondary = transitions.filter((t) => t !== primary)
  const canChangeBranch = canManage && (order.status === 'confirmed' || order.status === 'queued')
  // Only before payment: from the queue on, the sale is invoiced in SIFAC under its client.
  const canChangeClient = canManage && order.status === 'confirmed'
  const openClientModal = () => {
    changeClient.reset()
    setClientModal(true)
  }
  const confirmClientChange = (client: { id: string }, note: string) =>
    changeClient.mutate(
      { id: orderId, data: { clientId: Number(client.id), note: note || undefined } },
      {
        onSuccess: () => {
          setClientModal(false)
          track('client_changed', { record: 'order' })
        },
      },
    )
  // Prioritizing a closed order means nothing (the board doesn't list it) — the API refuses it too.
  const canPrioritize = canManage && !['finished', 'dispatched', 'cancelled'].includes(order.status)
  const isPriority = !!order.isPriority
  const branchOptions = activeBranches.filter((b) => b.id !== order.branch.id)
  const locked = attachmentsLocked(order.status)

  const plan = cuttingPlan.data

  // The order finishes itself when the shop closes its last activity, so this page no longer
  // offers a "completar" button to gate. What is left to say is who is still working: the
  // office reads it here to know what to chase.
  const openWork = orderedActivities(order.activities)
    .filter((activity) => activity.status !== 'done')
    .map((activity) => ACTIVITY_LABEL[activity.type].toLowerCase())
  const blockedHint =
    openWork.length > 0 ? `El taller no ha terminado: ${openWork.join(', ')}.` : undefined

  const pieces = order.pieces ?? []
  const pieceUnits = pieces.reduce((sum, p) => sum + (p.quantity ?? 0), 0)
  const piecesOpen = pieces.length > 0 && searchParams.get('panel') === 'pieces'

  // The billing snapshot holds two kinds of line and they are billed by different units: a board
  // by the sheet, a tapacanto by the metre. `linearM` is the server's own discriminant ("Null for
  // boards"), which is what lets each table state a unit that is true of every row under it.
  const lines = order.lines ?? []
  const boardLines = lines.filter((l) => l.linearM == null)
  // Boards AND edge banding: both are stocked, and `quantity` already comes in
  // the units the warehouse counts (sheets / linear metres). Not memoised:
  // React Query hashes the query key structurally, so a fresh array with the
  // same contents is the same key and refetches nothing.
  const stockItems = stockItemsFromLines(lines)
  const bandingLines = lines.filter((l) => l.linearM != null)
  // The cut list names its tapes from here: a piece's frozen `edges` carries the product's id and
  // nothing else, and the order already bills every tape it uses.
  const bandingNames = new Map(
    bandingLines
      .filter((l) => l.productId != null)
      .map((l) => [l.productId as number, l.productName] as const),
  )
  const services = order.additionalServices ?? []

  const files = attachments.data ?? []
  const filesBytes = files.reduce((sum, a) => sum + a.sizeBytes, 0)

  const cash = order.paymentCashAmount ?? 0
  const transfer = order.paymentTransferAmount ?? 0
  const credit = order.paymentCreditAmount ?? 0
  const hasPayment = cash > 0 || transfer > 0 || credit > 0
  // What is still owed of that credit, and what came in since the sale. The three amounts above
  // never change: they are how the order was sold.
  const balance = creditBalance(order)
  const payments = order.payments ?? []
  const canCollect = canManage && balance > 0 && order.status !== 'cancelled'
  const hasHistory = !!order.history && order.history.length > 0
  // Why it was cancelled, off the transition's own history row — the last one, because an order
  // reaches `cancelled` once and nothing follows it. The server makes that note mandatory, so it is
  // there; the fallback covers an order cancelled before the rule existed.
  const cancellationNote =
    order.status === 'cancelled'
      ? ((order.history ?? []).filter((h) => h.toStatus === 'cancelled').at(-1)?.note ?? null)
      : null

  return (
    <>
      {/* Identity. The breadcrumb already says "Órdenes", so this says which one. */}
      <div className="d-flex align-items-start gap-2 mb-3">
        {/* `minWidth: 0` inline: there is no global `.min-w-0` utility (the one in style.scss is
            scoped to the workshop dialog), and without it the reference's line clamp made this
            column as wide as its whole text — 665px on a phone, which zoomed the page out. */}
        <div style={{ minWidth: 0 }}>
          <div className="d-flex flex-wrap align-items-center gap-2">
            <h2 className="h5 mb-0">{order.code ?? 'Sin código'}</h2>
            {/* The badge is the handle for the history: the history is the list of how the order
                reached the status the badge is showing. */}
            {hasHistory ? (
              <button
                type="button"
                className="status-trigger"
                title="Ver historial de estados"
                onClick={() => setShowHistory(true)}
              >
                <OrderStatusBadge status={order.status} />
              </button>
            ) : (
              <OrderStatusBadge status={order.status} />
            )}
            {/* Orthogonal to the status: says the order jumps the workshop's FIFO, nothing more. */}
            {isPriority && (
              <CBadge color="warning" className="d-inline-flex align-items-center gap-1">
                <Icon name="priority" size="sm" />
                Prioritaria
              </CBadge>
            )}
          </div>
          {/* One span per fact, and `.fact-line` draws the "·" between them. On a phone the line
              becomes a column instead: wrapped inline, the dates broke inside "09:20 a. m." or left
              a "·" leading the next line, and read as a broken list. */}
          <div className="text-body-secondary small fact-line">
            <span {...MASK}>
              {clientName(order.client)}
              {order.client?.identifier && ` @${order.client.identifier}`}
            </span>
            {canManage && (
              <span>
                {order.branch.name}
                {order.branch.code && ` (${order.branch.code})`}
              </span>
            )}
            {order.externalInvoiceId && <span>Factura {order.externalInvoiceId}</span>}
            {/* Back to where the order came from, the mirror of the quote's "Ver orden". Gated on
                `canManage` because the shop floor holds no `preorders` permission and the link
                would 403 on arrival. */}
            {canManage && order.preorderId && (
              <span>
                <Link to={`/preorders/${order.preorderId}`} state={fromHere}>
                  Cotización {order.preorderCode ?? `#${order.preorderId}`}
                </Link>
              </span>
            )}
          </div>
          {/* From `md` only: on a phone these three lines pushed the parts below the fold, and the
              «Historial» part lists the same moves with their dates. */}
          <div className="text-body-secondary small fact-line d-none d-md-block">
            <span>Creada {fmtDateTime(order.createdAt)}</span>
            {order.confirmedAt && <span>Confirmada {fmtDateTime(order.confirmedAt)}</span>}
            {/* When it reached the shop (i.e. when it was paid) — the date the workshop board
                queues by, which is often nothing like the creation date. */}
            {order.queuedAt && <span>En cola {fmtDateTime(order.queuedAt)}</span>}
            {order.dispatchedAt && <span>Despachada {fmtDateTime(order.dispatchedAt)}</span>}
          </div>
          {/* Reference inherited from the quote; read-only here (no endpoint edits it) and
              printed on the order's document. */}
          {order.notes?.trim() ? (
            <ReferenceNote notes={order.notes} variant="header" />
          ) : (
            <span className="text-body-secondary small fst-italic">Sin referencia</span>
          )}
        </div>
        <div className="ms-auto">
          <OrderActionsMenu
            onOrderPdf={() => void ordersApi.downloadOrderDocument(orderId)}
            onExportPieces={(format) =>
              void ordersApi.downloadOrderPieces(
                orderId,
                format,
                `piezas_${order.code ?? orderId}.${format}`,
              )
            }
            onInvoice={
              canManage && !order.externalInvoiceId ? () => setInvoiceModal(true) : undefined
            }
            onChangeBranch={canChangeBranch ? openBranchModal : undefined}
            onChangeClient={canChangeClient ? openClientModal : undefined}
            onTogglePriority={canPrioritize ? openPriorityModal : undefined}
            isPriority={isPriority}
          />
        </div>
      </div>

      {/* Where the order stands on both tracks — one line instead of four tinted cards. */}
      {/* `plan` first: the cutting plan's copy of the activities carries the per-activity piece
          progress, which `GET /orders/{id}` leaves null — and this page already asks for it.
          It also runs `_ensure_activities`, which the order endpoint does not, so a legacy order
          whose rows were never materialised gets them here rather than showing an empty strip. */}
      <OrderStatusStrip
        status={order.status}
        assignedToLabel={order.assignedToLabel}
        assignedAt={order.assignedAt}
        dispatchedByLabel={order.dispatchedByLabel}
        activities={plan?.activities ?? order.activities}
        cancellationNote={cancellationNote}
      />

      {/* The order is a frozen snapshot, but the warehouse is not: an order
          waiting to be cut can be sitting on material that has since run out.
          The quantities are the ones frozen on the billing lines; the stock
          beside them is read live. Hidden once nothing more will be cut. */}
      <Segments items={PART_ITEMS} value={part} onChange={setPart} label="Partes de la orden" />

      {!isTerminal(order.status) && (
        <div className={segmentClass(part, 'summary', 'work')}>
          <StockAlert branchId={order.branch?.id ?? null} items={stockItems} />
        </div>
      )}

      {/* One surface for the whole document. Each section carries a plain muted label or a summary
          row instead of a card header. On a phone each belongs to one or two of the parts above
          (`segmentClass`); from `md` they all show, in this order. */}
      <div className="surface">
        <div
          className={`${segmentClass(part, 'summary', 'work')} d-flex flex-wrap align-items-center gap-2 border rounded-3 p-2 mb-3`}
        >
          <span className="eyebrow">Producción</span>
          {cuttingPlan.isLoading ? (
            <Spinner size="sm" />
          ) : plan ? (
            <>
              <span className="small">
                <strong>{plan.progress.cutPieces}</strong> de{' '}
                <strong>{plan.progress.totalPieces}</strong> piezas cortadas ·{' '}
                <strong>{plan.boards.length}</strong>{' '}
                {plan.boards.length === 1 ? 'tablero' : 'tableros'}
              </span>
              {/* Capped by a wrapper, not by `style` on the CProgress: CoreUI merges that prop
                  into the child bar, where it overwrites the `width` the bar derives from
                  `value` — the bar renders empty at any percentage. Capped at all because a
                  finished order left to grow is a green bar the width of the page, which
                  outshouts the counts it is only there to illustrate. Gone below `md`: on a
                  phone it wrapped into a sliver, and the counts say the same fact exactly. */}
              <div className="flex-grow-1 d-none d-md-block" style={{ maxWidth: 200 }}>
                <CProgress height={6}>
                  <CProgressBar value={cutPct(plan.progress)} color={cutBarColor(plan.progress)} />
                </CProgress>
              </div>
              <CButton
                size="sm"
                color="primary"
                variant="outline"
                className="ms-auto"
                onClick={() => void navigate(`/workshop/orders/${orderId}`, { state: fromHere })}
              >
                {/* The workshop is live for these two; in any other status the canvas is a read-only
                    record of the plan. */}
                {order.status === 'queued' || order.status === 'in_process'
                  ? 'Abrir corte'
                  : 'Ver corte'}
              </CButton>
            </>
          ) : (
            <span className="small text-body-secondary">
              {cuttingPlan.error?.message || 'No se pudo cargar el plan de corte.'}
            </span>
          )}
        </div>

        {/* The cut list as one line and a full-screen panel behind it. Rendering it inline meant a
            two-hundred-piece order put two hundred rows between the header and the totals. */}
        {/* On a phone the list is inline in «Trabajo», as cards: there is room for nothing else
            in that part, and a panel of a table was two taps to a list that scrolled sideways. */}
        {pieces.length > 0 && (
          <div className={`${segmentClass(part, 'work')} d-md-none mb-3`}>
            <div className="eyebrow mb-2">Lista de corte</div>
            <CutListCards groups={orderCutList(pieces, bandingNames, order.edgeNotationByLength)} />
          </div>
        )}
        {pieces.length > 0 && (
          <div className="d-none d-md-flex flex-wrap align-items-center gap-2 border rounded-3 p-2 mb-3">
            <span className="eyebrow">Lista de corte</span>
            <span className="small">
              <strong>{pieces.length}</strong> {pieces.length === 1 ? 'pieza' : 'piezas'} ·{' '}
              <strong>{pieceUnits}</strong> {pieceUnits === 1 ? 'unidad' : 'unidades'}
            </span>
            <CButton
              size="sm"
              color="primary"
              variant="outline"
              className="ms-auto"
              onClick={openPieces}
            >
              Ver lista
            </CButton>
          </div>
        )}

        {/* What is billed, one table per unit of sale. They were a single "Líneas de cobro"
            table under the boards' vocabulary, where a tapacanto line read "Cant. 31.5" (metres)
            with an empty "Eficiencia" column beside it. */}
        <div className={segmentClass(part, 'billing')}>
          {boardLines.length > 0 && (
            <>
              <div className="eyebrow mb-2">Materiales</div>
              <OrderBoardsTable lines={boardLines} />
            </>
          )}

          {bandingLines.length > 0 && (
            <>
              <div className="eyebrow mb-2 mt-3">Tapacantos</div>
              <OrderBandingTable lines={bandingLines} />
            </>
          )}
          {/* The rate this order froze, not today's: a later change of the setting never moves a
              confirmed sale. */}
          {(boardLines.length > 0 || bandingLines.length > 0) && order.taxRate != null && (
            <div className="small text-body-secondary mt-2">
              Precios c/IVA al {fmtPercent(order.taxRate * 100, 0)}, la tasa de esta orden.
            </div>
          )}

          {/* The work billed besides the material — perforación, armado, bisagras. The lines have
              always been on the wire; the page used to print only their total. */}
          {services.length > 0 && (
            <>
              <div className="eyebrow mb-2 mt-3">Servicios adicionales</div>
              <OrderServicesTable services={services} />
            </>
          )}
        </div>

        <div
          className={`${segmentClass(part, 'work')} d-flex flex-wrap align-items-center gap-2 border rounded-3 p-2 mt-3`}
        >
          <span className="eyebrow">Anexos</span>
          <span className="small">
            {files.length === 0 ? (
              <span className="text-body-secondary fst-italic">Sin anexos</span>
            ) : (
              <>
                <strong>{files.length}</strong> {files.length === 1 ? 'archivo' : 'archivos'} ·{' '}
                <strong>{fmtFileSize(filesBytes)}</strong>
              </>
            )}
          </span>
          <CButton
            size="sm"
            color="primary"
            variant="outline"
            className="ms-auto"
            onClick={() => setShowAttachments(true)}
          >
            {canManage && !locked ? 'Gestionar' : 'Ver'}
          </CButton>
        </div>

        {/* The totals, with how they were paid beside them — the same pairing the wizard uses for
            the price level. Payment is not a status, it is the money: reading "Total $840" and
            "Efectivo $840" in two blocks a screen apart was the old layout's doing. Part of both
            «Resumen» and «Cobro» on a phone: the total is what the summary is for. */}
        <div className={segmentClass(part, 'summary', 'billing')}>
          <hr className="my-4" />
          <div className="d-flex flex-wrap align-items-start gap-3">
            {hasPayment && (
              <div className="small">
                <div className="eyebrow mb-1">Forma de pago</div>
                {cash > 0 && (
                  <div>
                    <span className="text-body-secondary me-2">Efectivo:</span>
                    <strong>{fmtMoney(cash)}</strong>
                  </div>
                )}
                {transfer > 0 && (
                  <div>
                    <span className="text-body-secondary me-2">Transferencia:</span>
                    <strong>{fmtMoney(transfer)}</strong>
                  </div>
                )}
                {credit > 0 && (
                  <div>
                    <span className="text-body-secondary me-2">A crédito:</span>
                    <strong>{fmtMoney(credit)}</strong>
                  </div>
                )}
                {/* The credit's own ledger: what came in since the sale, and what is left. It sits
                    under the terms of the sale, which never change — «A crédito $80» stays true of
                    how the order was sold even once nothing is owed. */}
                {credit > 0 && order.status !== 'cancelled' && (
                  <div className="credit-ledger mt-3">
                    <div className="eyebrow mb-1">Abonos al crédito</div>
                    {payments.length === 0 ? (
                      <div className="text-body-secondary fst-italic">Sin abonos todavía.</div>
                    ) : (
                      <ul className="credit-ledger__list">
                        {payments.map((payment) => (
                          <li
                            key={payment.id}
                            className={payment.voidedAt ? 'credit-ledger__voided' : undefined}
                          >
                            <span className="credit-ledger__amount">
                              {fmtMoney(payment.amount)}
                            </span>
                            <span className="text-body-secondary">
                              {PAYMENT_METHOD_LABEL[payment.method]} · {fmtDateTime(payment.paidAt)}
                              {payment.receivedByLabel && ` · ${payment.receivedByLabel}`}
                              {payment.note && ` · ${payment.note}`}
                            </span>
                            {payment.voidedAt ? (
                              <span className="credit-ledger__note">
                                Anulado{payment.voidReason && `: ${payment.voidReason}`}
                              </span>
                            ) : (
                              isAdmin && (
                                <button
                                  type="button"
                                  className="btn btn-link btn-sm p-0"
                                  onClick={() => setVoiding(payment)}
                                >
                                  Anular
                                </button>
                              )
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="d-flex flex-wrap align-items-center gap-2 mt-2">
                      {balance > 0 ? (
                        <strong className="text-warning-emphasis">
                          Crédito pendiente: {fmtMoney(balance)}
                        </strong>
                      ) : (
                        <strong className="text-success-emphasis">Crédito pagado</strong>
                      )}
                      {canCollect && (
                        <CButton
                          size="sm"
                          color="primary"
                          variant="outline"
                          onClick={() => setCreditModal('payment')}
                        >
                          <Icon name="payment" className="me-1" />
                          Registrar abono
                        </CButton>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
            {/* `ms-auto` on the block itself: with payment absent it is the only child of the row and
              would otherwise sit on the left. */}
            <div className="ms-auto">
              {order.subtotal != null ? (
                <PricingBlock
                  pricing={
                    {
                      priceLevel: order.priceLevel ?? 1,
                      priceLevelName: order.priceLevelName ?? `Precio ${order.priceLevel ?? 1}`,
                      subtotal: order.subtotal,
                      servicesTotal: order.additionalServicesTotal,
                      taxRate: order.taxRate ?? 0,
                      taxAmount: order.taxAmount ?? 0,
                      total: order.total,
                    } satisfies PricingData
                  }
                />
              ) : (
                <div className="fs-5 fw-semibold">Total: {fmtMoney(order.total)}</div>
              )}
            </div>
          </div>
        </div>

        {/* The history inline, as its own part — on a laptop it stays behind the status badge.
            `StatusHistoryTable` is a list below `md`. */}
        <div className={`${segmentClass(part, 'history')} d-md-none`}>
          {hasHistory ? (
            <StatusHistoryTable
              entries={order.history ?? []}
              renderStatus={(s) => <OrderStatusBadge status={s as OrderStatus} />}
            />
          ) : (
            <div className="text-body-secondary small">Sin cambios de estado todavía.</div>
          )}
        </div>
      </div>

      {/* Pinned footer: leaving, and the status transitions that were a card at the top of the
          page. It stays on a terminal order so «Volver» is always in the same place. */}
      <ActionBar
        onBack={back.go}
        backLabel={back.name}
        backInHeader
        onNext={
          primary
            ? () => {
                if (order.status === 'confirmed' && primary.to === 'queued') openPayment()
                // Delivering is when the credit usually gets paid, so a dispatch with a balance
                // opens the payment form instead of a bare «¿Despachar?».
                else if (primary.to === 'dispatched' && balance > 0) setCreditModal('dispatch')
                else openTransition(primary)
              }
            : undefined
        }
        nextLabel={primary?.label}
        nextHint={blockedHint}
      >
        {secondary.map((t) => (
          <CButton
            key={t.to}
            color={t.color}
            variant="outline"
            type="button"
            onClick={() => openTransition(t)}
          >
            {t.label}
          </CButton>
        ))}
      </ActionBar>

      {/* The cut list, full screen. Read-only, so it needs no portal container: nothing inside it
          opens a dropdown that would land under the dialog. */}
      <Modal visible={piecesOpen} onClose={closePieces} fullscreen scrollable>
        <CModalHeader>
          <ModalTitle>Lista de corte · {order.code}</ModalTitle>
        </CModalHeader>
        <CModalBody>
          {/* Capped and centred. The columns stretched across a full-screen dialog put "Etiqueta"
              and "Puede rotar" a whole screen apart, so reading one row means tracking it across
              1400px of whitespace. The cap grew with the Cantos column. */}
          <div className="mx-auto" style={{ maxWidth: 1040 }}>
            <OrderPiecesTable
              pieces={pieces}
              bandingNames={bandingNames}
              byLength={order.edgeNotationByLength}
              maxHeight="calc(100dvh - 12rem)"
            />
          </div>
        </CModalBody>
        <CModalFooter>
          <CButton color="primary" onClick={closePieces}>
            Listo
          </CButton>
        </CModalFooter>
      </Modal>

      {/* History, behind the status badge — something you go and check, not something you read on
          the way to the totals. */}
      <Modal visible={showHistory} onClose={() => setShowHistory(false)} size="lg" scrollable>
        <CModalHeader>
          <ModalTitle>Historial · {order.code}</ModalTitle>
        </CModalHeader>
        <CModalBody>
          <StatusHistoryTable
            entries={order.history ?? []}
            renderStatus={(s) => <OrderStatusBadge status={s as OrderStatus} />}
          />
        </CModalBody>
      </Modal>

      <OrderAttachmentsModal
        orderId={orderId}
        visible={showAttachments}
        onClose={() => setShowAttachments(false)}
        locked={locked}
        canManage={canManage}
      />

      {/* Payment modal — confirmed → queued */}
      {/* Full screen on a phone, where a centred dialog of four fields and a keyboard left the
          confirm button under the keyboard. */}
      <Modal visible={paymentModal} onClose={closePayment} fullscreen="md">
        <CModalHeader>
          <ModalTitle>Forma de pago</ModalTitle>
        </CModalHeader>
        <CModalBody>
          {(() => {
            const entered = enteredPayment()
            const orderTotal = order.total
            const empty = entered <= 0
            const mismatch = !empty && Math.abs(entered - orderTotal) > 0.01
            const pending = orderTotal - entered
            return (
              <>
                <div className="d-flex flex-wrap gap-2 mb-3">
                  <CButton
                    color="primary"
                    variant="outline"
                    size="sm"
                    onClick={() => payAllWith('cash')}
                  >
                    Todo efectivo
                  </CButton>
                  <CButton
                    color="primary"
                    variant="outline"
                    size="sm"
                    onClick={() => payAllWith('transfer')}
                  >
                    Todo transferencia
                  </CButton>
                </div>
                <div className="mb-3">
                  <CFormLabel htmlFor="payment-cash">Efectivo (USD)</CFormLabel>
                  <CFormInput
                    id="payment-cash"
                    inputMode="decimal"
                    type="number"
                    min="0"
                    step="0.01"
                    value={cashInput}
                    onChange={(e) => handleCashChange(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
                <div className="mb-3">
                  <CFormLabel htmlFor="payment-transfer">Transferencia (USD)</CFormLabel>
                  <CFormInput
                    id="payment-transfer"
                    inputMode="decimal"
                    type="number"
                    min="0"
                    step="0.01"
                    value={transferInput}
                    onChange={(e) => handleTransferChange(e.target.value)}
                    placeholder="0.00"
                  />
                </div>
                <div className="mb-3">
                  <CFormLabel htmlFor="payment-credit">A crédito (USD)</CFormLabel>
                  <CFormInput
                    id="payment-credit"
                    inputMode="decimal"
                    type="number"
                    min="0"
                    step="0.01"
                    value={creditInput}
                    onChange={(e) => handleCreditChange(e.target.value)}
                    placeholder="0.00"
                  />
                  <div className="form-text">
                    Se calcula solo como el saldo al escribir efectivo o transferencia.
                  </div>
                </div>
                <div className="fw-semibold small mb-1">
                  Total ingresado: {fmtMoney(entered)} / Total de la orden: {fmtMoney(orderTotal)}
                </div>
                <div
                  className={`small mb-3 ${Math.abs(pending) <= 0.01 ? 'text-body-secondary' : 'fw-semibold'}`}
                >
                  {pending < -0.01
                    ? `Excede el total en ${fmtMoney(-pending)}`
                    : `Falta por asignar: ${fmtMoney(Math.max(pending, 0))}`}
                </div>
                {empty && (
                  <div className="text-warning-emphasis small mb-2">
                    Ingresa al menos un monto mayor a 0.
                  </div>
                )}
                {mismatch && (
                  <div className="text-danger small mb-2">
                    La suma de los montos debe ser igual al total de la orden (
                    {fmtMoney(orderTotal)}).
                  </div>
                )}
                <div className="mb-3">
                  <CFormLabel htmlFor="payment-invoice">
                    N.º de factura <span className="text-danger">*</span>
                  </CFormLabel>
                  <CFormInput
                    id="payment-invoice"
                    type="text"
                    maxLength={64}
                    value={invoiceInput}
                    onChange={(e) => setInvoiceInput(e.target.value)}
                    placeholder="Ej.: 001-001-000012345"
                    invalid={!!invoiceError}
                  />
                  {invoiceError ? (
                    <div className="invalid-feedback d-block">{invoiceError}</div>
                  ) : (
                    <div className="form-text">
                      Obligatorio para enviar a cola. Es la misma factura que queda asociada a la
                      orden.
                    </div>
                  )}
                </div>
                <div className="mb-2">
                  <CFormLabel>Nota (opcional)</CFormLabel>
                  <CFormTextarea
                    rows={2}
                    maxLength={512}
                    value={paymentNote}
                    onChange={(e) => setPaymentNote(e.target.value)}
                    placeholder="Motivo o comentario…"
                  />
                </div>
                {updateStatus.error && (
                  <div className="text-danger small mt-2">
                    {updateStatus.error.message || 'Error al cambiar estado.'}
                  </div>
                )}
              </>
            )
          })()}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={closePayment}>
            Cancelar
          </CButton>
          <CButton
            color="primary"
            onClick={confirmPayment}
            disabled={(() => {
              const entered = enteredPayment()
              return (
                updateStatus.isPending ||
                entered <= 0 ||
                Math.abs(entered - order.total) > 0.01 ||
                invoiceInput.trim().length === 0
              )
            })()}
          >
            {updateStatus.isPending ? <Spinner size="sm" /> : 'Confirmar'}
          </CButton>
        </CModalFooter>
      </Modal>

      {/* The credit: a payment on its own, or the dispatch that collects it */}
      <CreditPaymentModal
        visible={creditModal !== null}
        orderCode={order.code}
        balance={balance}
        mode={creditModal ?? 'payment'}
        pending={updateStatus.isPending || addPayment.isPending}
        error={creditModal === 'dispatch' ? updateStatus.error : addPayment.error}
        onConfirm={confirmCredit}
        onClose={closeCredit}
      />

      {/* Voiding a payment registered by mistake (admin) */}
      <ConfirmDialog
        visible={!!voiding}
        fullscreen="md"
        title={voiding ? `Anular abono de ${fmtMoney(voiding.amount)}` : ''}
        confirmLabel="Anular abono"
        cancelLabel="No anular"
        tone="danger"
        pending={voidPayment.isPending}
        disabled={voidReason.trim().length === 0}
        error={voidPayment.error && (voidPayment.error.message || 'No se pudo anular el abono.')}
        note="El abono queda en la lista, marcado como anulado, y el saldo vuelve a subir."
        onConfirm={confirmVoid}
        onClose={closeVoid}
      >
        <CFormLabel htmlFor={voidId}>Motivo</CFormLabel>
        <CFormTextarea
          id={voidId}
          rows={2}
          maxLength={255}
          value={voidReason}
          onChange={(e) => setVoidReason(e.target.value)}
          placeholder="Por qué se anula…"
        />
      </ConfirmDialog>

      {/* Transition confirmation */}
      <ConfirmDialog
        visible={transitionModal.visible}
        fullscreen="md"
        title={
          transitionModal.transition ? transitionTitle(transitionModal.transition, order.code) : ''
        }
        confirmLabel={
          transitionModal.transition?.to === 'cancelled'
            ? 'Cancelar orden'
            : (transitionModal.transition?.label ?? '')
        }
        // «Cancelar» beside «Cancelar orden» would be two buttons with the same verb.
        cancelLabel={transitionModal.transition?.to === 'cancelled' ? 'No cancelar' : undefined}
        tone={toneOf(transitionModal.transition?.color)}
        pending={updateStatus.isPending}
        disabled={noteMissing}
        error={updateStatus.error && (updateStatus.error.message || 'Error al cambiar estado.')}
        onConfirm={confirmTransition}
        onClose={closeTransition}
      >
        <CFormLabel htmlFor={noteId}>
          {transitionModal.transition?.requiresNote ? 'Motivo' : 'Nota (opcional)'}
        </CFormLabel>
        <CFormTextarea
          id={noteId}
          rows={2}
          maxLength={512}
          value={transitionNote}
          onChange={(e) => setTransitionNote(e.target.value)}
          placeholder={
            transitionModal.transition?.requiresNote
              ? 'Por qué se cancela…'
              : 'Motivo o comentario…'
          }
        />
        {/* Said out loud rather than left to a disabled button: cancelling is the only move on
            this page whose reason is the entire record it leaves behind. */}
        {transitionModal.transition?.requiresNote && (
          <div className="text-body-secondary small mt-1">
            Queda en el historial de la orden y es el único registro de por qué se canceló.
          </div>
        )}
      </ConfirmDialog>

      {/* Invoice modal */}
      <Modal visible={invoiceModal} onClose={closeInvoice} fullscreen="md">
        <CModalHeader>
          <ModalTitle>Asociar factura externa</ModalTitle>
        </CModalHeader>
        <CModalBody>
          <CFormLabel>ID de factura</CFormLabel>
          <CFormInput
            value={invoiceId}
            onChange={(e) => setInvoiceId(e.target.value)}
            maxLength={64}
            placeholder="FAC-2026-0001"
          />
          {associateInvoice.error && (
            <div className="text-danger small mt-2">
              {associateInvoice.error.message || 'Error al asociar la factura.'}
            </div>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={closeInvoice}>
            Cancelar
          </CButton>
          <CButton
            color="primary"
            onClick={confirmInvoice}
            disabled={associateInvoice.isPending || !invoiceId.trim()}
          >
            {associateInvoice.isPending ? <Spinner size="sm" /> : 'Asociar'}
          </CButton>
        </CModalFooter>
      </Modal>

      {/* Change branch modal — rebalancing before the workshop starts cutting */}
      <Modal visible={branchModal} onClose={closeBranchModal} fullscreen="md">
        <CModalHeader>
          <ModalTitle>Cambiar sucursal</ModalTitle>
        </CModalHeader>
        <CModalBody>
          <CFormLabel>Sucursal destino</CFormLabel>
          <CFormSelect value={targetBranchId} onChange={(e) => setTargetBranchId(e.target.value)}>
            <option value="">— Seleccionar sucursal —</option>
            {branchOptions.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </CFormSelect>
          <CFormLabel className="mt-3">Motivo/nota (opcional)</CFormLabel>
          <CFormTextarea
            rows={2}
            maxLength={512}
            value={branchNote}
            onChange={(e) => setBranchNote(e.target.value)}
            placeholder="Motivo o comentario…"
          />
          {changeBranch.error && (
            <div className="text-danger small mt-2">
              {changeBranch.error.message || 'No se pudo cambiar la sucursal.'}
            </div>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={closeBranchModal}>
            Cancelar
          </CButton>
          <CButton
            color="primary"
            onClick={confirmBranchChange}
            disabled={!targetBranchId || changeBranch.isPending}
          >
            {changeBranch.isPending ? <Spinner size="sm" /> : 'Mover'}
          </CButton>
        </CModalFooter>
      </Modal>

      <ChangeClientModal
        visible={clientModal}
        onClose={() => setClientModal(false)}
        current={order.client}
        onConfirm={confirmClientChange}
        pending={changeClient.isPending}
        error={changeClient.error}
        requirePhone
        withNote
        hint={
          order.preorderId
            ? `La cotización ${order.preorderCode ?? ''} también pasa al cliente nuevo. Los ` +
              'documentos se imprimen con el cliente nuevo.'
            : 'Los documentos se imprimen con el cliente nuevo.'
        }
      />

      {/* Priority attention — sales' exception to the workshop's FIFO */}
      <Modal visible={priorityModal} onClose={closePriorityModal} fullscreen="md">
        <CModalHeader>
          <ModalTitle>{isPriority ? 'Quitar prioridad' : 'Marcar como prioritaria'}</ModalTitle>
        </CModalHeader>
        <CModalBody>
          <p>
            {isPriority
              ? 'La orden vuelve a su lugar en la cola del taller, por orden de llegada.'
              : 'La orden pasa al primer lugar de la cola del taller y se muestra resaltada. No cambia su estado ni sus precios.'}
          </p>
          <CFormLabel>Motivo/nota (opcional)</CFormLabel>
          <CFormTextarea
            rows={2}
            maxLength={512}
            value={priorityNote}
            onChange={(e) => setPriorityNote(e.target.value)}
            placeholder={isPriority ? 'Motivo o comentario…' : 'Ej.: el cliente viaja mañana'}
          />
          {setPriority.error && (
            <div className="text-danger small mt-2">
              {setPriority.error.message || 'No se pudo cambiar la prioridad.'}
            </div>
          )}
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={closePriorityModal}>
            Cancelar
          </CButton>
          <CButton
            color={isPriority ? 'secondary' : 'warning'}
            onClick={() => confirmPriorityChange(!isPriority)}
            disabled={setPriority.isPending}
          >
            {setPriority.isPending ? (
              <Spinner size="sm" />
            ) : isPriority ? (
              'Quitar prioridad'
            ) : (
              'Marcar prioritaria'
            )}
          </CButton>
        </CModalFooter>
      </Modal>
    </>
  )
}

export default OrderDetailPage
