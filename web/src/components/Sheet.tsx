import type { ReactNode } from 'react'

export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="sheet">
      <div className="sheet-head">
        <h2>{title}</h2>
        <button className="close" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {children}
    </div>
  )
}
