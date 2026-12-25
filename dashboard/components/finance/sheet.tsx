'use client'

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'

export function Sheet({ title, action, footer, onClose, children }: {
  title: ReactNode
  action?: ReactNode
  footer?: ReactNode
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useLayoutEffect(() => {
    const dialog = ref.current
    dialog?.showModal()
    return () => dialog?.close()
  }, [])

  return (
    <dialog
      ref={ref}
      className="fx-sheet"
      aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
    >
      <div className="fx-sheet-inner">
        <header className="fx-sheet-head">
          <h2 id={titleId}>{title}</h2>
          <div>{action}<button type="button" className="fx-icon-button" onClick={onClose} aria-label="Tutup"><X size={20} /></button></div>
        </header>
        <div className="fx-sheet-body">{children}</div>
        {footer ? <footer className="fx-sheet-foot">{footer}</footer> : null}
      </div>
    </dialog>
  )
}
