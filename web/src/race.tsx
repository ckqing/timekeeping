import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent, PointerEvent } from 'react'
import { ArrowLeft, CalendarDays, Check, ChevronDown, CircleAlert, Flag, ScanLine, Square, Timer, Trophy, UsersRound } from 'lucide-react'
import { clockTime, elapsed, messageOf, raceDate, request } from './api'
import type { Finish, FinishPage, RaceDetail } from './api'
import { Modal, Status } from './ui'

type ClockSample = { race: RaceDetail; receivedAt: number }

export function RacePage({ id }: { id: string }) {
  const [sample, setSample] = useState<ClockSample | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const base = '/races/' + id
  const update = useCallback((race: RaceDetail) => {
    const receivedAt = performance.now()
    setSample(previous => {
      if (previous && (
        (previous.race.ended_at && !race.ended_at) ||
        (previous.race.started_at && !race.started_at) ||
        Date.parse(previous.race.server_time) > Date.parse(race.server_time)
      )) return previous
      return { race, receivedAt }
    })
  }, [])
  const ended = !!sample?.race.ended_at
  useEffect(() => {
    if (ended) window.scrollTo(0, 0)
  }, [ended])
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const { data } = await request<RaceDetail>(base, undefined, signal)
      update(data)
      setError('')
    } catch (error) {
      if (!signal?.aborted) setError(messageOf(error))
    }
  }, [base, update])

  useEffect(() => {
    if (ended) return
    const controller = new AbortController()
    void refresh(controller.signal)
    const interval = window.setInterval(() => void refresh(controller.signal), 4000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [refresh, ended])

  async function change(action: 'start' | 'end') {
    const { data } = await request<RaceDetail>(base + '/' + action, {})
    update(data)
    setError('')
  }

  async function start() {
    setBusy(true)
    setError('')
    try {
      await change('start')
    } catch (error) {
      setError(messageOf(error))
    } finally {
      setBusy(false)
    }
  }

  return <>
    <a className="back" href="#"><ArrowLeft size={18} />赛事列表</a>
    {!sample ? <>
      <p className={error ? 'error' : 'muted'} role={error ? 'alert' : 'status'}>{error || '正在加载赛事…'}</p>
      {error && <button className="button subtle" onClick={() => void refresh()}>重试</button>}
    </> : <>
      <section className="race-heading">
        <div><h1>{sample.race.name}</h1><p><CalendarDays size={16} />{raceDate(sample.race.date)}</p></div>
        <Status race={sample.race} />
      </section>
      {error && <p className="error" role="alert">{error}</p>}
      {sample.race.ended_at ? <Results race={sample.race} base={base} /> :
        sample.race.started_at ? <Running sample={sample} base={base} refresh={refresh} end={() => change('end')} /> :
          <section className="start-panel panel">
            <div className="panel-icon"><Flag size={25} /></div>
            <h2>准备发枪</h2>
            <p className="muted" id="start-help">长按 2 秒开始，以服务器记录的时间为准。</p>
            <HoldButton start={() => void start()} disabled={busy} />
          </section>}
    </>}
  </>
}

function HoldButton({ start, disabled }: { start: () => void; disabled: boolean }) {
  const [holding, setHolding] = useState(false)
  const timer = useRef<number | null>(null)
  function cancel() {
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = null
    setHolding(false)
  }
  useEffect(() => {
    const cancelOnHide = () => { if (document.hidden) cancel() }
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancelOnHide)
    return () => {
      if (timer.current !== null) window.clearTimeout(timer.current)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancelOnHide)
    }
  }, [])
  function begin() {
    if (disabled || timer.current !== null) return
    setHolding(true)
    timer.current = window.setTimeout(() => {
      timer.current = null
      setHolding(false)
      start()
    }, 2000)
  }
  function pointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (!event.isPrimary || event.button !== 0) return
    event.currentTarget.setPointerCapture(event.pointerId)
    begin()
  }
  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (timer.current === null) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) cancel()
  }
  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== ' ' && event.key !== 'Enter') return
    event.preventDefault()
    if (!event.repeat) begin()
  }
  return <button type="button" className={`hold-button ${holding ? 'holding' : ''}`} disabled={disabled}
    aria-label="开始赛事" aria-describedby="start-help"
    onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={cancel} onPointerCancel={cancel}
    onLostPointerCapture={cancel} onBlur={cancel}
    onKeyDown={keyDown} onKeyUp={event => {
      if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); cancel() }
    }} onContextMenu={event => event.preventDefault()}>
    <svg viewBox="0 0 160 160" className="hold-ring" aria-hidden="true">
      <circle cx="80" cy="80" r="75" />
      <circle className="hold-progress" cx="80" cy="80" r="75" pathLength="100" />
    </svg>
    <span className="hold-core"><Flag size={30} /><strong>{disabled ? '正在发枪' : '开始赛事'}</strong><span>{holding ? '继续按住…' : '长按 2 秒'}</span></span>
  </button>
}

type FailedScan = { bib: string; message: string }

function Running({ sample, base, refresh, end }: {
  sample: ClockSample; base: string; refresh: () => Promise<void>; end: () => Promise<void>
}) {
  const { race, receivedAt } = sample
  const [tick, setTick] = useState(() => performance.now())
  const [latest, setLatest] = useState<{ finish: Finish; duplicate: boolean } | null>(null)
  const [failed, setFailed] = useState<FailedScan[]>([])
  const [pending, setPending] = useState(0)
  const [showEnd, setShowEnd] = useState(false)
  const [ending, setEnding] = useState(false)
  const [endError, setEndError] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const mounted = useRef(true)
  const activeRequests = useRef(0)
  const scanNumber = useRef(0)
  const latestShown = useRef(0)
  const latestByBib = useRef(new Map<string, number>())
  const focusScan = useCallback(() => field.current?.focus({ preventScroll: true }), [])
  useEffect(() => {
    const interval = window.setInterval(() => setTick(performance.now()), 250)
    return () => { mounted.current = false; window.clearInterval(interval) }
  }, [])
  useEffect(() => {
    if (showEnd) return
    focusScan()
    window.addEventListener('focus', focusScan)
    return () => window.removeEventListener('focus', focusScan)
  }, [showEnd, focusScan])
  useEffect(() => {
    if (!latest) return
    const timeout = window.setTimeout(() => void refresh(), 300)
    return () => window.clearTimeout(timeout)
  }, [latest, refresh])
  const time = Date.parse(race.server_time) - Date.parse(race.started_at!) + Math.max(0, tick - receivedAt)

  async function send(raw: string) {
    const bib = raw.trim()
    if (!bib) return
    const order = ++scanNumber.current
    latestByBib.current.set(bib, order)
    activeRequests.current++
    setPending(activeRequests.current)
    try {
      const { data, status } = await request<Finish>(base + '/finishes', { bib })
      if (!mounted.current) return
      if (latestByBib.current.get(bib) === order) {
        latestByBib.current.delete(bib)
        setFailed(items => items.filter(item => item.bib !== bib))
      }
      if (order > latestShown.current) {
        latestShown.current = order
        setLatest({ finish: data, duplicate: status === 200 })
      }
    } catch (error) {
      if (mounted.current && latestByBib.current.get(bib) === order) {
        latestByBib.current.delete(bib)
        setFailed(items => [{ bib, message: messageOf(error) }, ...items.filter(item => item.bib !== bib)])
      }
    } finally {
      activeRequests.current--
      if (mounted.current) setPending(activeRequests.current)
    }
  }

  function submitScan(event: FormEvent) {
    event.preventDefault()
    if (!field.current || showEnd) return
    const bib = field.current.value
    field.current.value = ''
    void send(bib)
    focusScan()
  }

  async function confirmEnd() {
    if (activeRequests.current || ending) return
    setEnding(true)
    setEndError('')
    try {
      await end()
    } catch (error) {
      setEndError(messageOf(error))
      setEnding(false)
    }
  }

  return <div className="running-content">
    <section className="timing-panel">
      <div className="timing-main"><span><Timer size={16} />比赛用时</span><strong>{elapsed(time)}</strong></div>
      <div className="timing-count"><span><UsersRound size={15} />已完赛</span><strong>{race.finish_count}<small> 人</small></strong></div>
    </section>
    <section className="panel scan-panel">
      <div className="scan-title"><div className="panel-icon"><ScanLine size={25} /></div><div><h2>终点扫码</h2><p className="muted">扫描号码布二维码，自动记录完赛。</p></div></div>
      <form onSubmit={submitScan}>
        <label htmlFor="scan-input">扫码输入</label>
        <div className="scan-field">
          <ScanLine size={21} aria-hidden="true" />
          <textarea id="scan-input" ref={field} rows={1} inputMode="none" autoComplete="off" autoCapitalize="off" spellCheck={false}
            placeholder="等待扫描参赛号…" disabled={showEnd}
            onBlur={event => {
              if (!showEnd && !(event.relatedTarget instanceof HTMLElement && event.relatedTarget.matches('a,button,input,textarea'))) {
                window.setTimeout(() => { if (document.hasFocus() && document.activeElement === document.body) focusScan() }, 0)
              }
            }}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) submitScan(event)
            }}
            onChange={event => {
              const box = event.currentTarget
              const lines = box.value.split(/\r\n|\r|\n/)
              if (lines.length < 2) return
              box.value = lines.pop() ?? ''
              for (const line of lines) void send(line)
            }} />
          <span className="ready-dot" aria-hidden="true" />
        </div>
      </form>
      {pending > 0 && <p className="submission-note" role="status">正在提交 {pending} 条扫码记录…</p>}
      {latest && <div className="scan-success" role="status">
        <span className="result-mark"><Check size={18} /></span>
        <div><span>{latest.duplicate ? '已登记，保留原成绩' : '完赛已记录'}</span><strong>{latest.finish.bib}</strong></div>
        <b>{elapsed(latest.finish.gun_time_ms, true)}</b>
      </div>}
      {failed.length > 0 && <div className="failed-scans">
        {failed.map(item => <div className="failed-scan" key={item.bib} role="alert">
          <CircleAlert size={18} /><div><strong>{item.bib} · 提交未确认</strong><p>{item.message}</p></div>
          <button className="button subtle" onClick={() => { void send(item.bib); focusScan() }}>重试</button>
        </div>)}
      </div>}
    </section>
    <div className="end-zone"><button className="end-button" disabled={pending > 0} onClick={() => setShowEnd(true)}><Square size={15} />结束赛事</button></div>
    {showEnd && <Modal title="结束赛事？" close={() => setShowEnd(false)} busy={ending}>
      <p className="modal-copy">结束后将停止接收扫码，并显示本场赛事的成绩列表。</p>
      {!!failed.length && <p className="error" role="alert">还有 {failed.length} 条扫码提交未确认。</p>}
      {endError && <p className="error" role="alert">{endError}</p>}
      <div className="modal-actions">
        <button className="button subtle" onClick={() => setShowEnd(false)} disabled={ending} autoFocus>继续计时</button>
        <button className="button primary" onClick={() => void confirmEnd()} disabled={ending}>{ending ? '正在结束…' : '确认结束'}</button>
      </div>
    </Modal>}
  </div>
}

function Results({ race, base }: { race: RaceDetail; base: string }) {
  const [items, setItems] = useState<Finish[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sentinel = useRef<HTMLDivElement>(null)
  const loading = useRef(false)
  const load = useCallback(async (after: string | null, signal?: AbortSignal) => {
    if (loading.current) return
    loading.current = true
    setBusy(true)
    setError('')
    try {
      const { data } = await request<FinishPage>(base + '/finishes' + (after ? '?cursor=' + encodeURIComponent(after) : ''), undefined, signal)
      setItems(previous => after ? [...previous, ...data.items] : data.items)
      setCursor(data.next_cursor)
    } catch (error) {
      if (!signal?.aborted) setError(messageOf(error))
    } finally {
      loading.current = false
      if (!signal?.aborted) setBusy(false)
    }
  }, [base])
  useEffect(() => {
    const controller = new AbortController()
    void load(null, controller.signal)
    return () => controller.abort()
  }, [load])
  useEffect(() => {
    if (!sentinel.current || !cursor || busy || error || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) void load(cursor)
    }, { rootMargin: '120px' })
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [cursor, busy, error, load])

  return <section className="result-section">
    <div className="result-summary"><div className="panel-icon"><Trophy size={25} /></div>
      <div><h2>完赛成绩</h2><p>{race.finish_count} 人完赛 · 按完赛时间排序</p></div>
    </div>
    <ol className="result-list">
      {items.map((finish, index) => <li className="result-card" key={finish.id}>
        <span className={`rank ${index < 3 ? 'rank-top' : ''}`}>{index + 1}</span>
        <div className="result-bib"><strong>{finish.bib}</strong><span>完赛 {clockTime(finish.finished_at)}</span></div>
        <div className="gun-time"><strong>{elapsed(finish.gun_time_ms, true)}</strong><span>枪声成绩</span></div>
      </li>)}
    </ol>
    {cursor === '' && items.length === 0 && <div className="empty-state"><span className="empty-icon"><Flag size={24} /></span><h3>暂无完赛记录</h3></div>}
    {error && <p className="error" role="alert">{error}</p>}
    <div className="list-footer" ref={sentinel}>
      {busy ? <p className="muted" role="status">正在加载成绩…</p> :
        error || cursor ? <button className="button subtle" onClick={() => void load(cursor)}><ChevronDown size={17} />{error ? '重新加载' : '加载更多'}</button> :
          items.length > 0 && <p className="muted">全部 {items.length} 条成绩</p>}
    </div>
  </section>
}
