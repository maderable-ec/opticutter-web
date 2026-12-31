import { useState } from 'react'
import type { KeyboardEvent, Ref } from 'react'
import { CFormInput } from '@coreui/react'

import type { EdgeBandingProduct } from 'src/features/products/types'
import { useToastStore } from 'src/shared/store/toastStore'
import type { BandType, SpecialEdgeForm } from './optimizerForm'
import type { EdgeSide } from './types'
import { SPECIAL_EDGE_FORMAT_HINT, addSpecialEdges, freeSidesNotation } from './specialEdges'
import type { PieceMeasures } from 'src/shared/utils/specialEdges'

interface SpecialEdgeInputProps {
  id: string
  ref?: Ref<HTMLInputElement>
  value: SpecialEdgeForm[]
  onChange: (next: SpecialEdgeForm[]) => void
  // The whole catalog of active tapacantos: a special edge may name any design, not only the
  // board's coordinated one.
  catalog: EdgeBandingProduct[]
  // Board thickness (catalog boards only), to pick the width that covers the edge.
  thickness?: number
  // The piece's own type (Tipo, or its tapacanto's): what an entry without CS/CD takes.
  inheritedBandType: BandType | ''
  // The sides the Canto bands: an entry only takes the other ones.
  autoSides: EdgeSide[]
  // The piece's measures, which decide which pair the counts call long (`longSides`).
  measures: PieceMeasures
  // What the grid's cell caught when the seller started typing on it.
  initialText?: string
}

// A canto especial written in the Canto's own notation (`2L CS BLN`), for the seller who knows it: the
// assistant's selects say the same thing one side at a time. Enter (or leaving the box) validates
// what was typed; every entry gets a toast — the confirmation names the real tapacanto, a refusal
// says what to fix and leaves the text in place, so after freeing a side it is one Enter away.
const SpecialEdgeInput = ({
  id,
  ref,
  value,
  onChange,
  catalog,
  thickness,
  inheritedBandType,
  autoSides,
  measures,
  initialText = '',
}: SpecialEdgeInputProps) => {
  const addToast = useToastStore((s) => s.addToast)
  const [text, setText] = useState(initialText)
  const [invalid, setInvalid] = useState(false)

  const commit = () => {
    if (!text.trim()) return
    const { next, messages, rejected } = addSpecialEdges(value, text, catalog, {
      thickness,
      bandType: inheritedBandType,
      autoSides,
      measures,
    })
    for (const m of messages) addToast(m.message, m.color)
    if (next.length !== value.length) onChange(next)
    setText(rejected.join(', '))
    setInvalid(rejected.length > 0)
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    commit()
  }

  const free = freeSidesNotation(autoSides, value, measures)
  return (
    <CFormInput
      id={id}
      ref={ref}
      autoFocus={!!initialText}
      value={text}
      invalid={invalid}
      autoComplete="off"
      placeholder={free ? `Libre: ${free}` : 'Sin lados libres'}
      title={`${SPECIAL_EDGE_FORMAT_HINT}. Varios con coma.`}
      onChange={(e) => {
        setText(e.target.value)
        setInvalid(false)
      }}
      onKeyDown={handleKeyDown}
      onBlur={commit}
    />
  )
}

export default SpecialEdgeInput
