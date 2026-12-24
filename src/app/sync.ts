/**
 * 数据同步：把几份 localStorage 数据存到服务器（每个访问码/名字一份），多设备共用。
 *
 * 规则：
 * - 服务器是主版本，带版本号 rev；本机记住上次同步的 rev 和内容快照。
 * - 本机有改动（快照变了）→ 几秒后上传；服务器版本更新 → 下载覆盖本机。
 * - 两边都改了（上传返回 409）→ 按 id 合并（同 id 以本机为准），再上传。
 * - 这台设备第一次同步：本机旧数据和服务器数据合并，不会丢。
 * - 换了访问码（换了人）：本机数据先存到 progress-local-before-switch，再换成新用户的数据，不会混在一起。
 */
import { aiHeaders } from './model.ts'

export const SYNC_KEYS = ['progress-knowledge', 'progress-diary', 'progress-study-v2', 'progress-growth-review'] as const
type SyncKey = (typeof SYNC_KEYS)[number]
type SyncData = Partial<Record<SyncKey, unknown>>

const META_KEY = 'progress-sync-meta'
const SWITCH_BACKUP_KEY = 'progress-local-before-switch'

interface SyncMeta {
  user: string
  rev: number
  snapshot: string
  syncedAt: string
}

export type SyncState =
  | { status: 'idle' | 'syncing'; syncedAt?: string }
  | { status: 'ok'; syncedAt: string }
  | { status: 'offline' | 'error' | 'no-code'; message: string; syncedAt?: string }

function dataBase(): string {
  if (typeof window === 'undefined') return ''
  const host = window.location.hostname
  if (/^(localhost|127\.0\.0\.1|\[::1\]|::1)$/.test(host)) return 'http://localhost:3001'
  if (/^(192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(host)) {
    return `http://${host}:3001`
  }
  return ''
}
const DATA_URL = `${dataBase()}/api/data`

/** 本地写入这 4 份数据时广播的事件（App 用它触发防抖上传，不再每 4 秒轮询）。 */
export const DATA_DIRTY_EVENT = 'progress-sync-dirty'

// 包一层 Storage.prototype.setItem：任何地方（包括 study.ts、ProgressPage）
// 写入这 4 份数据都会广播事件，不依赖各模块自己记得通知。只监听，不改行为。
if (typeof window !== 'undefined' && typeof Storage !== 'undefined') {
  try {
    const proto = Storage.prototype as Storage & { __progressDirtyWatched?: boolean }
    if (!proto.__progressDirtyWatched) {
      proto.__progressDirtyWatched = true
      const originalSetItem = proto.setItem
      proto.setItem = function (this: Storage, key: string, value: string) {
        originalSetItem.call(this, key, value)
        try {
          if (this === window.localStorage && (SYNC_KEYS as readonly string[]).includes(key)) {
            window.dispatchEvent(new CustomEvent(DATA_DIRTY_EVENT))
          }
        } catch {
          /* 只是通知失败，不影响写入 */
        }
      }
    }
  } catch {
    /* 无法包装时 App 仍有启动/切回页面时的同步兜底 */
  }
}

export type RevCheck =
  | { status: 'same' }
  | { status: 'changed'; rev: number }
  | { status: 'offline' | 'error' | 'no-code'; message: string }

/** 只拉版本号，不下载整份数据；rev 变了 App 再调用 syncNow()。 */
export async function checkRemoteRev(): Promise<RevCheck> {
  try {
    const { doc } = await call('GET', undefined, `${DATA_URL}/rev`)
    const meta = readMeta()
    const rev = doc.rev ?? 0
    if (!meta || meta.rev !== rev || meta.user !== (doc.user || 'unknown')) return { status: 'changed', rev }
    return { status: 'same' }
  } catch (error) {
    if (error instanceof SyncError) {
      return {
        status: error.kind === 'offline' ? 'offline' : error.kind === 'no-code' ? 'no-code' : 'error',
        message: error.message,
      }
    }
    return { status: 'error', message: error instanceof Error ? error.message : '检查版本失败' }
  }
}

function readMeta(): SyncMeta | null {
  try {
    const meta = JSON.parse(localStorage.getItem(META_KEY) || 'null') as SyncMeta | null
    return meta && typeof meta.rev === 'number' ? meta : null
  } catch {
    return null
  }
}

function writeMeta(meta: SyncMeta) {
  localStorage.setItem(META_KEY, JSON.stringify(meta))
}

function readLocal(): SyncData {
  const data: SyncData = {}
  for (const key of SYNC_KEYS) {
    const raw = localStorage.getItem(key)
    if (raw == null) continue
    try {
      data[key] = JSON.parse(raw)
    } catch {
      /* 坏数据不上传 */
    }
  }
  return data
}

function writeLocal(data: SyncData) {
  for (const key of SYNC_KEYS) {
    if (key in data && data[key] !== undefined && data[key] !== null) localStorage.setItem(key, JSON.stringify(data[key]))
    else localStorage.removeItem(key)
  }
}

function snapshotOf(data: SyncData): string {
  return JSON.stringify(SYNC_KEYS.map(key => data[key] ?? null))
}

function isEmpty(data: SyncData): boolean {
  return SYNC_KEYS.every(key => {
    const value = data[key]
    if (value == null) return true
    if (Array.isArray(value)) return value.length === 0
    if (typeof value === 'object') return Object.keys(value as object).length === 0
    return false
  })
}

type SyncItem = Record<string, unknown>

/**
 * 一条记录的"最新修改时间"；老数据没有 updatedAt 时退回到创建时间。
 * 返回毫秒数，兼容 "2026/12/14" 与 ISO 两种写法（直接比字符串会把新旧弄反）。
 */
function itemTime(value: unknown): number {
  if (!value || typeof value !== 'object') return 0
  const item = value as SyncItem
  const time = item.updatedAt ?? item.createdAt ?? item.reviewedAt
  if (typeof time !== 'string' || !time) return 0
  const parsed = Date.parse(time)
  return Number.isFinite(parsed) ? parsed : 0
}

/** 追问/复习记录按时间取并集，避免两台都复习后丢掉另一台的记录。 */
function mergeReviewHistory(left: unknown, right: unknown): unknown[] | undefined {
  const a = Array.isArray(left) ? left : []
  const b = Array.isArray(right) ? right : []
  if (a.length === 0 && b.length === 0) return undefined
  const seen = new Set<string>()
  const out: unknown[] = []
  for (const item of [...a, ...b]) {
    const entry = item as Record<string, unknown> | null
    const key = entry && typeof entry.reviewedAt === 'string'
      ? `${entry.reviewedAt}|${String(entry.rating ?? '')}`
      : JSON.stringify(item)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  out.sort((x, y) => itemTime(x) - itemTime(y))
  return out
}

/** 软删除标记保留 90 天，之后才真正丢弃，避免删除被另一台设备"复活"。 */
const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000
function dropExpiredTombstones(list: unknown[]): unknown[] {
  const now = Date.now()
  return list.filter(item => {
    if (!item || typeof item !== 'object') return true
    const deletedAt = (item as SyncItem).deletedAt
    if (typeof deletedAt !== 'string') return true
    const at = Date.parse(deletedAt)
    return !Number.isFinite(at) || now - at < TOMBSTONE_TTL_MS
  })
}

/** 按 id 合并数组：同 id 取 updatedAt 更新的一份（相同则保留本机）；删除标记随较新的修改走。 */
function mergeLists(preferred: unknown[], other: unknown[]): unknown[] {
  const byId = new Map<string, SyncItem>()
  const anonymous: unknown[] = []
  for (const source of [preferred, other]) {
    for (const raw of source) {
      if (!raw || typeof raw !== 'object') continue
      const item = raw as SyncItem
      const id = typeof item.id === 'string' ? item.id : ''
      if (!id) {
        anonymous.push(raw)
        continue
      }
      const existing = byId.get(id)
      if (!existing) {
        byId.set(id, item)
        continue
      }
      // 时间相同（本机先处理）时保留本机那份
      const keepNewer = itemTime(item) > itemTime(existing)
      const keep = keepNewer ? item : existing
      const drop = keepNewer ? existing : item
      const history = mergeReviewHistory(drop.reviewHistory, keep.reviewHistory)
      byId.set(id, history ? { ...keep, reviewHistory: history } : keep)
    }
  }
  return dropExpiredTombstones([...byId.values(), ...anonymous])
}

/** 合并两份数据：数组按 id + updatedAt 取新，追问记录取并集。 */
export function mergeData(preferred: SyncData, other: SyncData): SyncData {
  const result: SyncData = {}
  for (const key of SYNC_KEYS) {
    const a = preferred[key]
    const b = other[key]
    if (a == null) {
      if (b != null) result[key] = b
      continue
    }
    if (b == null) {
      result[key] = a
      continue
    }
    if (Array.isArray(a) && Array.isArray(b)) {
      result[key] = mergeLists(a, b)
    } else if (typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
      result[key] = { ...(b as object), ...(a as object) }
    } else {
      result[key] = a
    }
  }
  return result
}

function countItems(data: SyncData): number {
  let total = 0
  for (const key of SYNC_KEYS) {
    const value = data[key]
    if (Array.isArray(value)) total += value.length
  }
  return total
}

/** 覆盖本机前留一份快照，最多留 3 份，防止服务器回退把本机数据一起清掉后无法找回。 */
function backupLocalBeforePull(reason: string) {
  try {
    const raw = localStorage.getItem('progress-local-before-pull')
    const previous = raw ? (JSON.parse(raw) as unknown) : []
    const list = Array.isArray(previous) ? previous : []
    list.unshift({ at: new Date().toISOString(), reason, data: readLocal() })
    localStorage.setItem('progress-local-before-pull', JSON.stringify(list.slice(0, 3)))
  } catch (error) {
    console.error('拉取服务器数据前备份本机失败', error)
  }
}

/** 判断服务器数据是否可疑（版本回退 / 条目骤减）；返回原因，没问题返回空串。 */
function suspiciousPull(local: SyncData, serverData: SyncData, meta: SyncMeta | null, serverRev: number): string {
  if (meta && serverRev < meta.rev) return `服务器版本从 ${meta.rev} 回退到 ${serverRev}`
  const localCount = countItems(local)
  const serverCount = countItems(serverData)
  if (localCount >= 10 && serverCount < localCount * 0.5) {
    return `服务器数据从 ${localCount} 条骤减到 ${serverCount} 条`
  }
  return ''
}

interface ServerDoc {
  success: boolean
  user?: string
  rev?: number
  updatedAt?: string | null
  data?: SyncData
  conflict?: boolean
  needConfirm?: boolean
  shrink?: { before?: number; after?: number }
  error?: string
}

class SyncError extends Error {
  kind: 'offline' | 'error' | 'no-code'
  constructor(kind: 'offline' | 'error' | 'no-code', message: string) {
    super(message)
    this.kind = kind
  }
}

/** 浏览器对 keepalive 请求的 64KB 限制按字节算，中文一个字 3 字节，不能用字符数判断。 */
function byteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length
  let bytes = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : 3
  }
  return bytes
}

async function call(method: 'GET' | 'PUT', body?: unknown, url = DATA_URL): Promise<{ status: number; doc: ServerDoc }> {
  let response: Response
  const bodyText = body === undefined ? undefined : JSON.stringify(body)
  // 留 14KB 余量给请求头；超过就关掉 keepalive（普通请求没有 64KB 限制）
  const keepalive = method === 'PUT' && bodyText !== undefined && byteLength(bodyText) < 50000
  try {
    response = await fetch(url, {
      method,
      headers: aiHeaders(method === 'PUT'),
      body: bodyText,
      cache: 'no-store',
      keepalive,
    })
  } catch {
    throw new SyncError('offline', '连不上服务器，改动先存在本机，联网后自动同步')
  }
  if (response.status === 401) throw new SyncError('no-code', '访问码不对或没填，数据只存在本机')
  if (response.status === 404) throw new SyncError('error', '服务器还不支持同步（后端没更新）')
  let doc: ServerDoc
  try {
    doc = (await response.json()) as ServerDoc
  } catch {
    throw new SyncError('error', `服务器返回异常（${response.status}）`)
  }
  if (!response.ok && response.status !== 409) throw new SyncError('error', doc.error || `同步失败（${response.status}）`)
  return { status: response.status, doc }
}

export interface SyncResult {
  /** 本机数据被服务器版本改动了，界面需要重新读取 localStorage */
  changedLocal: boolean
  state: SyncState
}

let running: Promise<SyncResult> | null = null
let consecutiveFailures = 0
let lastFailure: { at: number; state: SyncState } | null = null

/**
 * 同步一次：拉取、必要时合并、上传。多次调用会排队成一次。
 * 失败后按 4s→8s→16s… 退避（最长 60s），避免每 4 秒反复打服务器。
 */
export function syncNow(): Promise<SyncResult> {
  if (running) return running
  if (lastFailure && consecutiveFailures > 0) {
    const wait = Math.min(60000, 4000 * 2 ** (consecutiveFailures - 1))
    if (Date.now() - lastFailure.at < wait) return Promise.resolve({ changedLocal: false, state: lastFailure.state })
  }
  running = doSync().finally(() => {
    running = null
  })
  return running.then(result => {
    if (result.state.status === 'ok') {
      consecutiveFailures = 0
      lastFailure = null
    } else if (result.state.status === 'offline' || result.state.status === 'error') {
      consecutiveFailures += 1
      lastFailure = { at: Date.now(), state: result.state }
    }
    return result
  })
}

async function push(user: string, baseRev: number, data: SyncData, attempt = 0, confirmShrink = false): Promise<{ rev: number; data: SyncData; merged: boolean }> {
  const { status, doc } = await call('PUT', { baseRev, data, ...(confirmShrink ? { confirmShrink: true } : {}) })
  // 服务器发现这次上传会把数据砍掉一半以上：先让用户确认再传
  if (status === 409 && doc.needConfirm && !confirmShrink) {
    const go = typeof window !== 'undefined' && window.confirm(
      `服务器上的数据比这次要上传的多很多（${doc.shrink?.before ?? '?'} 条 → ${doc.shrink?.after ?? '?'} 条）。\n确定要把服务器数据删到这么少吗？`,
    )
    if (!go) throw new SyncError('error', '已取消上传：服务器数据比本机多，没有覆盖')
    return push(user, baseRev, data, attempt, true)
  }
  if (status === 409 && attempt < 2) {
    const merged = mergeData(data, doc.data ?? {})
    const result = await push(user, doc.rev ?? 0, merged, attempt + 1)
    return { ...result, merged: true }
  }
  if (status === 409) throw new SyncError('error', '同步冲突太多次，稍后再试')
  return { rev: doc.rev ?? baseRev + 1, data, merged: false }
}

const GUARD_SUPPRESS_MS = 30 * 60 * 1000
let guardSuppressedUntil = 0
let guardSuppressedState: SyncState | null = null

/** 服务器数据可疑（版本回退/条目骤减）时先问一遍；返回 null 表示可以继续。 */
function guardAgainstSuspiciousPull(meta: SyncMeta | null, local: SyncData, serverData: SyncData, serverRev: number): SyncState | null {
  const danger = suspiciousPull(local, serverData, meta, serverRev)
  if (!danger) return null
  const now = Date.now()
  if (now < guardSuppressedUntil && guardSuppressedState) return guardSuppressedState
  const confirmed = typeof window !== 'undefined' && window.confirm(
    `同步检查发现异常：${danger}。\n\n要用服务器版本覆盖这台设备吗？\n点「取消」会先保留本机数据，不自动覆盖。`,
  )
  if (confirmed) return null
  guardSuppressedUntil = now + GUARD_SUPPRESS_MS
  guardSuppressedState = {
    status: 'error',
    message: `${danger}，没有自动覆盖本机数据`,
    syncedAt: meta?.syncedAt,
  }
  return guardSuppressedState
}

async function doSync(): Promise<SyncResult> {
  try {
    const { doc } = await call('GET')
    const user = doc.user || 'unknown'
    const serverRev = doc.rev ?? 0
    const serverData = doc.data ?? {}
    const local = readLocal()
    const localSnapshot = snapshotOf(local)
    const meta = readMeta()
    const now = new Date().toISOString()

    // 换了人：本机数据另存一份，换成这个人的服务器数据
    if (meta && meta.user !== user) {
      localStorage.setItem(SWITCH_BACKUP_KEY, JSON.stringify({ user: meta.user, savedAt: now, data: local }))
      writeLocal(serverData)
      writeMeta({ user, rev: serverRev, snapshot: snapshotOf(serverData), syncedAt: now })
      return { changedLocal: true, state: { status: 'ok', syncedAt: now } }
    }

    const localChanged = !meta || meta.snapshot !== localSnapshot

    // 本机没改动：服务器有新版本就下载
    if (meta && !localChanged) {
      if (serverRev !== meta.rev) {
        // 版本回退 / 条目骤减时不自动覆盖：留快照并让用户确认
        const blocked = guardAgainstSuspiciousPull(meta, local, serverData, serverRev)
        if (blocked) return { changedLocal: false, state: blocked }
        backupLocalBeforePull(`pull rev ${serverRev}`)
        writeLocal(serverData)
        writeMeta({ user, rev: serverRev, snapshot: snapshotOf(serverData), syncedAt: now })
        return { changedLocal: true, state: { status: 'ok', syncedAt: now } }
      }
      writeMeta({ ...meta, syncedAt: now })
      return { changedLocal: false, state: { status: 'ok', syncedAt: now } }
    }

    // 第一次同步、本机是空的：直接用服务器的
    if (!meta && isEmpty(local)) {
      writeLocal(serverData)
      writeMeta({ user, rev: serverRev, snapshot: snapshotOf(serverData), syncedAt: now })
      return { changedLocal: !isEmpty(serverData), state: { status: 'ok', syncedAt: now } }
    }

    // 本机有改动（或第一次同步带着旧数据）：服务器也变过就先合并，再上传
    const base = meta && serverRev === meta.rev ? local : mergeData(local, serverData)
    const pushed = await push(user, serverRev, base)
    const finalSnapshot = snapshotOf(pushed.data)
    const changedLocal = finalSnapshot !== localSnapshot
    if (changedLocal) writeLocal(pushed.data)
    writeMeta({ user, rev: pushed.rev, snapshot: finalSnapshot, syncedAt: now })
    return { changedLocal, state: { status: 'ok', syncedAt: now } }
  } catch (error) {
    const meta = readMeta()
    if (error instanceof SyncError) {
      return { changedLocal: false, state: { status: error.kind, message: error.message, syncedAt: meta?.syncedAt } }
    }
    return { changedLocal: false, state: { status: 'error', message: error instanceof Error ? error.message : '同步失败', syncedAt: meta?.syncedAt } }
  }
}

/** 本机相对上次同步有没有没传上去的改动 */
export function hasLocalChanges(): boolean {
  const meta = readMeta()
  return !meta || meta.snapshot !== snapshotOf(readLocal())
}

export function describeSync(state: SyncState): string {
  const time = state.syncedAt
    ? new Date(state.syncedAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : ''
  switch (state.status) {
    case 'ok':
      return `已同步 · ${time}`
    case 'syncing':
      return '同步中…'
    case 'idle':
      return time ? `上次同步 ${time}` : '还没同步'
    default:
      return state.message
  }
}
