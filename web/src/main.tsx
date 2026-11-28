import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowRight, CalendarDays, ChevronRight, Eye, EyeOff, Flag, LogOut, Plus, ShieldCheck, UsersRound } from 'lucide-react'
import { messageOf, raceDate, request, RequestError } from './api'
import type { Race } from './api'
import { Brand, Modal, Status, Track } from './ui'
import { RacePage } from './race'
import './style.css'

function currentRaceID() {
  return location.hash.match(/^#\/races\/(\d+)$/)?.[1] ?? null
}

function App() {
  const [session, setSession] = useState<'loading' | 'guest' | 'active' | 'error'>('loading')
  const [raceID, setRaceID] = useState(currentRaceID)
  const [headerError, setHeaderError] = useState('')
  const check = () => {
    setSession('loading')
    request('/session').then(() => setSession('active')).catch(error => {
      setSession(error instanceof RequestError && error.status === 401 ? 'guest' : 'error')
    })
  }
  useEffect(() => {
    check()
    const navigate = () => {
      setRaceID(currentRaceID())
      window.scrollTo(0, 0)
    }
    const expired = () => setSession('guest')
    window.addEventListener('hashchange', navigate)
    window.addEventListener('session-expired', expired)
    return () => {
      window.removeEventListener('hashchange', navigate)
      window.removeEventListener('session-expired', expired)
    }
  }, [])
  if (session === 'loading') return <div className="fullscreen-message"><Brand /><p role="status">正在连接计时台…</p></div>
  if (session === 'error') return <div className="fullscreen-message"><Brand /><p role="alert">无法连接计时台</p><button className="button primary" onClick={check}>重新连接</button></div>
  if (session === 'guest') return <Login onLogin={() => setSession('active')} />

  async function logout() {
    setHeaderError('')
    try {
      await request('/logout', {})
      location.hash = ''
      setSession('guest')
    } catch (error) {
      setHeaderError(messageOf(error))
    }
  }

  return <>
    <header className="topbar"><div className="shell topbar-inner">
      <a className="brand-link" href="#" aria-label="返回赛事列表"><Brand /></a>
      <button className="logout" onClick={() => void logout()}><LogOut size={17} />退出</button>
    </div></header>
    <main className="shell workspace">
      {headerError && <p className="error" role="alert">{headerError}</p>}
      {raceID ? <RacePage key={raceID} id={raceID} /> : <RaceList />}
    </main>
  </>
}

function Login({ onLogin }: { onLogin: () => void }) {
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (working) return
    setError('')
    setWorking(true)
    try {
      await request('/login', { password })
      onLogin()
    } catch (error) {
      setError(messageOf(error))
    } finally {
      setWorking(false)
    }
  }
  return <main className="login"><div className="login-layout">
    <section className="login-hero">
      <Brand /><Track />
      <div className="login-hero-content">
        <Flag size={27} /><h1>终点计时工作台</h1>
        <p>从统一发枪到终点扫码，实时记录每位选手的枪声成绩。</p>
      </div>
    </section>
    <form className="login-form" onSubmit={submit}>
      <div className="login-title"><ShieldCheck size={24} /><h2>工作人员登录</h2></div>
      <label htmlFor="password">访问密码</label>
      <div className="password-field">
        <input id="password" type={visible ? 'text' : 'password'} placeholder="请输入访问密码" value={password}
          autoComplete="current-password" required onChange={event => setPassword(event.target.value)} />
        <button className="icon-button" type="button" onClick={() => setVisible(!visible)} aria-label={visible ? '隐藏密码' : '显示密码'}>
          {visible ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="button primary login-submit" disabled={working || !password}>{working ? '正在登录…' : '登录计时台'}<ArrowRight size={18} /></button>
    </form>
  </div></main>
}

function RaceList() {
  const [races, setRaces] = useState<Race[] | null>(null)
  const [error, setError] = useState('')
  const [tab, setTab] = useState<'open' | 'closed'>('open')
  const [showCreate, setShowCreate] = useState(false)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    const refresh = () => request<Race[]>('/races', undefined, controller.signal)
      .then(({ data }) => { setRaces(data); setError('') })
      .catch(error => { if (!controller.signal.aborted) setError(messageOf(error)) })
    void refresh()
    const interval = window.setInterval(refresh, 10000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [version])
  const open = races?.filter(race => !race.ended_at) ?? []
  const closed = races?.filter(race => race.ended_at) ?? []
  const selected = tab === 'open' ? open : closed
  return <>
    <section className="dashboard-hero"><Track /><div className="hero-copy">
      <h1>赛事工作台</h1><p>创建或选择一场赛事，进入终点计时。</p>
      <button className="button primary" onClick={() => setShowCreate(true)}><Plus size={19} /> 创建赛事</button>
    </div></section>
    <section aria-label="赛事列表" className="race-list">
      <div className="section-heading"><h2>赛事列表</h2>{races && <span>{races.length} 场赛事</span>}</div>
      <div className="filter" aria-label="筛选赛事">
        <button aria-pressed={tab === 'open'} onClick={() => setTab('open')}>未结束 <span>{open.length}</span></button>
        <button aria-pressed={tab === 'closed'} onClick={() => setTab('closed')}>已结束 <span>{closed.length}</span></button>
      </div>
      {error && <div className="inline-action"><p className="error" role="alert">{error}</p><button className="button subtle" onClick={() => setVersion(v => v + 1)}>重试</button></div>}
      {!races && !error && <p className="muted" role="status">正在加载赛事…</p>}
      {races && selected.length === 0 && <div className="empty-state"><span className="empty-icon"><Flag size={26} /></span>
        <h3>{tab === 'open' ? '暂无未结束赛事' : '暂无已结束赛事'}</h3>
        {tab === 'open' && <p>创建赛事后即可登记发枪和完赛时间。</p>}
      </div>}
      {selected.map(race => <a className="race-card" key={race.id} href={`#/races/${race.id}`}>
        <div className="race-icon"><Flag size={22} /></div>
        <div className="race-card-content"><h3>{race.name}</h3><div className="card-meta">
          <span><CalendarDays size={15} />{raceDate(race.date)}</span>
          {race.started_at && <span><UsersRound size={16} />{race.finish_count} 人完赛</span>}
        </div></div>
        <div className="card-end"><Status race={race} /><ChevronRight size={17} /></div>
      </a>)}
    </section>
    {showCreate && <CreateRace close={() => setShowCreate(false)} />}
  </>
}

function CreateRace({ close }: { close: () => void }) {
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function submit(event: FormEvent) {
    event.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    setError('')
    try {
      const { data } = await request<Race>('/races', { name: name.trim(), date })
      close()
      location.hash = `/races/${data.id}`
    } catch (error) {
      setError(messageOf(error))
      setBusy(false)
    }
  }
  return <Modal title="创建赛事" close={close} busy={busy}>
    <form className="modal-form" onSubmit={submit}>
      <label htmlFor="race-name">赛事名称</label>
      <input id="race-name" placeholder="例如：城市路跑挑战赛" value={name} autoFocus required maxLength={100} onChange={event => setName(event.target.value)} />
      <label htmlFor="race-date">比赛日期</label>
      <input id="race-date" type="date" value={date} required min="1000-01-01" max="9999-12-31" onChange={event => setDate(event.target.value)} />
      {error && <p className="error" role="alert">{error}</p>}
      <div className="modal-actions">
        <button className="button subtle" type="button" onClick={close} disabled={busy}>取消</button>
        <button className="button primary" disabled={busy || !name.trim() || !date}>{busy ? '创建中…' : '创建赛事'}</button>
      </div>
    </form>
  </Modal>
}

createRoot(document.getElementById('root')!).render(<App />)
