import {
  CDropdown,
  CDropdownHeader,
  CDropdownItem,
  CDropdownMenu,
  CDropdownToggle,
} from '@coreui/react'
import Icon from 'src/shared/icons/Icon'

import type { ModalContainer } from './types'
import type { FillScope, FillableField } from './usePiecesEditor'

interface FillMenuProps {
  // «Cantos», «Taller»: the column whose arrow this is.
  column: string
  items: { field: FillableField; label: string }[]
  scope: FillScope
  container?: ModalContainer
  onFill: (field: FillableField) => void
}

// The fill-down arrow of a column that holds several values: which of them to repeat. The single-value
// columns keep the plain arrow.
const FillMenu = ({ column, items, scope, container, onFill }: FillMenuProps) => {
  const where = scope === 'selected' ? 'las seleccionadas' : 'todas'
  return (
    <CDropdown variant="btn-group" portal container={container}>
      <CDropdownToggle
        size="sm"
        variant="ghost"
        color="secondary"
        caret={false}
        className="p-1"
        title={`Igualar en ${where}…`}
        aria-label={`Igualar ${column.toLowerCase()} en ${where}`}
      >
        <Icon name="fillDown" size="sm" />
      </CDropdownToggle>
      <CDropdownMenu>
        <CDropdownHeader className="text-body-secondary small">
          Igualar en {where} con la primera
        </CDropdownHeader>
        {items.map(({ field, label }) => (
          <CDropdownItem key={field} as="button" type="button" onClick={() => onFill(field)}>
            {label}
          </CDropdownItem>
        ))}
      </CDropdownMenu>
    </CDropdown>
  )
}

export default FillMenu
