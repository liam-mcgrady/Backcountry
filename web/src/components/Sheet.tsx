import { useEffect, useRef, useState, type ReactNode } from 'react'

/** A panel over part of the map. Not modal: the map and menu beside it stay usable, so Tab isn't trapped. */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [opener] = useState(() => document.activeElement as HTMLElement | null) // read before anything inside takes focus
  useEffect(() => {
    const el = ref.current
    if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true })
    return () => {
      // Closing leaves focus on nothing: put it back on the button that opened this.
      queueMicrotask(() => { if ((!document.activeElement || document.activeElement === document.body) && opener?.isConnected) opener.focus({ preventScroll: true }) })
    }
  }, [opener])
  return (
    <div className="sheet" ref={ref} role="dialog" aria-label={title} tabIndex={-1}
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); onClose() } }}>
      <div className="sheet-head">
        <h2>{title}</h2>
        <button className="close" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {children}
    </div>
  )
}
