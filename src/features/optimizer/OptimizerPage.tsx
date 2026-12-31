import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CButton } from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import { MASK, resetOptimizerSession, track } from 'src/shared/analytics'
import { apiErrorMessage } from 'src/shared/api/errors'
import useFullscreen from 'src/shared/hooks/useFullscreen'
import AppToaster from 'src/shared/components/AppToaster'
import { useToastStore } from 'src/shared/store/toastStore'
import { useBoards, useEdgeBandings, useOptimize } from './useOptimizer'
import { useSaveDraft } from './useDrafts'
import { draftsApi } from './draftsApi'
import {
  EDGE_NOTATION_BY_LENGTH,
  buildPayload,
  canonicalMaterialKeys,
  cloneMaterial,
  emptyMaterial,
  isPristineMaterial,
  normalizeMaterials,
  isRequirementEmpty,
  piecesMissingBandingProduct,
  requirementIssues,
  requirementsByLength,
} from './optimizerForm'
import type { MaterialForm, RequirementForm, RequirementIssue } from './optimizerForm'
import type { LayoutAdjustment, OptimizeResponse, OptimizerDraftPayload } from './types'
import { clearAutosave, loadAutosave, saveAutosave } from './optimizerStorage'
import type { OptimizerScope, ProjectRef } from './optimizerStorage'
import { DISCARD_ADJUSTMENTS, DISCARD_PROJECT_WORK, DISCARD_WORK } from './confirmations'
import { useConfirm } from 'src/shared/hooks/useConfirm'
import {
  buildServiceLines,
  pricingWithServices,
  serviceLineFromApi,
  useServiceLines,
} from 'src/features/preorders/useServiceLines'
import { unbilledWorks, withPieces } from 'src/features/preorders/pieceServiceLines'
import { useServiceCatalog } from 'src/features/services/useServices'
import { fmtMoney } from 'src/features/review/format'
import { downloadCsv, requirementsToCsv } from './piecesCsv'
import { optimizerApi } from './optimizerApi'
import { usePiecesEditor } from './usePiecesEditor'
import { assemblyRowIssues } from './assemblyRows'
import { piecesMissingWorkSide } from './pieceWork'
import { useCollapsedGroups } from './useCollapsedGroups'
import { usePiecesNavigation } from './usePiecesNavigation'
import { useEditorShortcuts } from './useEditorShortcuts'
import { usePasteCopiedCell } from './usePasteCopiedCell'
import { useQuoteDraft } from './useQuoteDraft'
import { useCreateQuote } from './useCreateQuote'
import {
  MISSING_SIDE_REASON,
  assemblyReason,
  codesOf,
  signatureOf,
  unplacedReason,
  useOptimizerWizard,
} from './useOptimizerWizard'
import type { StepId } from './useOptimizerWizard'
import WizardSteps from './WizardSteps'
import ActionBar from 'src/shared/components/ActionBar'
import OptimizerActionsMenu from './OptimizerActionsMenu'
import PiecesSelectionBar from './PiecesSelectionBar'
import PiecesSummary from './PiecesSummary'
import PiecesStep from './steps/PiecesStep'
import LayoutStep from './steps/LayoutStep'
import CostsStep from './steps/CostsStep'
import QuoteStep from './steps/QuoteStep'
import DeleteMaterialModal from './DeleteMaterialModal'
import ImportPiecesModal from './ImportPiecesModal'
import DraftsModal from './DraftsModal'
import SaveDraftModal from './SaveDraftModal'
import LayoutEditorModal from './layoutEditor/LayoutEditorModal'
import type { EditorFocus } from './layoutEditor/useLayoutEditor'
import OptimizingOverlay from './OptimizingOverlay'
import { PlanFacts } from './CutLayoutDiagram'
import Spinner from 'src/shared/components/Spinner'
import { fmtMeters } from 'src/shared/utils/format'
import { useSaveProject, useSetProjectStatus } from 'src/features/projects/useProjects'
import SaveProjectModal from 'src/features/projects/SaveProjectModal'
import type { ProjectDetails } from 'src/features/projects/SaveProjectModal'
import { PROJECTS_PATH } from 'src/features/projects/paths'

// One-line summary of the blocked rows, for the toast. The per-row reasons stay in the alert.
const issuesSummary = (issues: RequirementIssue[]): string => {
  const rows = issues.map((i) => `#${i.index + 1}`).join(', ')
  return issues.length === 1
    ? `No se optimizó: la fila ${rows} está incompleta (${issues[0]?.reasons.join(', ')}).`
    : `No se optimizó: ${issues.length} piezas incompletas (filas ${rows}).`
}

interface OptimizerWorkspaceProps {
  // `quote`: «Cotizar», the wizard that ends in a pre-order. `project`: «Diseñar», the designer's —
  // the same three steps up to Costos, saved to a project and handed to the sellers instead of
  // quoted. A project's work has its own autosave, and no services (the seller bills them).
  mode: 'quote' | 'project'
}

// Shell of the cut wizard: it owns every piece of workspace state and hands it to whichever step is
// active. The steps themselves are presentational. Nothing lives in a store because the step lives
// in a search param, which never changes `location.pathname` — so this component is never remounted
// and plain `useState` survives the whole flow.
export const OptimizerWorkspace = ({ mode }: OptimizerWorkspaceProps) => {
  const isProject = mode === 'project'
  const scope: OptimizerScope = isProject ? 'project' : 'quote'
  // Safety net: read the previous session's autosave ONCE (lazy initializer) and use it
  // to hydrate the initial state, instead of a mount effect with setState.
  const [bootstrap] = useState(() => loadAutosave(scope))
  const navigate = useNavigate()

  const [materials, setMaterials] = useState<MaterialForm[]>(() =>
    bootstrap?.materials?.length ? normalizeMaterials(bootstrap.materials) : [emptyMaterial()],
  )
  const [showImport, setShowImport] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<MaterialForm | null>(null)

  // --- Draft persistence ---
  const [draftId, setDraftId] = useState<number | null>(bootstrap?.draftId ?? null)
  const [draftName, setDraftName] = useState(bootstrap?.draftName ?? '')
  const [showDrafts, setShowDrafts] = useState(false)
  const [showSaveDraft, setShowSaveDraft] = useState(false)
  const [priceLevel, setPriceLevel] = useState(1)
  // Alternative-solution seed: bumped by "Otra alternativa" to explore different layouts.
  const [variant, setVariant] = useState(0)
  // The seller's hand adjustments to the plan (the layout editor), sent with every run. They are
  // laid over the server's cached plan, so applying one re-prices instead of searching again.
  const [layoutAdjustments, setLayoutAdjustments] = useState<LayoutAdjustment[] | null>(
    () => bootstrap?.layoutAdjustments ?? null,
  )
  const [editingLayout, setEditingLayout] = useState(false)
  // The sheet the diagram viewer was showing when "Ajustar distribución" was pressed.
  const [editorFocus, setEditorFocus] = useState<EditorFocus | null>(null)
  const [loadingDraftId, setLoadingDraftId] = useState<number | null>(null)
  // The designer's project this work is saved to («Diseñar»), or the one a seller is quoting
  // («Cotizar» from the projects listing, whose id rides on the quote).
  const [project, setProject] = useState<ProjectRef | null>(bootstrap?.project ?? null)
  // The first save of a project asks for its name; `ready` hands it to the sellers right after.
  const [saveProjectIntent, setSaveProjectIntent] = useState<'save' | 'ready' | null>(null)
  const [savedFlash, setSavedFlash] = useState(false)
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // The per-board level mark re-prices on the server (same cached cut plan, only the `pricing`
  // block moves), so a burst of checkbox clicks is collapsed into one request. `recalcScheduled`
  // turns the "Recalculando…" hint on from the CLICK: during the debounce window
  // `optimize.isPending` is still false, and the total on screen is one the user is about to
  // stop believing.
  const [recalcScheduled, setRecalcScheduled] = useState(false)
  const recalcTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Whether the run in flight is a cut SEARCH rather than a re-price. A search reshapes the sheets,
  // so the viewport overlay is right; a re-price only moves the money and already announces itself
  // with "Recalculando…" beside the level. Without the split, ticking a Nivel checkbox would
  // black out the whole screen over a number that moves by cents.
  const [isSearching, setIsSearching] = useState(false)
  // Half-filled rows found on the last attempt to leave the Despiece step; blocks the advance.
  const [issues, setIssues] = useState<RequirementIssue[]>([])

  const {
    containerRef,
    isFullscreen,
    isSupported: canFullscreen,
    toggle,
  } = useFullscreen<HTMLDivElement>()
  // Modals and dropdown menus must portal INSIDE the fullscreen host: document.body sits outside
  // the fullscreen element, so anything portaled there mounts but is never painted.
  const modalContainer = useCallback(() => containerRef.current, [containerRef])
  const [confirm, confirmDialog] = useConfirm({ container: modalContainer })
  const addToast = useToastStore((s) => s.addToast)

  const { data: boards = [] } = useBoards()
  const { data: edgeBandings = [] } = useEdgeBandings()
  const optimize = useOptimize()
  const pieces = usePiecesEditor(materials, bootstrap?.requirements)
  const pasteCopiedCell = usePasteCopiedCell(pieces)
  // Billed additional services (Costos step). Workspace state like the pieces: it has to survive
  // stepping between Costos and Cotización, land in the autosave, and ride in a saved draft.
  // What is stored is what the seller typed; the lines the pieces carry are counted below (`billed`).
  const services = useServiceLines(() => (bootstrap?.services ?? []).map(serviceLineFromApi))
  const serviceCatalog = useServiceCatalog()
  // Client, branch and reference of the Cotización step. Workspace state for the same reason the
  // services are: only the active step is mounted, so holding it inside `QuoteStep` meant one
  // "Atrás" emptied the form.
  // A quote made from a project starts with its name as the reference.
  const quote = useQuoteDraft(isProject ? '' : (bootstrap?.project?.name ?? ''))
  const saveDraft = useSaveDraft()
  const saveProject = useSaveProject()
  const setProjectStatus = useSetProjectStatus()
  const groups = useCollapsedGroups(materials)
  // Finding a piece and getting to it. A view over the editor, never a filter — see the note in the
  // hook: every index in `pieces` is positional, so hiding a row would repoint the selection.
  const nav = usePiecesNavigation({
    requirements: pieces.requirements,
    materials,
    boards,
    collapsed: groups.collapsed,
    expand: groups.expand,
  })

  // Returns the new uid so the list can open its material modal on it: with the
  // inline board form gone, "Agregar material" would otherwise leave an empty
  // card and make the seller hunt for the way in. Same number of clicks as when
  // the form auto-opened.
  const addMaterial = () => {
    const created = emptyMaterial()
    setMaterials((ms) => [...ms, created])
    return created.uid
  }
  const updateMaterial = <K extends keyof MaterialForm>(
    uid: string,
    field: K,
    value: MaterialForm[K],
  ) => setMaterials((ms) => ms.map((m) => (m.uid === uid ? { ...m, [field]: value } : m)))

  // Duplicates a material section together with all of its pieces: a fresh-uid material clone is
  // inserted right after the source, and its pieces are cloned and re-pointed to the new uid.
  const duplicateMaterial = (m: MaterialForm) => {
    const clone = cloneMaterial(m)
    setMaterials((ms) => {
      const i = ms.findIndex((x) => x.uid === m.uid)
      return [...ms.slice(0, i + 1), clone, ...ms.slice(i + 1)]
    })
    pieces.duplicateGroup(m.uid, clone.uid)
  }

  // Material removal is confirmed through DeleteMaterialModal: pieces are either moved to another
  // material or deleted along with it.
  const requestDeleteMaterial = (m: MaterialForm) => setDeleteTarget(m)

  const handleMovePieces = (destUid: string) => {
    if (!deleteTarget) return
    pieces.movePiecesTo(deleteTarget.uid, destUid)
    setMaterials((ms) => ms.filter((m) => m.uid !== deleteTarget.uid))
    setDeleteTarget(null)
  }

  const handleDeleteMaterialWithPieces = () => {
    if (!deleteTarget) return
    pieces.removePiecesOf(deleteTarget.uid)
    setMaterials((ms) => {
      const remaining = ms.filter((m) => m.uid !== deleteTarget.uid)
      return remaining.length ? remaining : [emptyMaterial()]
    })
    setDeleteTarget(null)
  }

  // Memoized because it also feeds the staleness signature, and it used to be rebuilt on every
  // render — including every keystroke in the pieces grid.
  const built = useMemo(
    () => buildPayload(materials, pieces.requirements, serviceCatalog),
    [materials, pieces.requirements, serviceCatalog],
  )
  const billed = useMemo(
    () => (isProject ? services : withPieces(services, built.requirements, serviceCatalog)),
    [isProject, services, built.requirements, serviceCatalog],
  )
  const canOptimize = built.validCount > 0
  // Pieces with banding sides but no tapacanto: fine to optimize (geometry), but block quoting.
  const missingBanding = piecesMissingBandingProduct(pieces.requirements)
  const missingSide = useMemo(
    () => piecesMissingWorkSide(pieces.requirements),
    [pieces.requirements],
  )
  // Assemblies whose layers disagree: fine to optimize (each layer grows from its own size), but
  // the API refuses to save them, so they block quoting like a missing tapacanto.
  const assemblyIssues = useMemo(
    () => assemblyRowIssues(pieces.requirements),
    [pieces.requirements],
  )

  const hasPieceData = pieces.requirements.some((r) => !isRequirementEmpty(r))
  // Optimizing stays available as soon as any row has data, even when none is valid yet: gating it
  // on `canOptimize` would leave a sheet of half-filled rows with a dead button and no explanation
  // of what is missing. The click reports the issues instead.
  const canRunOptimize = hasPieceData

  // `optimize.data` is wiped the moment a new run starts (query-core sets `data: undefined` on
  // 'pending'), so the last good result is kept here. Without it every recompute would momentarily
  // look like "no result": the wizard would drop its reachable step and bounce the user out of
  // Costos mid-recalculation, and the board would blank under the overlay instead of dimming.
  const [lastResult, setLastResult] = useState<OptimizeResponse | undefined>(undefined)
  const result = optimize.data ?? lastResult
  const hasResult = !!result

  // Signature of the current inputs, against the one that produced the result on screen. Both are
  // built from the payload actually SENT (post-prune), never from this render: pruning empty rows
  // changes the signature, and seeding it from here would make the auto-run loop.
  const signature = useMemo(
    () => signatureOf(built.materials, built.requirements, variant, priceLevel, layoutAdjustments),
    [built, variant, priceLevel, layoutAdjustments],
  )
  // Set on SUCCESS: it claims "the result on screen was computed from these inputs", which a failed
  // run has not earned.
  const [resultSignature, setResultSignature] = useState<string | null>(null)
  const isStale = hasResult && resultSignature !== signature
  // The workshop codes the diagram on screen prints, against the ones on the pieces now. Not part of
  // `isStale`: the plan and its prices still stand, only what is written on the pieces does not.
  const codes = useMemo(() => codesOf(built.requirements), [built])
  const [resultCodes, setResultCodes] = useState<string | null>(null)
  const isRelabelled = hasResult && resultCodes !== codes
  // Set on SETTLE, and read only by the auto-run effect: a run that failed must not be retried
  // forever just because it left the result stale. Separate from the above because "we tried this"
  // and "this is what we are showing" stop being the same thing as soon as a run can fail.
  const attemptedSignature = useRef<string | null>(null)

  // The first wall against a quote with pieces its plan does not cut: the Cotización step stays
  // locked until every piece fits. The API refuses the same quote too, but by then the seller has
  // filled in the client and the reference for nothing.
  const unplacedCount = (result?.unplaced ?? []).reduce((acc, u) => acc + u.quantity, 0)
  const wizard = useOptimizerWizard({
    hasPieceData,
    hasResult,
    canQuote:
      hasResult &&
      missingBanding.length === 0 &&
      missingSide.length === 0 &&
      unplacedCount === 0 &&
      assemblyIssues.length === 0,
    unplacedCount,
    assemblyIssueCount: new Set(assemblyIssues.map((it) => it.key)).size,
    missingSideCount: missingSide.length,
    withQuote: !isProject,
  })
  const onPieces = wizard.step === 'pieces'
  // «Crear cotización» rides in the action bar like every step's next move, so the page owns it.
  const createQuote = useCreateQuote({
    result,
    materials: built.materials,
    requirements: built.requirements,
    priceLevel,
    variant,
    layoutAdjustments,
    services: billed.lines,
    draft: quote.draft,
    projectId: isProject ? null : project?.id,
    onCreated: () => clearAutosave('quote'),
  })
  const savingProject = saveProject.isPending || setProjectStatus.isPending
  // The two steps that read the plan; the run and "Volver a optimizar" belong to them.
  const onPlan = wizard.step === 'layout' || wizard.step === 'costs'

  // Is there work that would be lost on reset? (more than one material, any with data, or non-empty pieces)
  const hasWork =
    materials.length > 1 ||
    materials.some((m) => m.boardId || m.label || (m.offcuts ?? []).length > 0) ||
    hasPieceData

  // Debounced autosave: persists the form state as-is (including incomplete rows).
  // If the form is empty (e.g. after "New"/"Discard"), clears instead of writing an empty state,
  // so a later refresh does not show the "restored" notice with no content.
  useEffect(() => {
    const t = setTimeout(() => {
      if (hasWork) {
        saveAutosave(
          {
            version: 1,
            edgeNotation: EDGE_NOTATION_BY_LENGTH,
            savedAt: Date.now(),
            draftId,
            draftName,
            materials,
            requirements: pieces.requirements,
            services: buildServiceLines(services.lines),
            layoutAdjustments,
            project,
          },
          scope,
        )
      } else {
        clearAutosave(scope)
      }
    }, 800)
    return () => clearTimeout(t)
  }, [
    materials,
    pieces.requirements,
    services.lines,
    draftId,
    draftName,
    hasWork,
    layoutAdjustments,
    project,
    scope,
  ])

  // Clean up the "Guardado" flash and pending-recompute timers on unmount.
  useEffect(
    () => () => {
      if (flashTimer.current) clearTimeout(flashTimer.current)
      if (recalcTimer.current) clearTimeout(recalcTimer.current)
    },
    [],
  )

  // The restored-session notice is a toast, not a banner: it is read once and never acted on, so a
  // permanent strip above the editor was paying page height for it forever. Discarding the restored
  // work is what "Nuevo" already does, so the notice needs no action of its own.
  // A project just opened from the listing says so instead (`opened`, written only by the listing).
  useEffect(() => {
    if (!bootstrap) return
    const projectName = bootstrap.project?.name
    const message =
      bootstrap.opened && projectName
        ? isProject
          ? `Abriste el proyecto «${projectName}».`
          : `Cotizando el proyecto «${projectName}». Elige el cliente en Cotización.`
        : projectName
          ? `Restauramos tu trabajo de la sesión anterior. Proyecto: ${projectName}.`
          : bootstrap.draftName
            ? `Restauramos tu trabajo de la sesión anterior. Borrador: ${bootstrap.draftName}.`
            : 'Restauramos tu trabajo de la sesión anterior.'
    addToast(message, 'info', { mask: !!(projectName || bootstrap.draftName) })
  }, [bootstrap, addToast, isProject])

  const flashSaved = () => {
    setSavedFlash(true)
    if (flashTimer.current) clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setSavedFlash(false), 2000)
  }

  const draftPayload = (): OptimizerDraftPayload => ({
    version: 1,
    edgeNotation: EDGE_NOTATION_BY_LENGTH,
    materials,
    requirements: pieces.requirements,
    additionalServices: buildServiceLines(services.lines),
    layoutAdjustments,
  })

  const resetWorkspace = () => {
    setMaterials([emptyMaterial()])
    pieces.clear()
    services.set([])
    quote.reset()
    setDraftId(null)
    setDraftName('')
    setProject(null)
    setVariant(0)
    setLayoutAdjustments(null)
    setIssues([])
    optimize.reset()
    setLastResult(undefined)
    setResultSignature(null)
    attemptedSignature.current = null
    clearAutosave(scope)
    resetOptimizerSession()
    wizard.goTo('pieces')
  }

  const newJob = async () => {
    if (hasWork && !(await confirm(isProject ? DISCARD_PROJECT_WORK : DISCARD_WORK))) return
    resetWorkspace()
  }
  const handleNew = () => void newJob()

  // "Save draft": PUT if a draftId exists; otherwise prompt for a name and create (POST).
  const handleSaveDraft = () => {
    if (draftId) {
      saveDraft.mutate(
        { id: draftId, name: draftName, payload: draftPayload() },
        { onSuccess: flashSaved },
      )
    } else {
      setShowSaveDraft(true)
    }
  }

  const handleSaveNewDraft = (name: string, branchId: number | null) => {
    saveDraft.mutate(
      { name, payload: draftPayload(), branchId: branchId ?? undefined },
      {
        onSuccess: (d) => {
          setDraftId(d.id)
          setDraftName(d.name)
          setShowSaveDraft(false)
          flashSaved()
        },
      },
    )
  }

  // --- The designer's project («Diseñar») ---

  // What a project stores: the form as it stands, like a draft, without services.
  const projectPayload = (): OptimizerDraftPayload => ({
    version: 1,
    edgeNotation: EDGE_NOTATION_BY_LENGTH,
    materials,
    requirements: pieces.requirements,
    layoutAdjustments,
  })

  const projectFailed = (error: Error) =>
    addToast(apiErrorMessage(error, 'No se pudo guardar el proyecto.') ?? '', 'danger')

  // Hands the saved project to the sellers, and leaves: the work is theirs now, so the optimizer's
  // copy goes and the designer lands back on their projects.
  const markReady = (saved: ProjectRef) =>
    setProjectStatus.mutate(
      { id: saved.id, status: 'ready' },
      {
        onSuccess: () => {
          addToast(`«${saved.name}» quedó listo para cotizar.`, 'success', { mask: true })
          clearAutosave('project')
          resetOptimizerSession()
          void navigate(PROJECTS_PATH)
        },
        onError: projectFailed,
      },
    )

  // «Guardar proyecto»: writes the despiece to the project; the first time, asks what it is called.
  // With `thenReady`, «Marcar como listo»: saves it and hands it over.
  const handleSaveProject = (thenReady = false) => {
    if (!project) {
      setSaveProjectIntent(thenReady ? 'ready' : 'save')
      return
    }
    saveProject.mutate(
      { id: project.id, data: { payload: projectPayload() } },
      {
        onSuccess: () => (thenReady ? markReady(project) : flashSaved()),
        onError: projectFailed,
      },
    )
  }

  const handleCreateProject = (details: ProjectDetails) => {
    const andReady = saveProjectIntent === 'ready'
    saveProject.mutate(
      { data: { ...details, payload: projectPayload() } },
      {
        onSuccess: (created) => {
          const saved = { id: created.id, name: created.name }
          setProject(saved)
          setSaveProjectIntent(null)
          if (andReady) markReady(saved)
          else flashSaved()
        },
      },
    )
  }

  // Load a draft from the server: fetches its detail and rebuilds the form exactly.
  const handleLoadDraft = async (id: number) => {
    setLoadingDraftId(id)
    try {
      const d = await draftsApi.get(id)
      // Drafts saved before the material modal carry the old shape.
      setMaterials(normalizeMaterials(d.payload.materials))
      // A draft saved before `L` was the longer side comes back with its wider rows moved.
      pieces.addMany(requirementsByLength(d.payload.requirements, d.payload.edgeNotation), true)
      // Optional: drafts saved before services existed have no such key.
      services.set((d.payload.additionalServices ?? []).map(serviceLineFromApi))
      // Keyed by the form uids the draft restores, so they still name the same materials.
      setLayoutAdjustments(d.payload.layoutAdjustments ?? null)
      resetOptimizerSession()
      // A loaded draft describes a different job, so the client and the reference of the previous
      // one go with the result on screen.
      quote.reset()
      setDraftId(d.id)
      setDraftName(d.name)
      // A draft is another job: it is no longer the project that was being quoted.
      setProject(null)
      setShowDrafts(false)
      // A loaded draft describes a different job: the result on screen is not its.
      optimize.reset()
      setLastResult(undefined)
      setResultSignature(null)
      attemptedSignature.current = null
      wizard.goTo('pieces')
    } finally {
      setLoadingDraftId(null)
    }
  }

  // Runs the search. Every override exists for the same reason: the control that triggers the run
  // also calls its own setState, which has not landed yet on this tick — so the new value has to
  // travel with the call rather than be read back from state.
  const runOptimize = useCallback(
    (
      overrides: {
        variant?: number
        priceLevel?: number
        materials?: MaterialForm[]
        layoutAdjustments?: LayoutAdjustment[] | null
        relabel?: boolean
      } = {},
    ) => {
      const nextVariant = overrides.variant ?? variant
      const nextLevel = overrides.priceLevel ?? priceLevel
      const nextAdjustments =
        overrides.layoutAdjustments !== undefined ? overrides.layoutAdjustments : layoutAdjustments
      // Read off the overrides rather than from a flag every caller would have to pass: only the
      // level change, the per-board marks (which travel as `materials`), a hand adjustment and new
      // workshop codes are re-prices. Everything else — the auto-run, another alternative — searches.
      const reprice =
        !!overrides.relabel ||
        overrides.priceLevel !== undefined ||
        overrides.materials !== undefined ||
        overrides.layoutAdjustments !== undefined

      const payload = buildPayload(
        overrides.materials ?? materials,
        pieces.requirements,
        serviceCatalog,
      )
      if (payload.validCount === 0) {
        addToast('No hay piezas válidas para optimizar. Revisa materiales y medidas.', 'warning')
        // Nothing was sent, so no `onSettled` will fire: a scheduled recompute that lands here
        // would otherwise leave "Recalculando…" on screen forever.
        setRecalcScheduled(false)
        setIsSearching(false)
        return
      }
      setIsSearching(!reprice)
      const signatureWith = (adjustments: LayoutAdjustment[] | null) =>
        signatureOf(payload.materials, payload.requirements, nextVariant, nextLevel, adjustments)
      let sent = signatureWith(nextAdjustments)
      const sentCodes = codesOf(payload.requirements)
      optimize.mutate(
        {
          materials: payload.materials,
          requirements: payload.requirements,
          priceLevel: nextLevel,
          variant: nextVariant,
          layoutAdjustments: nextAdjustments,
        },
        {
          onSuccess: (data) => {
            setLastResult(data)
            // A hand adjustment the new inputs no longer admit (a piece added, a board changed) is
            // dropped by the server, which says so. Keep only what it applied, so the next run does
            // not send it again — and so the result is not immediately "stale" against it.
            if (nextAdjustments && data.layoutIssues?.length) {
              const applied = data.layoutAdjustments?.length ? data.layoutAdjustments : null
              setLayoutAdjustments(applied)
              sent = signatureWith(applied)
              addToast(
                'Se descartaron ajustes manuales que ya no aplican a este despiece.',
                'warning',
              )
            }
            setResultSignature(sent)
            setResultCodes(sentCodes)
          },
          onSettled: () => {
            attemptedSignature.current = sent + sentCodes
            setRecalcScheduled(false)
            setIsSearching(false)
          },
        },
      )
    },
    [
      materials,
      pieces.requirements,
      serviceCatalog,
      variant,
      priceLevel,
      layoutAdjustments,
      optimize,
      addToast,
    ],
  )

  // Leaving the Despiece step cleans up after the editor and then refuses ambiguous input: blank
  // rows (one is left behind by every "Agregar pieza" and every Enter on the last row) are dropped
  // silently, while rows the user started but left half-filled block the advance — carrying them
  // forward would quietly cut a different job than the one on screen.
  const handleLeavePieces = (): boolean => {
    const rows = pieces.pruneEmpty()
    const found = requirementIssues(rows, materials)
    setIssues(found)
    // A refusal must announce itself: the alert sits at the top of a list that may be scrolled away
    // from the button that was just pressed.
    if (found.length > 0) {
      addToast(issuesSummary(found), 'danger')
      return false
    }
    return true
  }

  const handleNext = () => {
    if (wizard.step === 'pieces' && !handleLeavePieces()) return
    wizard.next()
  }

  const handleSelectStep = (id: StepId) => {
    // Moving forward past Despiece goes through the same validation as "Siguiente".
    if (wizard.step === 'pieces' && id !== 'pieces' && !handleLeavePieces()) return
    wizard.goTo(id)
  }

  // Entering any step past Despiece computes what is missing: a first run, or a re-run because the
  // pieces changed. Every one of them reads the result — Optimización draws it, Costos prices it,
  // Cotización sums it up — and the trail lets the seller jump straight from Despiece to any of
  // them, so arriving is what runs it, wherever they land. Cotización included: without it, a
  // measure changed in Despiece and a click on "Cotización" showed the previous plan's total. If the
  // new plan leaves a piece out, the wizard's clamp sends the seller back to Costos, where it says so.
  // The Despiece step already validated, so there is nothing to report here. Note the wizard gates
  // these steps on piece DATA, not on a result: gating them on a result would mean this effect could
  // never fire.
  useEffect(() => {
    if (wizard.step === 'pieces') return
    if (optimize.isPending || !canOptimize) return
    // A debounced re-price is already on its way with these very inputs. Ticking a per-board mark
    // moves the signature, so without this the effect would fire the SAME payload one render later
    // — and with no overrides, which reads as a search: the fullscreen overlay over a number that
    // moves by cents, plus a duplicate request 300 ms before the real one.
    if (recalcScheduled) return
    if (hasResult && !isStale && !isRelabelled) return
    // Already attempted and it did not succeed: leave the error on screen rather than retrying the
    // same payload on every render.
    if (attemptedSignature.current === signature + codes) return
    runOptimize({ relabel: hasResult && !isStale })
  }, [
    wizard.step,
    optimize.isPending,
    canOptimize,
    recalcScheduled,
    hasResult,
    isStale,
    isRelabelled,
    signature,
    codes,
    runOptimize,
  ])

  const handleOptimize = () => runOptimize()

  // Changing the price level recomputes on the spot: only the money in the response changes and
  // `/optimize` is cached by input hash, so the cut search is not redone — the cost tables just
  // catch up with the level on screen.
  const handlePriceLevelChange = (level: number) => {
    setPriceLevel(level)
    if (canOptimize) runOptimize({ priceLevel: level })
  }

  // A summary row is one PAYLOAD material, and `buildPayload` merges every catalog block pointing at
  // the same board into one. So both marks are keyed by the canonical uid — the key that row is
  // actually carrying — and a toggle writes every block of the group, never just the canonical one.
  const canonicalKeys = useMemo(() => canonicalMaterialKeys(materials), [materials])
  const keyOf = (m: MaterialForm) => canonicalKeys.get(m.uid) ?? m.uid

  // Which boards get the quote's price level. Nothing is marked until the seller says so, board by
  // board — a client negotiates the melamina and not the MDF.
  const leveledKeys = useMemo(
    () =>
      new Set(
        materials.filter((m) => m.applyPriceLevel).map((m) => canonicalKeys.get(m.uid) ?? m.uid),
      ),
    [materials, canonicalKeys],
  )

  // The total is recomputed by the SERVER rather than here: the flag travels inside the request,
  // so `/optimize` can answer it exactly, and `/optimize` is cached by input hash — the cut search
  // is not redone, only the money. Doing the arithmetic locally would be a second implementation
  // of the pricing rule, and Python's round() is half-to-even while JS's Math.round is half-up:
  // the two disagree by a cent on totals like $85.50 at 15% IVA, which is exactly the kind of
  // number these tables produce.
  // Both per-board marks recompute the same way: debounced, so ticking three boards in a row
  // costs one round trip instead of three.
  const scheduleRecalc = (next: MaterialForm[]) => {
    if (recalcTimer.current) clearTimeout(recalcTimer.current)
    // The timer just cleared is the only thing that would have settled the hint: with no run to
    // reach `onSettled`, leaving the flag up strands "Recalculando…" and the level toggle disabled.
    if (!canOptimize) {
      setRecalcScheduled(false)
      return
    }
    setRecalcScheduled(true)
    recalcTimer.current = setTimeout(() => runOptimize({ materials: next }), 300)
  }

  const handleToggleLevel = (materialKey: string) => {
    const on = leveledKeys.has(materialKey)
    const next = materials.map((m) =>
      keyOf(m) === materialKey ? { ...m, applyPriceLevel: !on } : m,
    )
    setMaterials(next)
    scheduleRecalc(next)
  }

  // Boards the client takes whole even where the optimizer billed a half. Same shape as the
  // level mark, and the same round trip: `wholeBoard` is not in the optimize hash either, so
  // `/optimize` reshapes the CACHED plan (the pieces do not move, the uncut half becomes one
  // leftover) instead of searching again. Doing it here would mean re-deriving the promotion —
  // and the merged billing line — in the browser.
  const wholeBoardKeys = useMemo(
    () =>
      new Set(materials.filter((m) => m.wholeBoard).map((m) => canonicalKeys.get(m.uid) ?? m.uid)),
    [materials, canonicalKeys],
  )

  const handleToggleWholeBoard = (materialKey: string) => {
    const on = wholeBoardKeys.has(materialKey)
    const next = materials.map((m) => (keyOf(m) === materialKey ? { ...m, wholeBoard: !on } : m))
    setMaterials(next)
    scheduleRecalc(next)
  }

  // Bump the seed and recompute — each seed yields a deterministic, cached layout, genuinely
  // different when alternatives exist. This is what "Volver a optimizar" does once a result exists.
  const alternative = async () => {
    if (!canOptimize) return
    // Another alternative is another plan: hand adjustments made on this one would pin its sheets
    // over the new search and hide it. So they go, and the seller is asked first.
    if (layoutAdjustments && !(await confirm(DISCARD_ADJUSTMENTS))) return
    if (layoutAdjustments) track('layout_adjustments_discarded')
    const next = variant + 1
    setVariant(next)
    setLayoutAdjustments(null)
    runOptimize({ variant: next, layoutAdjustments: null })
  }
  const handleAlternative = () => void alternative()

  // The editor works on the plan on screen, so it opens only when that plan matches the inputs.
  const adjustDisabledReason = optimize.isPending
    ? 'Calculando…'
    : isStale
      ? 'Cambiaste el despiece: vuelve a optimizar antes de ajustar la distribución.'
      : undefined

  // Memoised: the editor keys its callbacks on it, and a fresh object per render would make every
  // one of them — and the first-load effect — look new.
  const editorRequest = useMemo(
    () => ({
      materials: built.materials,
      requirements: built.requirements,
      priceLevel,
      variant,
    }),
    [built, priceLevel, variant],
  )

  const handleApplyLayout = (next: LayoutAdjustment[] | null) => {
    setEditingLayout(false)
    setLayoutAdjustments(next)
    runOptimize({ layoutAdjustments: next })
  }

  // What the menu's "Optimizar / Volver a optimizar" and Ctrl+Enter both do: with a result on screen a
  // plain re-run would return the identical layout (the backend caches by input hash), so it becomes
  // "explore another alternative" instead.
  const handleRun = hasResult ? handleAlternative : handleOptimize

  // With the toolbars gone these shortcuts ARE the affordance; the actions menu only documents them.
  // Each one is scoped to the step that owns it — the same reach its menu entry has, so a hint the
  // menu shows is always a hint that works. The "Trabajo" ones are unscoped for the same reason:
  // that section of the menu is on every step.
  //
  // `onExport` is wrapped rather than passed: `handleExport` is declared further down, and a bare
  // reference here would read it before its initialiser. The thunk defers that to keypress time
  // while the conditional keeps the scoping.
  useEditorShortcuts({
    onUndo: onPieces && pieces.canUndo ? pieces.undo : undefined,
    onDeleteSelection: onPieces && pieces.selected.size > 0 ? pieces.removeSelected : undefined,
    onPasteCopied:
      onPieces && pieces.copied && pieces.selected.size > 0
        ? () => pasteCopiedCell(pieces.selected)
        : undefined,
    onToggleCollapseAll: onPieces ? groups.toggleAll : undefined,
    onToggleFullscreen: canFullscreen ? toggle : undefined,
    onOptimize: onPlan && canRunOptimize && !optimize.isPending ? handleRun : undefined,
    onFind: onPieces ? nav.focusSearch : undefined,
    onImport: onPieces ? () => setShowImport(true) : undefined,
    onExport: onPieces && hasPieceData ? () => handleExport() : undefined,
    onNew: handleNew,
    onOpenDrafts: isProject ? undefined : () => setShowDrafts(true),
    onSaveDraft: isProject
      ? savingProject
        ? undefined
        : () => handleSaveProject()
      : saveDraft.isPending
        ? undefined
        : handleSaveDraft,
    onPrevStep: wizard.index > 0 ? wizard.back : undefined,
    // Through `handleNext`, never `wizard.next`: leaving Despiece has to run the same half-filled-row
    // validation the "Siguiente" button runs.
    onNextStep: wizard.canGoNext && !optimize.isPending ? handleNext : undefined,
  })

  // Import: pieces plus the material groups the CSV declared. "Replace" makes the workspace mirror
  // the file, so groups that received no piece are dropped; when appending, only the untouched
  // starter card is — otherwise every import would leave an empty "Tablero sin elegir" group behind.
  const handleImport = (
    rows: RequirementForm[],
    replace: boolean,
    newMaterials: MaterialForm[],
  ) => {
    const used = new Set(pieces.addMany(rows, replace).map((r) => r.materialUid))
    setMaterials((ms) => {
      const merged = [...ms, ...newMaterials]
      const kept = merged.filter((m) => used.has(m.uid) || (!replace && !isPristineMaterial(m)))
      return kept.length ? kept : [emptyMaterial()]
    })
  }

  const handleExport = () =>
    downloadCsv('piezas.csv', requirementsToCsv(pieces.requirements, materials, boards))

  // The client template (.xlsx): what a seller hands a client, who sends it back filled to go in
  // through «Importar / Pegar». Not in «Diseñar»: the designer never deals with clients.
  const handleDownloadTemplate = () => {
    optimizerApi
      .downloadPiecesTemplate()
      .then(() => track('pieces_template_downloaded'))
      .catch((error: Error) =>
        addToast(apiErrorMessage(error, 'No se pudo descargar la plantilla.') ?? '', 'danger'),
      )
  }

  // What «Marcar como listo» waits for on a project: the plan a seller can quote as it stands. The
  // same walls as the Cotización step, since the seller's quote would hit them next. Down here, after
  // `runOptimize`, on purpose: reading `isStale` above it made the React Compiler give up that
  // callback's memoization (react-hooks/preserve-manual-memoization).
  const assemblyCount = new Set(assemblyIssues.map((it) => it.key)).size
  const readyBlockedReason = !hasResult
    ? 'Primero hay que optimizar.'
    : isStale
      ? 'Cambiaste el despiece: vuelve a optimizar.'
      : unplacedCount > 0
        ? `${unplacedReason(unplacedCount)}.`
        : missingBanding.length > 0
          ? 'Falta elegir el tapacanto de algunas piezas.'
          : assemblyCount > 0
            ? `${assemblyReason(assemblyCount)}.`
            : missingSide.length > 0
              ? `${MISSING_SIDE_REASON}.`
              : undefined

  // The step trail with the actions menu at the end of its row: one compact line above the work, and
  // the only thing there is — no title, no toolbar. It stays inside the workspace so it survives
  // element fullscreen, where the app header is not painted.
  const stepBar = (
    <WizardSteps
      steps={wizard.steps}
      index={wizard.index}
      maxIndex={wizard.maxIndex}
      blockedReasonFor={wizard.blockedReasonFor}
      onSelect={handleSelectStep}
      actions={
        <div className="d-flex align-items-center gap-2" style={{ minWidth: 0 }}>
          {/* Whose work this is: the project being drawn, or the one being quoted. Its name may
              be a client's, so it is masked. Not on a phone: the trail and the menu fill the row. */}
          {project && (
            <span
              className="d-none d-md-inline-block small text-body-secondary text-truncate"
              style={{ maxWidth: '20rem' }}
              {...MASK}
            >
              {isProject ? 'Proyecto' : 'Cotizando el proyecto'} <strong>{project.name}</strong>
            </span>
          )}
          <OptimizerActionsMenu
            onFind={onPieces ? nav.focusSearch : undefined}
            onImport={onPieces ? () => setShowImport(true) : undefined}
            onExport={onPieces ? handleExport : undefined}
            exportDisabled={!hasPieceData}
            onDownloadTemplate={onPieces && !isProject ? handleDownloadTemplate : undefined}
            onClear={
              onPieces
                ? () => {
                    pieces.clear()
                    setMaterials([emptyMaterial()])
                  }
                : undefined
            }
            clearsMaterials
            onOptimize={onPlan ? handleRun : undefined}
            hasResult={hasResult}
            optimizeDisabled={!canRunOptimize}
            isOptimizing={optimize.isPending}
            variant={variant}
            onToggleCollapseAll={onPieces ? groups.toggleAll : undefined}
            allCollapsed={groups.allCollapsed}
            collapseDisabled={materials.length === 0}
            onToggleFullscreen={canFullscreen ? toggle : undefined}
            isFullscreen={isFullscreen}
            onNew={handleNew}
            onOpenDrafts={isProject ? undefined : () => setShowDrafts(true)}
            onSaveDraft={isProject ? () => handleSaveProject() : handleSaveDraft}
            saveDraftLabel={isProject ? 'Guardar proyecto' : undefined}
            isSavingDraft={isProject ? savingProject : saveDraft.isPending}
            savedFlash={savedFlash}
            container={modalContainer}
          />
        </div>
      }
    />
  )

  // What the pinned footer carries on its left, per step: the running totals (or the selection's
  // actions) under the pieces, the plan in one line under the sheets.
  const footerLeft = onPieces ? (
    <>
      <PiecesSelectionBar
        editor={pieces}
        materials={materials}
        boards={boards}
        container={modalContainer}
      />
      {/* The totals step aside while rows are marked: the bar is one line and the actions
          are what the user is looking at right then. */}
      {pieces.selected.size === 0 && (
        <PiecesSummary requirements={pieces.requirements} materials={materials} />
      )}
    </>
  ) : wizard.step === 'quote' && result?.pricing ? (
    // What «Crear cotización» is about to put on paper, next to it: on a phone the summary with the
    // total sits a screen below the client field.
    <span className="text-nowrap">
      <span className="text-body-secondary small">Total</span>{' '}
      <strong>{fmtMoney(pricingWithServices(result.pricing, billed.lines).total)}</strong>
    </span>
  ) : wizard.step === 'layout' && result && result.layoutGroups.length > 0 ? (
    // Not on a phone: there it would put the bar on two lines, and the sheet's own stats sit right
    // under it anyway.
    <div className="d-none d-md-flex flex-wrap align-items-center gap-2" style={{ minWidth: 0 }}>
      <PlanFacts
        layoutGroups={result.layoutGroups}
        adjustment={result.adjustmentSummary}
        extra={
          <>
            <span className="small">
              · corte <strong>{fmtMeters(result.totalCutLinearM)}</strong> · tapacanto{' '}
              <strong>{fmtMeters(result.totalEdgeBandingLinearM)}</strong>
            </span>
            {/* Which alternative is on screen: it names the run, it does not measure the plan. */}
            {variant > 0 && (
              <span className="small text-body-secondary">alternativa #{variant}</span>
            )}
          </>
        }
      />
    </div>
  ) : undefined

  return (
    <div ref={containerRef} className="optimizer-workspace">
      {stepBar}

      {/* Over the viewport, whichever step started the search: pinned to a pane it got clipped and
          could scroll out of view. */}
      {isSearching && <OptimizingOverlay />}

      {/* The plan is drawn straight on the page (see `LayoutStep`); every other step sits on one
          surface. The footer below stays on the page background — that contrast is what separates it
          from the work. */}
      {wizard.step === 'layout' && (
        <LayoutStep
          result={result}
          isSearching={isSearching}
          error={optimize.error}
          isStale={isStale}
          onRetry={handleOptimize}
          onAdjust={(focus) => {
            track('layout_editor_opened')
            setEditorFocus(focus)
            setEditingLayout(true)
          }}
          adjustDisabledReason={adjustDisabledReason}
          onToggleFullscreen={canFullscreen ? toggle : undefined}
          isFullscreen={isFullscreen}
        />
      )}

      {wizard.step !== 'layout' && (
        <div className="surface">
          {wizard.step === 'pieces' && (
            <PiecesStep
              editor={pieces}
              materials={materials}
              boards={boards}
              edgeBandings={edgeBandings}
              container={modalContainer}
              nav={nav}
              issues={issues}
              onDismissIssues={() => setIssues([])}
              missingBanding={missingBanding}
              assemblyIssues={assemblyIssues}
              missingSide={missingSide}
              collapsed={groups.collapsed}
              onToggleGroup={groups.toggle}
              onAddMaterial={addMaterial}
              onUpdateMaterial={updateMaterial}
              onRequestDeleteMaterial={requestDeleteMaterial}
              onDuplicateMaterial={duplicateMaterial}
            />
          )}

          {wizard.step === 'costs' && (
            <CostsStep
              result={result}
              isSearching={isSearching}
              error={optimize.error}
              isStale={isStale}
              missingBanding={missingBanding}
              assemblyIssues={assemblyIssues}
              missingSide={missingSide}
              priceLevel={priceLevel}
              onPriceLevelChange={handlePriceLevelChange}
              isPending={optimize.isPending || recalcScheduled}
              leveledKeys={leveledKeys}
              onToggleLevel={handleToggleLevel}
              wholeBoardKeys={wholeBoardKeys}
              onToggleWholeBoard={handleToggleWholeBoard}
              services={billed.lines}
              unbilled={unbilledWorks(built.requirements, serviceCatalog ?? [])}
              onAddService={billed.add}
              onUpdateService={billed.update}
              onRemoveService={billed.remove}
              withServices={!isProject}
              blockedAction={isProject ? 'marcar el proyecto como listo' : undefined}
              container={modalContainer}
            />
          )}

          {wizard.step === 'quote' && (
            <QuoteStep
              result={result}
              requirements={built.requirements}
              priceLevel={priceLevel}
              services={billed.lines}
              draft={quote.draft}
              onDraftChange={quote.setField}
              createError={createQuote.error}
              container={modalContainer}
            />
          )}
        </div>
      )}

      {editingLayout && (
        <LayoutEditorModal
          request={editorRequest}
          initial={layoutAdjustments}
          focus={editorFocus}
          onApply={handleApplyLayout}
          onClose={() => setEditingLayout(false)}
          container={modalContainer}
        />
      )}

      {/* Each button names where it goes — "‹ Despiece", "Costos ›" — so the next stop is readable
          without looking up at the trail. */}
      <ActionBar
        onBack={wizard.index > 0 ? wizard.back : undefined}
        backLabel={wizard.prevLabel}
        onNext={wizard.isLast ? undefined : handleNext}
        nextLabel={wizard.nextLabel}
        nextDisabled={!wizard.canGoNext || optimize.isPending}
        nextHint={wizard.nextBlockedReason}
        hint={
          isProject
            ? wizard.isLast && !savingProject
              ? readyBlockedReason
              : undefined
            : wizard.step === 'quote' && !createQuote.isPending
              ? createQuote.blockedReason
              : undefined
        }
        left={footerLeft}
      >
        {/* A project ends at Costos: saved, and handed to the sellers when its plan can be quoted. */}
        {isProject && wizard.isLast && (
          <>
            <CButton
              color="secondary"
              variant="outline"
              type="button"
              disabled={savingProject}
              onClick={() => handleSaveProject()}
            >
              <Icon name={savedFlash ? 'check' : 'save'} className="me-1" />
              {savedFlash ? 'Guardado' : 'Guardar'}
            </CButton>
            <CButton
              color="primary"
              type="button"
              disabled={!!readyBlockedReason || savingProject}
              onClick={() => handleSaveProject(true)}
            >
              {savingProject ? (
                <Spinner size="sm" className="me-1" />
              ) : (
                <Icon name="projectReady" className="me-1" />
              )}
              Marcar como listo
            </CButton>
          </>
        )}
        {wizard.step === 'quote' && (
          <CButton
            color="primary"
            type="button"
            disabled={!!createQuote.blockedReason || createQuote.isPending}
            onClick={createQuote.create}
          >
            {createQuote.isPending ? (
              <Spinner size="sm" className="me-1" />
            ) : (
              <Icon name="createQuote" className="me-1" />
            )}
            Crear cotización
          </CButton>
        )}
      </ActionBar>

      <DeleteMaterialModal
        material={deleteTarget}
        pieceCount={
          deleteTarget
            ? pieces.requirements.filter((r) => r.materialUid === deleteTarget.uid).length
            : 0
        }
        otherMaterials={deleteTarget ? materials.filter((m) => m.uid !== deleteTarget.uid) : []}
        boards={boards}
        onMove={handleMovePieces}
        onDeleteWithPieces={handleDeleteMaterialWithPieces}
        container={modalContainer}
        onClose={() => setDeleteTarget(null)}
      />

      <ImportPiecesModal
        visible={showImport}
        materials={materials}
        boards={boards}
        onImport={handleImport}
        container={modalContainer}
        onClose={() => setShowImport(false)}
      />

      {/* The drafts are the branch's quote work: the designer has projects instead, and no
          permission to list the drafts (the modal asks for them as soon as it mounts). */}
      {isProject ? (
        <SaveProjectModal
          visible={saveProjectIntent !== null}
          andReady={saveProjectIntent === 'ready'}
          isSaving={savingProject}
          onSave={handleCreateProject}
          container={modalContainer}
          onClose={() => setSaveProjectIntent(null)}
          error={saveProject.error}
        />
      ) : (
        <>
          <DraftsModal
            visible={showDrafts}
            loadingId={loadingDraftId}
            onLoad={(id) => void handleLoadDraft(id)}
            container={modalContainer}
            onClose={() => setShowDrafts(false)}
          />

          <SaveDraftModal
            visible={showSaveDraft}
            isSaving={saveDraft.isPending}
            onSave={handleSaveNewDraft}
            container={modalContainer}
            onClose={() => setShowSaveDraft(false)}
            error={saveDraft.error}
          />
        </>
      )}

      {confirmDialog}

      {/* The layout's toaster sits outside this element, and fullscreen renders only this subtree —
          so a second renderer is mounted here to keep toasts visible. Both read the same store;
          rendering it twice is harmless because only one of them is painted at a time. */}
      {isFullscreen && <AppToaster />}
    </div>
  )
}

// «Cotizar» (`/preorders/new`): the optimizer that ends in a quote. «Diseñar» mounts the workspace in
// its project mode (`features/projects`).
const OptimizerPage = () => <OptimizerWorkspace mode="quote" />

export default OptimizerPage
