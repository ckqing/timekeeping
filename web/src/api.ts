export type Race = {
  id: number
  name: string
  date: string
  started_at: string | null
  ended_at: string | null
  finish_count: number
}

export type RaceDetail = Race & { server_time: string }
export type Finish = { id: number; bib: string; finished_at: string; gun_time_ms: number }
export type FinishPage = { items: Finish[]; next_cursor: string }

export class RequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

export function messageOf(error: unknown) {
  return error instanceof RequestError ? error.message : '连接异常，请检查网络后重试。'
}

export async function request<T>(path: string, body?: object, signal?: AbortSignal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) abort()
  signal?.addEventListener('abort', abort, { once: true })
  const timeout = window.setTimeout(abort, 12000)
  try {
    const response = await fetch('/api' + path, {
      signal: controller.signal,
      ...(body === undefined ? {} : {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    })
    if (!response.ok) {
      if (response.status === 401 && path !== '/login' && path !== '/session') {
        window.dispatchEvent(new Event('session-expired'))
      }
      const error = await response.json().catch(() => ({}))
      throw new RequestError(response.status >= 500 ? '服务暂时不可用，请重试。' : error.error || '操作未完成，请重试。', response.status)
    }
    const data = response.status === 204 ? undefined : await response.json()
    return { data: data as T, status: response.status }
  } finally {
    window.clearTimeout(timeout)
    signal?.removeEventListener('abort', abort)
  }
}

export function raceDate(date: string) {
  const [year, month, day] = date.split('-')
  return `${year}年${Number(month)}月${Number(day)}日`
}

const finishClock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

export function clockTime(iso: string) {
  return finishClock.format(new Date(iso))
}

export function elapsed(ms: number, precise = false) {
  const s = Math.floor(Math.max(ms, 0) / 1000)
  const pad = (n: number) => String(n).padStart(2, '0')
  const hms = [pad(Math.floor(s / 3600)), pad(Math.floor(s / 60) % 60), pad(s % 60)].join(':')
  return precise ? hms + '.' + String(Math.max(ms, 0) % 1000).padStart(3, '0') : hms
}
