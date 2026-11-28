import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { CheckCircle2, Circle, Timer, X } from 'lucide-react'
import type { Race } from './api'

export function Brand() {
  return <div className="brand"><span className="brand-mark"><Timer size={22} /></span><span>赛事计时台</span></div>
}

export function Track() {
  return <div className="track" aria-hidden="true"><i /><i /><i /><i /></div>
}

export function Status({ race }: { race: Race }) {
  if (race.ended_at) return <span className="status closed"><CheckCircle2 size={13} />已结束</span>
  if (race.started_at) return <span className="status running"><span className="status-dot" />计时中</span>
  return <span className="status waiting"><Circle size={11} />未开始</span>
}

export function Modal({ title, children, close, busy = false }: {
  title: string; children: ReactNode; close: () => void; busy?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => { dialog.current?.showModal() }, [])
  return <dialog ref={dialog} aria-labelledby="modal-title" onCancel={event => {
    event.preventDefault()
    if (!busy) close()
  }}>
    <div className="modal-heading">
      <h2 id="modal-title">{title}</h2>
      <button className="icon-button" type="button" aria-label="关闭弹窗" onClick={close} disabled={busy}><X size={21} /></button>
    </div>
    {children}
  </dialog>
}
