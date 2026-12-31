import {
  CAlert,
  CBadge,
  CButton,
  CFormTextarea,
  CModalBody,
  CModalFooter,
  CModalHeader,
} from '@coreui/react'
import type {
  MaterialForm,
  OffcutForm,
  RequirementForm,
} from 'src/features/optimizer/optimizerForm'
import type {
  InlineMaterialInput,
  LayoutAdjustment,
  MaterialInput,
  OptimizeResponse,
  RequirementInput,
} from 'src/features/optimizer/types'
import type { PreOrder, PreOrderStatus } from './types'
import {
  buildPayload,
  canonicalMaterialKeys,
  cloneMaterial,
  emptyMaterial,
  emptyEdgeBanding,
  isPristineMaterial,
  nextUid,
  piecesMissingBandingProduct,
  piecesSummary,
} from 'src/features/optimizer/optimizerForm'
import { downloadCsv, requirementsToCsv } from 'src/features/optimizer/piecesCsv'
import { useBoards, useEdgeBandings } from 'src/features/optimizer/useOptimizer'
import {
  useCreatePreOrderReviewLink,
  useDeletePreOrder,
  useDuplicatePreOrder,
  usePreOrder,
  usePreOrderReviewLinkInfo,
  useUpdatePreOrder,
  useChangePreOrderBranch,
  useChangePreOrderClient,
} from './usePreOrders'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'

import { MASK, track } from 'src/shared/analytics'
import { ApiError } from 'src/shared/api/types'
import { clientName, fmtDate, fmtDateTime, fmtM2 } from 'src/shared/utils/format'
import Icon from 'src/shared/icons/Icon'
import DeleteMaterialModal from 'src/features/optimizer/DeleteMaterialModal'
import ImportPiecesModal from 'src/features/optimizer/ImportPiecesModal'
import MaterialGroups from 'src/features/optimizer/MaterialGroups'
import ServiceLines from './ServiceLines'
import {
  buildServiceLines,
  serviceLineFromApi,
  servicesTotal,
  useServiceLines,
  type ServiceLineForm,
} from './useServiceLines'
import { unbilledWorks, withPieces } from './pieceServiceLines'
import { useServiceCatalog } from 'src/features/services/useServices'
import OptimizationPreview from 'src/features/optimizer/OptimizationPreview'
import LayoutEditorModal from 'src/features/optimizer/layoutEditor/LayoutEditorModal'
import { unplacedReason } from 'src/features/optimizer/useOptimizerWizard'
import type { EditorFocus } from 'src/features/optimizer/layoutEditor/useLayoutEditor'
import StockAlert from 'src/features/inventory/StockAlert'
import { stockItemsFromPlan } from 'src/features/inventory/stockItems'
import ActionBar from 'src/shared/components/ActionBar'
import ConfirmDialog from 'src/shared/components/ConfirmDialog'
import { useConfirm } from 'src/shared/hooks/useConfirm'
import { DISCARD_ADJUSTMENTS } from 'src/features/optimizer/confirmations'
import { useBack, useFromHere, useRecordLabel } from 'src/shared/hooks/useShellNav'
import PreOrderStatusBadge from './PreOrderStatusBadge'
import PreOrderStatusStrip from './PreOrderStatusStrip'
import ShareReviewLinkModal, { type ShareLinkState } from './ShareReviewLinkModal'
import PriceLevelToggle from 'src/features/optimizer/PriceLevelToggle'
import StatusHistoryTable from 'src/shared/components/StatusHistoryTable'
import ReferenceNote from 'src/shared/components/ReferenceNote'
import { isExpiringSoon, isOpen } from './status'
import { useIsGlobalBranchRole } from 'src/features/auth/useAuth'
import { usePiecesEditor } from 'src/features/optimizer/usePiecesEditor'
import { useCollapsedGroups } from 'src/features/optimizer/useCollapsedGroups'
import { usePiecesNavigation } from 'src/features/optimizer/usePiecesNavigation'
import PiecesNav from 'src/features/optimizer/PiecesNav'
import { useEditorShortcuts } from 'src/features/optimizer/useEditorShortcuts'
import { usePasteCopiedCell } from 'src/features/optimizer/usePasteCopiedCell'
import OptimizerActionsMenu from 'src/features/optimizer/OptimizerActionsMenu'
import PiecesSelectionBar from 'src/features/optimizer/PiecesSelectionBar'
import PiecesSummary from 'src/features/optimizer/PiecesSummary'
import LoadingBlock from 'src/shared/components/LoadingBlock'
import { ErrorState } from 'src/shared/components/QueryState'
import CutListCards from 'src/shared/components/CutListCards'
import Segments, { segmentClass, useSegmentParam } from 'src/shared/components/Segments'
import { requirementCutList } from 'src/features/optimizer/cutList'
import { bandingLookup } from 'src/features/optimizer/pieceFields'
import { assemblyRowIssues } from 'src/features/optimizer/assemblyRows'
import AssemblyIssuesAlert from 'src/features/optimizer/AssemblyIssuesAlert'
import MissingSideAlert from 'src/features/optimizer/MissingSideAlert'
import { piecesMissingWorkSide } from 'src/features/optimizer/pieceWork'
import { Modal, ModalTitle } from 'src/shared/components/Modal'
import ChangeBranchModal from 'src/features/branches/ChangeBranchModal'
import ChangeClientModal from 'src/features/clients/ChangeClientModal'
import { useToastStore } from 'src/shared/store/toastStore'

// The quote on a phone, in three parts, the way the client's own review splits it: the money
// (Resumen), what is being cut (Piezas) and the plan (Plano). The status strip and its share action
// stay above them — where the quote stands is never a part.
const PARTS = ['summary', 'pieces', 'layout'] as const
type Part = (typeof PARTS)[number]
const PART_ITEMS: { id: Part; label: string }[] = [
  { id: 'summary', label: 'Resumen' },
  { id: 'pieces', label: 'Piezas' },
  { id: 'layout', label: 'Plano' },
]

// Convert stored API format back to editable form state
// One stored inline material as a retazo row. The same shape whether it was the
// pool's anchor or one of its attached siblings — which is the point: the API's
// anchor is not a distinction the form keeps.
function offcutForm(m: InlineMaterialInput, uid: string): OffcutForm {
  return {
    uid,
    source: m.source === 'companyOffcut' ? 'companyOffcut' : 'clientOffcut',
    label: m.label ?? '',
    height: m.height,
    width: m.width,
    thickness: m.thickness,
    costPerUnit: m.costPerUnit ?? 0,
    // Round-tripped like everything else: dropping it turned a client's two
    // retazos back into one on every reopen.
    quantity: m.quantity ?? 1,
  }
}

function formFromPreOrderData(
  materials: MaterialInput[],
  requirements: RequirementInput[],
): { materials: MaterialForm[]; requirements: RequirementForm[] } {
  const keyToUid = new Map<string, string>()
  // Every material a pooled offcut may hang off, by stored key. Not just the
  // catalog boards: a quote cut on the client's retazos anchors on one of them.
  const anchorByKey = new Map<string, MaterialForm>()
  const matForms: MaterialForm[] = []
  const pooledOffcuts: InlineMaterialInput[] = []
  // Every uid handed out here, materials and pooled offcuts alike: they share one namespace, since
  // `buildPayload` emits both as a payload `key`.
  const usedUids = new Set<string>()
  // The STORED key becomes the uid. Both per-board marks match a summary row to a material block by
  // uid, and the rows of the loaded `optimization` were keyed by the server from these very keys —
  // so minting a fresh one made `leveledKeys`/`wholeBoardKeys` disjoint from every `materialKey` on
  // screen: the checks never showed, and clicking one wrote an identical array. It only healed after
  // a save, which then sent the new uids as keys. A quote authored outside the wizard may carry an
  // empty or repeated key, hence the fallback.
  const uidFor = (key: string): string => {
    const uid = key && !usedUids.has(key) ? key : nextUid()
    usedUids.add(uid)
    return uid
  }

  for (const m of materials) {
    // A pooled offcut is not its own group: it re-attaches to its parent board.
    if (m.source !== 'catalog' && m.poolKey) {
      pooledOffcuts.push(m)
      continue
    }
    const uid = uidFor(m.key)
    keyToUid.set(m.key, uid)
    if (m.source === 'catalog') {
      const form: MaterialForm = {
        uid,
        boardId: String(m.productId),
        label: '',
        offcuts: [],
        fillOrder: m.fillOrder ?? 'auto',
        // A quote saved before the per-board marks shipped has no flag: it reads as
        // "billed at the list price", which is the default the feature ships with.
        applyPriceLevel: m.applyPriceLevel ?? false,
        wholeBoard: m.wholeBoard ?? false,
        skipTrim: m.skipTrim ?? false,
      }
      anchorByKey.set(m.key, form)
      matForms.push(form)
    } else {
      // A board-less group: the stored anchor is a retazo like any other, so it
      // becomes the FIRST row of `offcuts` rather than a property of the group.
      // The group keeps the stored key as its uid — the per-board marks and the
      // loaded `optimization` rows are keyed by it.
      const form: MaterialForm = {
        uid,
        boardId: '',
        label: '',
        offcuts: [offcutForm(m, uidFor(`${m.key}#anchor`))],
        // On the GROUP, never on the retazo row: the flag belongs to the pool, and the API reads
        // it off the anchor — which is what this group's own key will be again on the way out.
        skipTrim: m.skipTrim ?? false,
      }
      anchorByKey.set(m.key, form)
      matForms.push(form)
    }
  }

  // Re-attach each pooled retazo to its anchor group (orphans ignored).
  for (const o of pooledOffcuts) {
    const parent = o.poolKey ? anchorByKey.get(o.poolKey) : undefined
    if (!parent) continue
    parent.offcuts = [...(parent.offcuts ?? []), offcutForm(o, uidFor(o.key))]
  }
  const reqForms: RequirementForm[] = requirements.map((r) => ({
    materialUid: keyToUid.get(r.materialKey) ?? '',
    height: r.height,
    width: r.width,
    quantity: r.quantity,
    label: r.label ?? '',
    canRotate: r.canRotate,
    // The API stores the whole requirement (`hardEdgeCut: true` included); a quote saved before
    // the column existed has no key, and was cut under the rule.
    hardEdgeCut: r.hardEdgeCut !== false,
    edgeBanding: r.edgeBanding
      ? {
          productId: String(r.edgeBanding.productId),
          sides: {
            top: r.edgeBanding.sides.includes('top'),
            bottom: r.edgeBanding.sides.includes('bottom'),
            left: r.edgeBanding.sides.includes('left'),
            right: r.edgeBanding.sides.includes('right'),
          },
        }
      : emptyEdgeBanding(),
    specialEdges: (r.specialEdges ?? []).map((e) => ({
      side: e.side,
      productId: String(e.productId),
    })),
    work: (r.work ?? []).map((w) => ({
      text: w.text,
      serviceId: w.serviceId != null ? String(w.serviceId) : '',
      units: w.units ?? 1,
    })),
    hingingCode: r.hingingCode ?? '',
    groovingCode: r.groovingCode ?? '',
    assemblyCode: r.assemblyCode ?? '',
    divisionCode: r.divisionCode ?? '',
    // Absent on a quote saved before the ensamble rule: its codes stay unmarked, and its plan.
    assemblyAllowance: r.assemblyAllowance === true,
  }))
  return { materials: matForms, requirements: reqForms }
}

// Stable signature of everything `handleSave` persists. Used to keep "Actualizar" disabled until the
// user actually changes something. Built from the normalized payload (via buildPayload/buildServiceLines)
// so cosmetic edits (an empty row, internal reclustering) don't register as real changes.
function editSignature(
  materials: MaterialForm[],
  requirements: RequirementForm[],
  services: ServiceLineForm[],
  notes: string,
  priceLevel: number,
  variant: number,
): string {
  const { materials: mInputs, requirements: rInputs } = buildPayload(materials, requirements)
  return JSON.stringify({
    materials: mInputs,
    requirements: rInputs,
    additionalServices: buildServiceLines(services),
    notes: notes || '',
    priceLevel,
    variant,
  })
}

// Inner component: receives an already-loaded pre-order
const PreOrderView = ({ preOrder }: { preOrder: PreOrder }) => {
  const navigate = useNavigate()
  // Back to wherever the quote was opened from (Inicio, a filtered list, its order), or to
  // Cotizaciones when it was reached by its URL. The order it became opens with this quote as origin.
  const back = useBack()
  const fromHere = useFromHere()
  // The quote's own origin, which a copy inherits: duplicating replaces the page you are on, so its
  // «Volver» goes where this one's did, not to the quote it was copied from.
  const arrivedWith = useLocation().state as unknown
  const isGlobalBranch = useIsGlobalBranchRole()
  const canEdit = isOpen(preOrder.status)
  // A confirmed quote shows what its order froze instead of re-optimizing (see `optimizationSource`).
  const planFrozen = preOrder.optimizationSource === 'order'

  // Compute initial form state only once at mount from API-provided fields.
  const initialFormData = useMemo(() => {
    if (preOrder.materials?.length && preOrder.requirements) {
      return formFromPreOrderData(preOrder.materials, preOrder.requirements)
    }
    return null
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const [materials, setMaterials] = useState<MaterialForm[]>(
    () => initialFormData?.materials ?? [emptyMaterial()],
  )
  const serviceLines = useServiceLines(() =>
    (preOrder.additionalServices ?? []).map(serviceLineFromApi),
  )
  const services = serviceLines.lines
  const [notes, setNotes] = useState(preOrder.notes ?? '')
  const [priceLevel, setPriceLevel] = useState(preOrder.priceLevel ?? 1)
  // Alternative-solution seed: persisted with the pre-order so every recompute
  // reproduces the chosen layout; bumped by "Otra alternativa".
  const [variant, setVariant] = useState(preOrder.variant ?? preOrder.optimization.variant ?? 0)
  // The seller's hand adjustments to the plan (the layout editor). Saved on their own, straight
  // from the editor's "Aplicar", not as one more pending edit of "Actualizar cotización".
  const [layoutAdjustments, setLayoutAdjustments] = useState<LayoutAdjustment[] | null>(
    preOrder.layoutAdjustments ?? null,
  )
  const [editingLayout, setEditingLayout] = useState(false)
  const [editorFocus, setEditorFocus] = useState<EditorFocus | null>(null)
  const [showImport, setShowImport] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MaterialForm | null>(null)
  const [optimization, setOptimization] = useState<OptimizeResponse>(preOrder.optimization)
  // Not memoised: React Query hashes the query key structurally, so a fresh
  // array with the same contents is the same key and refetches nothing.
  const stockItems = stockItemsFromPlan(
    optimization?.materialsSummary,
    optimization?.edgeBandingsSummary,
  )
  // The minted link, shown exactly once. Null = the dialog is closed; it mounts on this value so
  // its "¡Copiado!" flash starts clean on every link.
  const [shareLink, setShareLink] = useState<ShareLinkState | null>(null)
  const [showRegenModal, setShowRegenModal] = useState(false)
  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [showDuplicateModal, setShowDuplicateModal] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  // Reference is edited through a modal on a draft, so "Cancelar" is just a close: `notes` (which
  // feeds the dirty signature) only moves when the user confirms.
  const [showReference, setShowReference] = useState(false)
  const [referenceDraft, setReferenceDraft] = useState('')
  // The wrong client picked when the quote was created. Saved at once with its own PATCH: it is not
  // a pending edit of «Actualizar cotización», and it touches neither the plan nor the review link.
  const [showClient, setShowClient] = useState(false)
  const [showBranch, setShowBranch] = useState(false)

  // The despiece panel lives in a search param, not in component state: `AppContent` keys its
  // ErrorBoundary on `location.pathname`, so a sub-route would remount this page and destroy the
  // undo history, the selection and the loaded optimization. A search param leaves `pathname` alone,
  // which also makes the browser's Back button close the panel.
  const [searchParams, setSearchParams] = useSearchParams()
  const [part, setPart] = useSegmentParam(PARTS)
  const piecesOpen = canEdit && searchParams.get('panel') === 'pieces'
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

  // Portal target for everything mounted inside the despiece panel. CoreUI appends portals to this
  // element, so it has to be inside the dialog's stacking context — the `.modal` root, reached from
  // an element in the body since CModal exposes no ref of its own.
  const piecesHostRef = useRef<HTMLDivElement>(null)
  const piecesContainer = useCallback(() => piecesHostRef.current?.closest('.modal') ?? null, [])

  const { data: boards = [] } = useBoards()
  const { data: edgeBandings = [] } = useEdgeBandings()
  // Every tapacanto the pieces may name, for the phone's read of the despiece (the whole catalogue
  // holds every coordinated list).
  const bandingById = useMemo(() => bandingLookup([], edgeBandings), [edgeBandings])

  const editor = usePiecesEditor(materials, initialFormData?.requirements)
  const pasteCopiedCell = usePasteCopiedCell(editor)
  const groups = useCollapsedGroups(materials)
  // Same navigation as the wizard's Despiece step: the panel has the same twelve-column table and
  // the same problem of several materials with many pieces each.
  const nav = usePiecesNavigation({
    requirements: editor.requirements,
    materials,
    boards,
    collapsed: groups.collapsed,
    expand: groups.expand,
  })
  // The pieces editor's shortcuts used to ride along inside `MaterialGroups`; that component is now
  // just the list, so each page that mounts it registers them itself. No fullscreen here.
  // All of these act on the pieces list, so all of them are scoped to the panel that shows it —
  // same rule the wizard follows: a shortcut reaches exactly as far as the menu entry that documents
  // it, and that menu now lives inside the panel. Off-panel they would edit a list nobody can see.
  // The "Trabajo" shortcuts stay unbound: drafts belong to the optimizer's scratch workspace.
  useEditorShortcuts({
    onUndo: piecesOpen && editor.canUndo ? editor.undo : undefined,
    onDeleteSelection: piecesOpen && editor.selected.size > 0 ? editor.removeSelected : undefined,
    onPasteCopied:
      piecesOpen && editor.copied && editor.selected.size > 0
        ? () => pasteCopiedCell(editor.selected)
        : undefined,
    onToggleCollapseAll: piecesOpen ? groups.toggleAll : undefined,
    onFind: piecesOpen ? nav.focusSearch : undefined,
    onImport: piecesOpen ? () => setShowImport(true) : undefined,
    onExport: piecesOpen && editor.requirements.length > 0 ? () => exportPiecesCsv() : undefined,
  })

  // "Dirty" tracking: keep "Actualizar" disabled until the editable state differs from the loaded
  // baseline. The baseline is seeded once (from the same normalized path as `currentSignature`, so it
  // always matches at mount) and re-synced after a successful save.
  const catalog = useServiceCatalog()
  const serviceCatalog = catalog ?? []
  const currentSignature = editSignature(
    materials,
    editor.requirements,
    services,
    notes,
    priceLevel,
    variant,
  )
  const [baselineSignature, setBaselineSignature] = useState(() => currentSignature)
  const isDirty = currentSignature !== baselineSignature

  // Named because both the menu entry and its Ctrl+Shift+S shortcut point at it.
  const exportPiecesCsv = () =>
    downloadCsv('piezas.csv', requirementsToCsv(editor.requirements, materials, boards))

  // An untouched quote shows and keeps what it saved, however its codes read today. The first edit is
  // what counts the pieces' own services again: on screen before saving, as the server will.
  const live = buildPayload(materials, editor.requirements, isDirty ? catalog : undefined)
  const billed = isDirty ? withPieces(serviceLines, live.requirements, catalog) : serviceLines
  const savedServicesTotal = servicesTotal(
    (preOrder.additionalServices ?? []).map(serviceLineFromApi),
  )

  const updatePreOrder = useUpdatePreOrder()
  const changeClient = useChangePreOrderClient()
  const changeBranch = useChangePreOrderBranch()
  const addToast = useToastStore((st) => st.addToast)
  const deletePreOrder = useDeletePreOrder()
  const createReviewLink = useCreatePreOrderReviewLink()
  const duplicatePreOrder = useDuplicatePreOrder()
  const [confirm, confirmDialog] = useConfirm()
  const reviewLinkInfo = usePreOrderReviewLinkInfo(preOrder.id, preOrder.status)

  // The way out of a quote that can no longer be edited, re-sent or confirmed: a new one with the
  // same inputs, which re-optimizes at today's prices on its first read. The server copies the
  // inputs, so nothing of the editor's state is sent — and nothing of it would be right anyway on a
  // closed quote, where the editor is read-only.
  const handleDuplicate = () =>
    duplicatePreOrder.mutate(preOrder.id, {
      onSuccess: (copy) => void navigate(`/preorders/${copy.id}`, { state: arrivedWith }),
      // Closed either way: on success we leave the page anyway, and on failure the reason (the
      // open-quotes cap, an inactive branch) is an alert on the page — behind an open modal the
      // seller would only see the button stop spinning.
      onSettled: () => setShowDuplicateModal(false),
    })

  const doSave = (variantValue: number, extra: { layoutAdjustments?: null } = {}) => {
    // «Otra alternativa» on an untouched quote sends the alternative alone, so its bill stays put.
    const edits = isDirty
      ? {
          materials: live.materials,
          requirements: live.requirements,
          additionalServices: buildServiceLines(billed.lines),
          notes: notes || undefined,
          priceLevel,
        }
      : {}
    updatePreOrder.mutate(
      { id: preOrder.id, data: { ...edits, variant: variantValue, ...extra } },
      {
        onSuccess: (updated) => {
          setOptimization(updated.optimization)
          // The server keeps the hand adjustments an edit did not break and drops the rest.
          setLayoutAdjustments(updated.layoutAdjustments ?? null)
          // It also counts the lines the pieces carry, so what it saved is what is shown.
          const saved = (updated.additionalServices ?? []).map(serviceLineFromApi)
          serviceLines.set(saved)
          // The saved state is the new baseline, so "Actualizar" disables again until further edits.
          setBaselineSignature(
            editSignature(materials, editor.requirements, saved, notes, priceLevel, variantValue),
          )
        },
      },
    )
  }

  const handleSave = () => doSave(variant)

  // "Otra alternativa": bump the seed and save+recompute immediately — the
  // pre-order persists the seed so the alternative survives every recompute.
  const alternative = async () => {
    // Another alternative is another plan: hand adjustments made on this one would pin its sheets
    // over the new search and hide it, so they go — after asking.
    if (layoutAdjustments && !(await confirm(DISCARD_ADJUSTMENTS))) return
    const next = variant + 1
    setVariant(next)
    doSave(next, layoutAdjustments ? { layoutAdjustments: null } : {})
  }
  const handleAlternative = () => void alternative()

  // The editor works on the SAVED plan (the one on screen), so unsaved edits come first.
  const adjustDisabledReason = updatePreOrder.isPending
    ? 'Guardando…'
    : isDirty
      ? 'Guarda los cambios de la cotización antes de ajustar la distribución.'
      : undefined

  // What the editor evaluates against: the saved quote, which is what the form holds while it is
  // not dirty (the only time the editor opens). Memoised: the editor keys its callbacks on it.
  const editorRequest = useMemo(() => {
    const built = buildPayload(materials, editor.requirements)
    return {
      materials: built.materials,
      requirements: built.requirements,
      priceLevel,
      variant,
    }
  }, [materials, editor.requirements, priceLevel, variant])

  const handleApplyLayout = (next: LayoutAdjustment[] | null) => {
    updatePreOrder.mutate(
      { id: preOrder.id, data: { layoutAdjustments: next } },
      {
        onSuccess: (updated) => {
          setOptimization(updated.optimization)
          setLayoutAdjustments(updated.layoutAdjustments ?? null)
          setEditingLayout(false)
        },
      },
    )
  }

  // Returns the new uid so the list can open its material modal on it: with the
  // inline board form gone, "Agregar material" would otherwise leave an empty
  // card and make the seller hunt for the way in. Same number of clicks as when
  // the form auto-opened.
  const addMaterial = () => {
    const created = emptyMaterial()
    setMaterials((ms) => [...ms, created])
    return created.uid
  }

  // Import: pieces plus the material groups the CSV declared. "Replace" makes the workspace mirror
  // the file, so groups that received no piece are dropped; when appending, only the untouched
  // starter card is — otherwise every import would leave an empty "Tablero sin elegir" group behind.
  const handleImport = (
    rows: RequirementForm[],
    replace: boolean,
    newMaterials: MaterialForm[],
  ) => {
    const used = new Set(editor.addMany(rows, replace).map((r) => r.materialUid))
    setMaterials((ms) => {
      const merged = [...ms, ...newMaterials]
      const kept = merged.filter((m) => used.has(m.uid) || (!replace && !isPristineMaterial(m)))
      return kept.length ? kept : [emptyMaterial()]
    })
    setShowImport(false)
  }

  const updateMaterial = <K extends keyof MaterialForm>(
    uid: string,
    field: K,
    value: MaterialForm[K],
  ) => setMaterials((ms) => ms.map((m) => (m.uid === uid ? { ...m, [field]: value } : m)))

  // A summary row is one PAYLOAD material: `buildPayload` merges every catalog block pointing at the
  // same board, and its `key` is that block's uid — which `formFromPreOrderData` now preserves from
  // the stored quote, so the rows of the loaded optimization agree with these sets.
  const canonicalKeys = useMemo(() => canonicalMaterialKeys(materials), [materials])
  const keyOf = (m: MaterialForm) => canonicalKeys.get(m.uid) ?? m.uid

  // Which boards are billed at the quote's price level.
  const leveledKeys = useMemo(
    () =>
      new Set(
        materials.filter((m) => m.applyPriceLevel).map((m) => canonicalKeys.get(m.uid) ?? m.uid),
      ),
    [materials, canonicalKeys],
  )

  // No recompute here, unlike the wizard: the pre-order re-prices through PUT /preorders/{id},
  // so the mark is a pending edit like the level itself. `editSignature` is built from `buildPayload`,
  // which now carries the flag, so this alone enables "Actualizar cotización".
  const toggleLevel = (materialKey: string) => {
    const on = leveledKeys.has(materialKey)
    setMaterials((ms) =>
      ms.map((m) => (keyOf(m) === materialKey ? { ...m, applyPriceLevel: !on } : m)),
    )
  }

  // Boards the client takes whole even where the optimizer billed a half one. Same pending-edit
  // semantics as the level mark: it rides in `buildPayload`, so `editSignature` picks it up and
  // "Actualizar cotización" is what applies it.
  const wholeBoardKeys = useMemo(
    () =>
      new Set(materials.filter((m) => m.wholeBoard).map((m) => canonicalKeys.get(m.uid) ?? m.uid)),
    [materials, canonicalKeys],
  )

  const toggleWholeBoard = (materialKey: string) => {
    const on = wholeBoardKeys.has(materialKey)
    setMaterials((ms) => ms.map((m) => (keyOf(m) === materialKey ? { ...m, wholeBoard: !on } : m)))
  }

  // Duplicates a material section together with all of its pieces (same behavior as the optimizer).
  const duplicateMaterial = (m: MaterialForm) => {
    const clone = cloneMaterial(m)
    setMaterials((ms) => {
      const i = ms.findIndex((x) => x.uid === m.uid)
      return [...ms.slice(0, i + 1), clone, ...ms.slice(i + 1)]
    })
    editor.duplicateGroup(m.uid, clone.uid)
  }

  // Material removal is confirmed through DeleteMaterialModal: pieces are either moved to another
  // material or deleted along with it.
  const requestDeleteMaterial = (m: MaterialForm) => setDeleteTarget(m)

  const handleMovePieces = (destUid: string) => {
    if (!deleteTarget) return
    editor.movePiecesTo(deleteTarget.uid, destUid)
    setMaterials((ms) => ms.filter((m) => m.uid !== deleteTarget.uid))
    setDeleteTarget(null)
  }

  const handleDeleteMaterialWithPieces = () => {
    if (!deleteTarget) return
    editor.removePiecesOf(deleteTarget.uid)
    setMaterials((ms) => {
      const remaining = ms.filter((m) => m.uid !== deleteTarget.uid)
      return remaining.length ? remaining : [emptyMaterial()]
    })
    setDeleteTarget(null)
  }

  // `regenerated` is read BEFORE the mutation settles its invalidation: once the refetch lands there
  // is always a link, and the dialog could no longer tell a first send from a replacement.
  const handleGenerateLink = () => {
    const regenerated = !!reviewLinkInfo.data
    createReviewLink.mutate(preOrder.id, {
      onSuccess: (link) => {
        setShareLink({ url: link.url, expiresAt: link.expiresAt, regenerated })
        setShowRegenModal(false)
      },
    })
  }

  const handleDelete = () => {
    deletePreOrder.mutate(preOrder.id, {
      onSuccess: back.go,
    })
  }

  const summary = piecesSummary(editor.requirements, materials)
  const canSave = summary.pieces > 0
  // Pieces with banding sides but no tapacanto: block updating the quote until resolved.
  const missingBanding = piecesMissingBandingProduct(editor.requirements)
  // Assemblies whose layers disagree: the API refuses the update (422 ASSEMBLY_MISMATCH).
  const assemblyIssues = assemblyRowIssues(editor.requirements)
  const missingSide = piecesMissingWorkSide(editor.requirements)
  const blocksSave =
    missingBanding.length > 0 || assemblyIssues.length > 0 || missingSide.length > 0
  const saveDisabledHint =
    missingBanding.length > 0
      ? 'Falta seleccionar el tapacanto'
      : assemblyIssues.length > 0
        ? 'Hay ensambles que no coinciden'
        : missingSide.length > 0
          ? 'Falta el lado de algunas perforaciones'
          : canSave && !isDirty
            ? 'Sin cambios por guardar'
            : undefined

  // Preventive twin of the 400 below: `require_phone` is a hard backend rule (a quote is not sent to
  // someone who cannot be invoiced), and finding that out by clicking is a wasted round trip.
  // Unsaved edits block the share for a different reason: the link points at the SAVED quote, so
  // sharing while dirty hands the client the previous version without saying so.
  //
  // Pieces the saved plan does not cut block it too: the API refuses the link anyway (422
  // UNPLACED_PIECES), and a quote saved before that rule — pre-order 157 — must not go out again.
  const unplacedCount = (optimization?.unplaced ?? []).reduce((acc, u) => acc + u.quantity, 0)
  const shareBlockedReason = !preOrder.client.phone?.trim()
    ? 'El cliente no tiene celular registrado'
    : isDirty
      ? 'Guarda los cambios antes de compartir'
      : unplacedCount > 0
        ? `${unplacedReason(unplacedCount)}; corrige el despiece antes de compartir`
        : undefined

  // Reached from two places on purpose: the strip's button is the next step once a quote is
  // confirmed, and the menu keeps its entry because on a closed quote that is the only thing left in
  // it — dropping it there would leave a ⋮ that opens nothing.
  const viewOrder =
    preOrder.status === 'confirmed' && preOrder.orderId
      ? () => void navigate(`/orders/${preOrder.orderId}`, { state: fromHere })
      : undefined

  const isMissingPhone =
    createReviewLink.error instanceof ApiError &&
    (createReviewLink.error.message?.toLowerCase().includes('celular') ||
      createReviewLink.error.errors?.some((e) => e.message?.toLowerCase().includes('celular')))

  const clientLabel = clientName(preOrder.client)

  const expiringSoon = isExpiringSoon(preOrder.expiresAt, preOrder.status)
  const hasHistory = !!preOrder.history && preOrder.history.length > 0

  const openClient = () => {
    changeClient.reset()
    setShowClient(true)
  }
  const confirmClient = (client: { id: string }) =>
    changeClient.mutate(
      { id: preOrder.id, clientId: Number(client.id) },
      {
        onSuccess: () => {
          setShowClient(false)
          track('client_changed', { record: 'preorder' })
          addToast('Cliente cambiado', 'success')
        },
      },
    )

  // Same shape as the client: the quote was raised in the wrong branch.
  const openBranch = () => {
    changeBranch.reset()
    setShowBranch(true)
  }
  const confirmBranch = (branchId: number) =>
    changeBranch.mutate(
      { id: preOrder.id, branchId },
      {
        onSuccess: () => {
          setShowBranch(false)
          track('branch_changed', { record: 'preorder' })
          addToast('Sucursal cambiada', 'success')
        },
      },
    )

  const openReference = () => {
    setReferenceDraft(notes)
    setShowReference(true)
  }
  const applyReference = () => {
    setNotes(referenceDraft)
    setShowReference(false)
  }

  return (
    <>
      {/* Identity. No card: the app header's breadcrumb says "Cotizaciones" and this says which one.
          Everything that was a button on the old header card is in the ⋮ menu — none of those four
          actions is used often enough to hold a permanent row, and none of them belongs one click
          away from the save button. */}
      <div className="d-flex align-items-start gap-2 mb-3">
        <div style={{ minWidth: 0 }}>
          <div className="d-flex align-items-center gap-2">
            <h2 className="h5 mb-0">{preOrder.code}</h2>
            {/* The badge opens the history. It is the natural handle for it: the history is the list
                of how this quote reached the status the badge is showing. */}
            {hasHistory ? (
              <button
                type="button"
                className="status-trigger"
                title="Ver historial de estados"
                onClick={() => setShowHistory(true)}
              >
                <PreOrderStatusBadge status={preOrder.status} />
              </button>
            ) : (
              <PreOrderStatusBadge status={preOrder.status} />
            )}
          </div>
          {/* One span per fact, and `.fact-line` draws the «·» between them — the order's header
              does the same. On a phone each fact takes its own line: wrapped inline, a date broke
              inside «10:17 p. m.» and the due date's ⚠ fell alone onto the next line. */}
          <div className="text-body-secondary small fact-line">
            <span>
              <span {...MASK}>
                {clientLabel}
                {preOrder.client.identifier && ` @${preOrder.client.identifier}`}
              </span>
              {canEdit && (
                <CButton
                  color="link"
                  size="sm"
                  className="p-0 ms-2 align-baseline text-nowrap"
                  // Two «Cambiar» share this line (client and branch): the name says which.
                  aria-label="Cambiar cliente"
                  onClick={openClient}
                >
                  Cambiar
                </CButton>
              )}
            </span>
            {isGlobalBranch && (
              <span>
                {preOrder.branch.name}
                {preOrder.branch.code && ` (${preOrder.branch.code})`}
                {canEdit && (
                  <CButton
                    color="link"
                    size="sm"
                    className="p-0 ms-2 align-baseline text-nowrap"
                    aria-label="Cambiar sucursal"
                    onClick={openBranch}
                  >
                    Cambiar
                  </CButton>
                )}
              </span>
            )}
            {preOrder.source && <span className="d-none d-md-inline">{preOrder.source}</span>}
          </div>
          {/* The four stacked date lines of the old header, on one from `md`. On a phone only the
              due date stays — it is the one with a consequence; the others are the history's, one
              tap away on the badge — so the parts below start on the first screen. */}
          <div className="text-body-secondary small fact-line">
            <span className="d-none d-md-inline">Creada {fmtDateTime(preOrder.createdAt)}</span>
            {preOrder.sentAt && (
              <span className="d-none d-md-inline">Enviada {fmtDateTime(preOrder.sentAt)}</span>
            )}
            {preOrder.confirmedAt && (
              <span className="d-none d-md-inline">
                Confirmada {fmtDateTime(preOrder.confirmedAt)}
              </span>
            )}
            {preOrder.expiresAt && (
              <span className={expiringSoon ? 'text-danger fw-semibold' : undefined}>
                Vence {fmtDate(preOrder.expiresAt)}
                {expiringSoon && ' ⚠'}
              </span>
            )}
          </div>
          {/* Always here, open or closed. The reference is a name for the job, not working content:
              as a permanent two-row textarea at the top of the surface it took the place a user
              looks at first to say something that changes maybe once. Now it reads as a line, and
              editing it is a modal — which also keeps this three-line header from jumping. */}
          <div className="d-flex align-items-baseline gap-2">
            {notes.trim() ? (
              <ReferenceNote notes={notes} variant="header" />
            ) : (
              <span className="text-body-secondary small fst-italic">Sin referencia</span>
            )}
            {canEdit && (
              <CButton
                color="link"
                size="sm"
                className="p-0 align-baseline text-nowrap"
                onClick={openReference}
              >
                {notes.trim() ? 'Editar' : 'Agregar'}
              </CButton>
            )}
          </div>
        </div>
        <div className="ms-auto">
          <OptimizerActionsMenu
            // Documento only. Piezas and Vista act on the despiece, which has its own menu inside
            // its panel; "Optimización" is not here either — the run is the footer's primary button
            // and "Otra alternativa" sits next to it, so passing `onOptimize` would put a Ctrl+Enter
            // hint on an item this page binds no shortcut for.
            //
            // The review link is not here either: it is the quote's next step, and it now sits on
            // the status strip beside the sentence that says why. Buried in this menu it read as one
            // more document chore, level with "Eliminar…".
            onViewOrder={viewOrder}
            onDelete={canEdit ? () => setShowDeleteModal(true) : undefined}
            // The footer's «Otra alternativa», in here on a phone only (the menu hides it from
            // `md`): at 360px the bar's two buttons each broke onto two lines.
            onAlternative={canEdit && optimization ? handleAlternative : undefined}
            alternativeDisabled={!canSave || blocksSave || updatePreOrder.isPending}
            variant={variant}
          />
        </div>
      </div>

      {updatePreOrder.error && (
        <CAlert color="danger" className="py-2 small">
          {updatePreOrder.error.message || 'Error al guardar la cotización.'}
        </CAlert>
      )}
      {createReviewLink.error && (
        <CAlert color={isMissingPhone ? 'warning' : 'danger'} className="py-2 small">
          {isMissingPhone
            ? 'El cliente no tiene celular registrado. Registra un número antes de generar el enlace.'
            : createReviewLink.error.message || 'Error al generar el enlace.'}
        </CAlert>
      )}
      {/* The one place the seller sees the open-quotes cap ("ciérrelas o espere a que expiren"),
          which is an instruction and not just a failure. */}
      {duplicatePreOrder.error && (
        <CAlert color="danger" className="py-2 small">
          {duplicatePreOrder.error.message || 'Error al duplicar la cotización.'}
        </CAlert>
      )}

      {/* Where the quote stands, its review link, and the next step — one line instead of five
          blocks. The action lives here rather than in the footer because it belongs to the quote's
          life rather than to its contents, and because which action applies is a function of the
          status this component already switches on. */}
      <PreOrderStatusStrip
        status={preOrder.status}
        clientNote={preOrder.clientNote}
        orderId={preOrder.orderId}
        orderCode={preOrder.orderCode}
        planFrozen={planFrozen}
        expiresAt={preOrder.expiresAt}
        link={reviewLinkInfo.data}
        onShare={
          canEdit
            ? reviewLinkInfo.data
              ? () => setShowRegenModal(true)
              : handleGenerateLink
            : undefined
        }
        isSharePending={createReviewLink.isPending}
        shareBlockedReason={shareBlockedReason}
        onViewOrder={viewOrder}
        // `canEdit` is `isOpen(status)`, so its negation is exactly the closed set the endpoint
        // accepts. Anyone who can open this page can duplicate: the route is admin/vendedor only.
        onDuplicate={canEdit ? undefined : () => setShowDuplicateModal(true)}
        isDuplicatePending={duplicatePreOrder.isPending}
      />

      <Segments
        items={PART_ITEMS}
        value={part}
        onChange={setPart}
        label="Partes de la cotización"
      />

      {/* One surface for the whole document. Each section carries a plain muted label instead of a
          card header: seven stacked cards said their own names seven times and framed content that
          already draws its own borders. */}
      {/* `.quote-surface`: on a phone the services and the stock notice move below the totals
          (see `_lists.scss`). */}
      <div className="surface quote-surface">
        {/* The cut list as one line, the same shape as the diagram's. It renders for a closed quote
            too — the editor never did, so what was cut simply could not be seen once the quote was
            confirmed. The two counts that can block the update are badges rather than prose: from
            here you have to be able to tell the quote is stuck without opening anything. */}
        <div
          className={`${segmentClass(part, 'pieces')} d-flex flex-wrap align-items-center gap-2 border rounded-3 p-2 mb-3`}
        >
          <span className="eyebrow">Despiece</span>
          <span className="small">
            <strong>{materials.length}</strong> {materials.length === 1 ? 'material' : 'materiales'}{' '}
            · <strong>{summary.pieces}</strong> {summary.pieces === 1 ? 'pieza' : 'piezas'} ·{' '}
            <strong>{summary.units}</strong> {summary.units === 1 ? 'unidad' : 'unidades'} ·{' '}
            <strong>{fmtM2(summary.areaM2, 2, 0)}</strong>
          </span>
          {summary.invalid > 0 && <CBadge color="danger">{summary.invalid} incompletas</CBadge>}
          {missingBanding.length > 0 && (
            <CBadge color="warning">{missingBanding.length} sin tapacanto</CBadge>
          )}
          {canEdit && (
            <CButton
              size="sm"
              color="primary"
              variant="outline"
              className="ms-auto"
              onClick={openPieces}
            >
              <Icon name="edit" className="me-1" />
              Editar despiece
            </CButton>
          )}
        </div>
        {/* On a phone the pieces themselves, to read, under the row that opens the editor: the
            grid does not fit there, and a closed quote — which has no editor at all — could not
            show what it cuts. The same words the order will print (`CutListCards`). */}
        <div className={`${segmentClass(part, 'pieces')} d-md-none`}>
          <CutListCards
            groups={requirementCutList(editor.requirements, materials, boards, bandingById)}
          />
        </div>
        {canEdit && (
          <div className={`${segmentClass(part, 'summary')} quote-surface__services`}>
            {/* Additional services (perforación, armado, …): billed on top of the cut, default price
                from the catalog but editable per line. They stay on the summary rather than moving
                into the despiece panel: they are one or two rows and they belong with the costs. */}
            <div className="eyebrow mb-2">Servicios adicionales</div>
            <ServiceLines
              services={billed.lines}
              catalog={serviceCatalog}
              unbilled={unbilledWorks(live.requirements, serviceCatalog)}
              savedTotal={isDirty ? savedServicesTotal : undefined}
              onAdd={billed.add}
              onUpdate={billed.update}
              onRemove={billed.remove}
            />
            <hr className="my-4 d-none d-md-block" />
          </div>
        )}

        {/* A saved quote re-optimizes on every read, so the plan is current — and
            the stock beside it is read live too, which is the point of showing it
            again here: a quote reopened days later may be on material that has
            since run out. Informational, exactly as in the wizard. Not on a
            confirmed quote: its plan is the order's, frozen, and the order's own
            page is where its stock is watched until it is cut. */}
        {!planFrozen && (
          <div className={`${segmentClass(part, 'summary')} quote-surface__stock`}>
            <StockAlert branchId={preOrder.branch?.id ?? null} items={stockItems} />
          </div>
        )}

        {/* The result, with the price level down on its totals row. The footer's primary button is
            what recomputes it: this page's "optimize" is Save+Recalculate, server-side. */}
        <OptimizationPreview
          result={optimization}
          isPending={updatePreOrder.isPending}
          error={updatePreOrder.error}
          leveledKeys={leveledKeys}
          // A closed quote still SHOWS which boards were leveled; it just can't move them.
          onToggleLevel={toggleLevel}
          wholeBoardKeys={wholeBoardKeys}
          onToggleWholeBoard={toggleWholeBoard}
          marksDisabled={!canEdit || updatePreOrder.isPending}
          onAdjustLayout={
            canEdit
              ? (focus) => {
                  setEditorFocus(focus)
                  setEditingLayout(true)
                }
              : undefined
          }
          adjustDisabledReason={adjustDisabledReason}
          partClass={(p) =>
            p === 'plan'
              ? segmentClass(part, 'layout')
              : p === 'alerts'
                ? segmentClass(part, 'summary', 'layout')
                : segmentClass(part, 'summary')
          }
          priceLevel={
            canEdit ? (
              <div className="d-flex flex-wrap align-items-center gap-2">
                <span className="eyebrow">Nivel de precio</span>
                <PriceLevelToggle
                  value={priceLevel}
                  onChange={setPriceLevel}
                  disabled={updatePreOrder.isPending}
                />
              </div>
            ) : undefined
          }
        />
      </div>

      {editingLayout && (
        <LayoutEditorModal
          request={editorRequest}
          initial={layoutAdjustments}
          focus={editorFocus}
          onApply={handleApplyLayout}
          onClose={() => setEditingLayout(false)}
        />
      )}

      {/* Pinned footer: leaving, the running totals, the bulk actions, and the one primary action.
          It replaces OptimizeActionBar, a near-copy that sat at the sticky z-tier (1020) and so
          painted over the very dropdowns — "Mover a…" — that open upward out of it. */}
      {/* A closed quote keeps the bar for its «Volver» alone, from `md`: below it that way back is the
          header's «‹», and a bar with nothing else in it would be an empty strip. */}
      {canEdit ? (
        <ActionBar
          onBack={back.go}
          backLabel={back.name}
          backInHeader
          onNext={handleSave}
          nextLabel="Actualizar cotización"
          nextDisabled={!canSave || !isDirty || blocksSave || updatePreOrder.isPending}
          nextHint={saveDisabledHint}
          // No running totals and no selection bar here any more: both belong to the pieces list,
          // which now lives in its panel, and the Despiece row above already carries the counts.
        >
          {optimization && (
            <CButton
              color="secondary"
              variant="outline"
              type="button"
              // From `md`; on a phone it is in the ⋮ (see the menu above).
              className="d-none d-md-inline-flex align-items-center"
              disabled={!canSave || blocksSave || updatePreOrder.isPending}
              onClick={handleAlternative}
              title="Genera una distribución alternativa con las mismas piezas"
            >
              <Icon name="alternative" className="me-1" />
              Otra alternativa
              {variant > 0 && <span className="ms-1 badge text-bg-secondary">#{variant}</span>}
            </CButton>
          )}
        </ActionBar>
      ) : (
        <ActionBar className="d-none d-md-block" onBack={back.go} backLabel={back.name} />
      )}

      {/* The despiece, full screen. Everything it needs travels with it — its own actions menu, its
          own running totals and selection bar — because the page's are behind the backdrop.
          `piecesContainer` is not optional: `SearchableSelect` always portals, and a dropdown left
          on document.body sits at z-index 1000, under this dialog's 1055. Every board picker and
          every tapacanto select would open behind the panel. */}
      <Modal visible={piecesOpen} onClose={closePieces} fullscreen scrollable>
        {/* The title grows to fill the bar rather than the ⋮ carrying `ms-auto`: Bootstrap's
            `.btn-close` inside a `.modal-header` already has `margin-left: auto`, so a second auto
            margin split the free space evenly and parked the menu in the middle of the header. */}
        <CModalHeader className="d-flex align-items-center gap-2">
          <ModalTitle className="flex-grow-1">Despiece · {preOrder.code}</ModalTitle>
          <OptimizerActionsMenu
            onImport={() => setShowImport(true)}
            onExport={exportPiecesCsv}
            exportDisabled={editor.requirements.length === 0}
            onClear={editor.clear}
            onFind={nav.focusSearch}
            onToggleCollapseAll={groups.toggleAll}
            allCollapsed={groups.allCollapsed}
            collapseDisabled={materials.length === 0}
            container={piecesContainer}
          />
        </CModalHeader>
        <CModalBody ref={piecesHostRef}>
          {/* Above the list, not below it: a list long enough to need this warning is long enough
              to bury it. */}
          {missingBanding.length > 0 && (
            <CAlert color="warning" className="py-2 small">
              {missingBanding.length === 1
                ? `La pieza #${missingBanding.map((i) => i + 1).join('')} tiene canto definido pero no seleccionaste el tapacanto.`
                : `Hay ${missingBanding.length} piezas con canto definido pero sin tapacanto (#${missingBanding
                    .map((i) => i + 1)
                    .join(', #')}).`}{' '}
              Selecciona el tapacanto para poder actualizar la cotización.
            </CAlert>
          )}
          <MissingSideAlert
            rows={missingSide}
            onGo={nav.revealPiece}
            blocks="Hace falta para poder actualizar la cotización."
          />
          <AssemblyIssuesAlert
            issues={assemblyIssues}
            onGo={nav.revealPiece}
            blocks="Corrígelo para poder actualizar la cotización."
          />
          <PiecesNav
            nav={nav}
            materials={materials}
            requirements={editor.requirements}
            boards={boards}
          />
          <MaterialGroups
            editor={editor}
            materials={materials}
            boards={boards}
            edgeBandings={edgeBandings}
            nav={nav}
            collapsed={groups.collapsed}
            onToggleGroup={groups.toggle}
            onAddMaterial={addMaterial}
            onUpdateMaterial={updateMaterial}
            onRequestDeleteMaterial={requestDeleteMaterial}
            onDuplicateMaterial={duplicateMaterial}
            container={piecesContainer}
            // The panel is the whole screen, so the list may use it. The pane leaves room for the
            // dialog's header, the nav bar above it and the footer — and, being its own scroll box,
            // it needs no offset for an app header that is not there.
            paneHeight="calc(100dvh - 19rem)"
          />
        </CModalBody>
        <CModalFooter className="d-flex flex-wrap align-items-center gap-2">
          <PiecesSelectionBar editor={editor} materials={materials} boards={boards} />
          <PiecesSummary requirements={editor.requirements} materials={materials} />
          <div className="ms-auto d-flex align-items-center gap-2">
            {/* Closing is not saving, and it never was: editing the list inline never persisted
                either. Said out loud here because a full-screen panel with a button reads more like
                a form than an inline list did. */}
            {isDirty && (
              <span className="text-body-secondary small d-none d-md-inline">
                Los cambios se guardan con «Actualizar cotización»
              </span>
            )}
            <CButton color="primary" onClick={closePieces}>
              Listo
            </CButton>
          </div>
        </CModalFooter>
      </Modal>

      {/* Status history, opened from the badge. It was a section at the foot of the surface, but a
          history is something you go and check, not something you read on the way to the totals. */}
      <Modal visible={showHistory} onClose={() => setShowHistory(false)} size="lg" scrollable>
        <CModalHeader>
          <ModalTitle>Historial de {preOrder.code}</ModalTitle>
        </CModalHeader>
        <CModalBody>
          <StatusHistoryTable
            entries={preOrder.history ?? []}
            renderStatus={(s) => <PreOrderStatusBadge status={s as PreOrderStatus} />}
          />
        </CModalBody>
      </Modal>

      <ChangeClientModal
        visible={showClient}
        onClose={() => setShowClient(false)}
        current={preOrder.client}
        onConfirm={confirmClient}
        pending={changeClient.isPending}
        error={changeClient.error}
        requirePhone={preOrder.status !== 'draft'}
        hint={
          preOrder.status === 'draft'
            ? 'Se guarda de inmediato. El plan y los precios no cambian.'
            : 'Se guarda de inmediato. El enlace de revisión sigue siendo el mismo y mostrará el ' +
              'cliente nuevo; el plan y los precios no cambian.'
        }
      />

      <ChangeBranchModal
        visible={showBranch}
        onClose={() => setShowBranch(false)}
        currentBranchId={preOrder.branch.id}
        onConfirm={confirmBranch}
        pending={changeBranch.isPending}
        error={changeBranch.error}
        hint={
          preOrder.status === 'draft'
            ? 'Se guarda de inmediato. El plan y los precios no cambian.'
            : 'Se guarda de inmediato. El enlace de revisión sigue siendo el mismo y, si el ' +
              'cliente confirma, la orden nace en la sucursal nueva.'
        }
      />

      {/* Reference */}
      <Modal visible={showReference} onClose={() => setShowReference(false)} fullscreen="md">
        <CModalHeader>
          <ModalTitle>Referencia</ModalTitle>
        </CModalHeader>
        <CModalBody>
          <CFormTextarea
            rows={2}
            maxLength={512}
            autoFocus
            value={referenceDraft}
            onChange={(e) => setReferenceDraft(e.target.value)}
            placeholder="Ej.: Proyecto Casa Pérez — cocina y closet"
          />
          <div className="form-text">
            Nombre del proyecto u obra. Se imprime en todos los documentos y la ve el cliente.
          </div>
        </CModalBody>
        <CModalFooter>
          <CButton color="secondary" variant="outline" onClick={() => setShowReference(false)}>
            Cancelar
          </CButton>
          <CButton color="primary" onClick={applyReference}>
            Listo
          </CButton>
        </CModalFooter>
      </Modal>

      {/* Delete material modal: move its pieces to another material or delete them together */}
      <DeleteMaterialModal
        material={deleteTarget}
        pieceCount={
          deleteTarget
            ? editor.requirements.filter((r) => r.materialUid === deleteTarget.uid).length
            : 0
        }
        otherMaterials={deleteTarget ? materials.filter((m) => m.uid !== deleteTarget.uid) : []}
        boards={boards}
        onMove={handleMovePieces}
        onDeleteWithPieces={handleDeleteMaterialWithPieces}
        onClose={() => setDeleteTarget(null)}
        container={piecesContainer}
      />

      {/* Import pieces modal */}
      <ImportPiecesModal
        visible={showImport}
        materials={materials}
        boards={boards}
        onClose={() => setShowImport(false)}
        onImport={handleImport}
        container={piecesContainer}
      />

      {/* The link, shown once. Mounted on the state so its copy flash resets per link. */}
      {shareLink && (
        <ShareReviewLinkModal
          state={shareLink}
          code={preOrder.code}
          onClose={() => setShareLink(null)}
        />
      )}

      <ConfirmDialog
        visible={showRegenModal}
        title="Regenerar enlace de revisión"
        confirmLabel="Regenerar"
        pending={createReviewLink.isPending}
        onConfirm={handleGenerateLink}
        onClose={() => setShowRegenModal(false)}
      >
        El enlace anterior deja de funcionar de inmediato.
      </ConfirmDialog>

      {/* Duplicate confirmation modal. Not a destructive action, so it is not a warning: the
          question is worth asking because the button sits one click away in a strip the seller
          reads on every closed quote, and an accidental copy costs a row plus a slot in the
          client's open-quotes cap. The body says what the copy will and won't be, which is the
          part nobody can guess from the label. */}
      <ConfirmDialog
        visible={showDuplicateModal}
        title={`Duplicar ${preOrder.code}`}
        confirmLabel="Duplicar"
        pending={duplicatePreOrder.isPending}
        onConfirm={handleDuplicate}
        onClose={() => setShowDuplicateModal(false)}
        note={`Los precios se recalculan con el catálogo actual, así que el total puede cambiar. ${preOrder.code} no se modifica.`}
      >
        Se creará una cotización nueva con los mismos materiales, piezas y servicios, y con una
        vigencia que arranca hoy.
      </ConfirmDialog>

      <ConfirmDialog
        visible={showDeleteModal}
        title={`Eliminar ${preOrder.code}`}
        confirmLabel="Eliminar"
        tone="danger"
        pending={deletePreOrder.isPending}
        onConfirm={handleDelete}
        onClose={() => setShowDeleteModal(false)}
      >
        La cotización se borra y esta acción no puede deshacerse.
      </ConfirmDialog>
      {confirmDialog}
    </>
  )
}

// Page shell: handles loading/error, then delegates to PreOrderView
const PreOrderDetailPage = () => {
  const { id } = useParams<{ id: string }>()
  const numId = id ? Number(id) : undefined
  const { data: preOrder, isLoading, refetch } = usePreOrder(numId)
  const back = useBack()
  // The trail and the tab say «PRE-000123», and so does the «Volver» of what is opened from here.
  useRecordLabel(preOrder?.code)

  if (isLoading) return <LoadingBlock variant="detail" label="Cargando la cotización…" />

  if (!preOrder) {
    return (
      <ErrorState
        title="No se pudo cargar la cotización."
        onRetry={() => void refetch()}
        action={
          <CButton color="secondary" variant="ghost" onClick={back.go}>
            Volver a {back.name}
          </CButton>
        }
      />
    )
  }

  return <PreOrderView preOrder={preOrder} />
}

export default PreOrderDetailPage
