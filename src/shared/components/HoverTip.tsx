import { useEffect, useRef, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import { createPortal } from 'react-dom'

interface HoverTipProps extends Omit<ComponentProps<'div'>, 'title' | 'content'> {
  // Nothing to say, no tip: the wrapper stays, so what is inside keeps its state and its focus.
  tip?: ReactNode
  // As in `SearchableSelect`: the fullscreen host, where a tip on `document.body` is never painted.
  container?: () => Element | null
}

// A native `title` waits for as long as the browser wants, close to a second. This one waits just
// enough not to flash under a mouse that is passing by, and not at all from one tip to the next, so a
// column can be read by running down it.
const DELAY = 120
const WARM = 400
const GAP = 6
const MAX_WIDTH = 320
let lastSeen = 0

/** A quick `title` for what the seller looks up while working. Only for the mouse: the same words must
 * be on the accessible name, and a touch screen needs its own way to them. (CoreUI's `CTooltip` does
 * not cancel its delay when the mouse leaves, and stays open.) */
const HoverTip = ({ tip, container, children, ...div }: HoverTipProps) => {
  const ref = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [at, setAt] = useState<{ left: number; top: number; below: boolean } | null>(null)

  const show = () => {
    const box = ref.current?.getBoundingClientRect()
    if (!box) return
    const half = Math.min(MAX_WIDTH, window.innerWidth) / 2
    const middle = box.left + box.width / 2
    const below = box.top < 80
    setAt({
      left: Math.min(Math.max(middle, half), window.innerWidth - half),
      top: below ? box.bottom + GAP : box.top - GAP,
      below,
    })
  }
  const hide = () => {
    clearTimeout(timer.current)
    if (at) lastSeen = Date.now()
    setAt(null)
  }

  useEffect(() => () => clearTimeout(timer.current), [])
  // It is placed once: whatever moves the row under it, or starts another task, puts it away.
  useEffect(() => {
    if (!at) return
    const away = () => setAt(null)
    window.addEventListener('scroll', away, true)
    window.addEventListener('keydown', away, true)
    return () => {
      window.removeEventListener('scroll', away, true)
      window.removeEventListener('keydown', away, true)
    }
  }, [at])

  return (
    <div
      {...div}
      ref={ref}
      onPointerEnter={(e) => {
        if (!tip || e.pointerType === 'touch') return
        clearTimeout(timer.current)
        timer.current = setTimeout(show, Date.now() - lastSeen < WARM ? 0 : DELAY)
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
    >
      {children}
      {at &&
        tip &&
        createPortal(
          <div
            className="tooltip show hover-tip"
            role="tooltip"
            style={{
              left: at.left,
              top: at.top,
              maxWidth: MAX_WIDTH,
              transform: `translate(-50%, ${at.below ? '0' : '-100%'})`,
            }}
          >
            <div className="tooltip-inner">{tip}</div>
          </div>,
          container?.() ?? document.body,
        )}
    </div>
  )
}

export default HoverTip
