import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentProps, KeyboardEvent, Ref } from 'react'
import { createPortal } from 'react-dom'

import type { AdditionalService } from 'src/features/services/types'
import { WORKSHOP_CODE_MAX_LENGTH } from 'src/shared/utils/workshopCodes'
import type { RequirementForm } from './optimizerForm'
import { isAssemblyCode, readWork } from './readWork'
import type { ModalContainer } from './types'
import { doubtOf, matchingWorks, readPerforations, sideHint } from './workNotation'

interface WorkEntryProps extends Pick<
  ComponentProps<'input'>,
  'id' | 'className' | 'style' | 'placeholder' | 'title' | 'aria-label' | 'onFocus'
> {
  ref: Ref<HTMLInputElement>
  text: string
  onText: (text: string) => void
  // The piece the code goes on: its measures say which side is which.
  req: RequirementForm
  // Codes to offer as they are typed (`knownWorks`).
  known: string[]
  services: AdditionalService[]
  invalid: boolean
  // Files the text. `asIs`: it was asked about, and the seller stands by it.
  onAdd: (text: string, asIs?: boolean) => void
  // Backspace on the empty box; not while the key is held, or clearing a text would go on to the tags.
  onBackspace?: () => void
  // Esc with no list open.
  onCancel?: () => void
  // Every key the box has no use for (the grid's arrows and Enter).
  onNavigate?: (e: KeyboardEvent<HTMLInputElement>) => void
  // The grid's `data-*`.
  data?: Record<`data-${string}`, string | number>
  container?: ModalContainer
}

interface Option {
  label: string
  hint: string
  pick: () => void
}

const GAP = 4

// The box that takes a workshop code, with a list under it: what the text could be, or what it leaves
// unsaid. A whole code goes in with Enter; one with something to ask lights the first answer, and a
// second Enter takes it. Leaving the box files it as it stands: nothing typed is ever lost.
const WorkEntry = ({
  text,
  onText,
  req,
  known,
  services,
  invalid,
  onAdd,
  onBackspace,
  onCancel,
  onNavigate,
  onFocus,
  data,
  container,
  className = '',
  ...input
}: WorkEntryProps) => {
  const id = useId()
  const [focused, setFocused] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [active, setActive] = useState(-1)
  const listRef = useRef<HTMLDivElement>(null)

  const hintOf = (code: string): string => {
    const side = readPerforations(code)?.side
    if (side) return sideHint(side, req)
    return isAssemblyCode(code) ? 'Ensamble' : (readWork(code, services)?.service.name ?? '')
  }
  const doubt = doubtOf(text)
  const options: Option[] = (doubt?.options ?? matchingWorks(text, known)).map((code) => ({
    label: code,
    hint: hintOf(code),
    pick: () => onAdd(code),
  }))
  if (doubt?.keep) options.push({ label: doubt.keep, hint: '', pick: () => onAdd(text, true) })
  const open = focused && !dismissed && options.length > 0

  const reset = () => {
    setActive(-1)
    setDismissed(false)
  }
  const pick = (option: Option) => {
    option.pick()
    reset()
  }

  // Beside the box wherever the page scrolls, above it when there is no room below. Portalled, because
  // the despiece's pane would clip it, and written on the element: it follows the scroll frame by frame.
  const anchorRef = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const list = listRef.current
      const box = anchorRef.current?.parentElement?.getBoundingClientRect()
      if (!list || !box) return
      const { offsetHeight: height, offsetWidth: width } = list
      const below = box.bottom + GAP + height <= window.innerHeight || box.top < height + GAP
      list.style.top = `${below ? box.bottom + GAP : box.top - GAP - height}px`
      list.style.left = `${Math.max(GAP, Math.min(box.left, window.innerWidth - width - GAP))}px`
    }
    place()
    window.addEventListener('scroll', place, true)
    window.addEventListener('resize', place)
    return () => {
      window.removeEventListener('scroll', place, true)
      window.removeEventListener('resize', place)
    }
  }, [open, text])

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    // The key is the box's: neither the grid nor the dialog around it hears it.
    const take = () => {
      e.preventDefault()
      e.stopPropagation()
    }
    const lit = open ? options[active] : undefined
    if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      take()
      const step = e.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1
      setActive((active + step + options.length) % options.length)
    } else if (e.key === 'Enter' && text.trim()) {
      take()
      if (lit) pick(lit)
      else if (doubt && options.length > 0) {
        setDismissed(false)
        setActive(0)
      } else onAdd(text)
    } else if (e.key === 'Tab' && lit) {
      // The caret still moves on; the answer that was lit goes in.
      pick(lit)
    } else if (e.key === 'Escape' && (open || onCancel)) {
      take()
      if (open) setDismissed(true)
      else onCancel?.()
    } else if (e.key === 'Backspace' && !text && onBackspace) {
      if (!e.repeat) onBackspace()
    } else {
      onNavigate?.(e)
    }
  }

  return (
    <>
      <input
        {...input}
        {...data}
        type="text"
        className={className}
        value={text}
        maxLength={WORKSHOP_CODE_MAX_LENGTH}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        enterKeyHint="done"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? `${id}-list` : undefined}
        aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
        aria-invalid={invalid || undefined}
        onFocus={(e) => {
          setFocused(true)
          onFocus?.(e)
        }}
        onBlur={() => {
          setFocused(false)
          reset()
          onAdd(text)
        }}
        onChange={(e) => {
          onText(e.target.value)
          reset()
        }}
        onKeyDown={handleKeyDown}
      />
      <span ref={anchorRef} hidden />
      {open &&
        createPortal(
          // The box keeps the focus whatever is touched here.
          <div
            ref={listRef}
            className="dropdown-menu show work-menu"
            onMouseDown={(e) => e.preventDefault()}
          >
            {doubt && (
              <div id={`${id}-ask`} className="dropdown-header">
                {doubt.ask}
              </div>
            )}
            <ul
              id={`${id}-list`}
              role="listbox"
              className="list-unstyled mb-0"
              {...(doubt
                ? { 'aria-labelledby': `${id}-ask` }
                : { 'aria-label': 'Códigos que empiezan así' })}
            >
              {options.map((option, i) => (
                <li
                  key={option.label}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  className={`dropdown-item${i === active ? ' active' : ''}`}
                  onClick={() => pick(option)}
                >
                  <span>{option.label}</span>
                  {option.hint && <span className="work-menu__hint">{option.hint}</span>}
                </li>
              ))}
            </ul>
          </div>,
          container?.() ?? document.body,
        )}
    </>
  )
}

export default WorkEntry
