/**
 * 今日小实验：选材、周统计、记录追加、AI 输出清洗（纯函数）。
 * AI 调用在 labAi.ts，本文件不碰网络。
 */
import type { Knowledge, LabRecord } from './model.ts'
import { masteryOf, newId, subjectOf } from './model.ts'

export const MAX_LAB_SOURCE_CARDS = 3
export const MAX_LAB_GENERATIONS_PER_DAY = 2
export const MAX_LAB_SUBMISSION_LENGTH = 2000
export const MAX_LAB_RECORDS = 10

export interface GeneratedLab {
  /** 稳定 id：每次生成唯一，用于判定这次实验是否已保存过 */
  id: string
  title: string
  goal: string
  environment: string
  steps: string[]
  checkpoints: string[]
  expected: string
  risk: string
}

export type LabVerdict = 'pass' | 'partial' | 'fail'

export interface LabEvaluation {
  verdict: LabVerdict
  feedback: string
  missing: string[]
}

function timeOf(value: string | undefined): number {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * 选材：最多 3 张信息安全卡片。
 * 1) 从没做过实验的，按新建时间从新到旧；
 * 2) 其次是已到期（或还没排期）的，按掌握度从低到高。
 * 传入 seedId（从某张卡的详情页进入）时，那张卡排第一。
 */
export function selectLabCards(cards: Knowledge[], now: Date = new Date(), limit = MAX_LAB_SOURCE_CARDS, seedId?: string): Knowledge[] {
  // 只从已整理、有问题和答案、未删除的信息安全卡片里选材。
  const infoSec = cards.filter(item =>
    !item.deletedAt &&
    item.stage !== 'inbox' &&
    item.question.trim() &&
    item.answer.trim() &&
    subjectOf(item) === '信息安全'
  )
  const picked: Knowledge[] = []
  const push = (item: Knowledge) => {
    if (picked.length >= limit) return
    if (picked.some(existing => existing.id === item.id)) return
    picked.push(item)
  }

  if (seedId) {
    const seed = infoSec.find(item => item.id === seedId)
    if (seed) push(seed)
  }

  const untried = infoSec
    .filter(item => (item.labs?.length ?? 0) === 0)
    .sort((a, b) => timeOf(b.createdAt) - timeOf(a.createdAt))
  for (const item of untried) push(item)

  const nowMs = now.getTime()
  const due = infoSec
    .filter(item => !item.nextReviewAt || timeOf(item.nextReviewAt) <= nowMs)
    .sort((a, b) => masteryOf(a) - masteryOf(b) || timeOf(a.nextReviewAt) - timeOf(b.nextReviewAt))
  for (const item of due) push(item)

  return picked
}

/** 本周（本地时间周一 00:00 起）动手次数；同一场实验记在多张卡上只算一次。 */
export function weekLabCount(cards: Knowledge[], now: Date = new Date()): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const offset = (start.getDay() + 6) % 7 // 周一 = 0
  start.setDate(start.getDate() - offset)
  const from = start.getTime()
  const to = now.getTime()

  const seen = new Set<string>()
  let count = 0
  for (const item of cards) {
    for (const lab of item.labs ?? []) {
      const at = timeOf(lab.at)
      if (!at || at < from || at > to) continue
      const key = `${lab.at}|${lab.title}`
      if (seen.has(key)) continue
      seen.add(key)
      count += 1
    }
  }
  return count
}

/** 把一次动手记录追加到实验涉及的每张卡上（每张卡最多 10 条），并更新 updatedAt。 */
export function appendLabRecords(cards: Knowledge[], cardIds: string[], record: LabRecord): Knowledge[] {
  const ids = new Set(cardIds)
  return cards.map(item => {
    if (!ids.has(item.id)) return item
    return {
      ...item,
      labs: [...(item.labs ?? []), record].slice(-MAX_LAB_RECORDS),
      updatedAt: record.at,
    }
  })
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .map(entry => entry.trim())
}

/** 清洗 AI 返回的实验 JSON；结构不对时抛错，让界面走「重试」。 */
export function parseGeneratedLab(raw: Record<string, unknown>, id: string = newId()): GeneratedLab {
  const title = text(raw.title)
  const steps = textList(raw.steps)
  if (!title || steps.length < 3) {
    throw new Error('AI 返回的实验格式不完整，请重试。')
  }
  return {
    // id 一律本地生成，保证每次「重新生成」都是新实验；不采信 AI 返回值。
    id,
    title,
    goal: text(raw.goal),
    environment: text(raw.environment),
    steps: steps.slice(0, 6),
    checkpoints: textList(raw.checkpoints).slice(0, 6),
    expected: text(raw.expected),
    risk: text(raw.risk),
  }
}

/**
 * 这次实验（按 labId）是否已经在任意来源卡片里留下过记录。
 * 用真实卡片数据判定，而不是组件内存，所以刷新/关闭重开后仍然有效。
 * 只有重新生成一个新 id 的实验才返回 false，允许再保存一次。
 */
export function isLabSaved(cards: Knowledge[], labId: string | undefined): boolean {
  if (!labId) return false
  return cards.some(item => (item.labs ?? []).some(lab => lab.labId === labId))
}

/** 清洗 AI 对动手记录的评价。 */
export function parseLabEvaluation(raw: Record<string, unknown>): LabEvaluation {
  const verdict = text(raw.verdict)
  if (verdict !== 'pass' && verdict !== 'partial' && verdict !== 'fail') {
    throw new Error('AI 返回的评价格式不对，请重试。')
  }
  return {
    verdict,
    feedback: text(raw.feedback),
    missing: textList(raw.missing).slice(0, 8),
  }
}

/** 取出某张卡最近 n 条实验记录（新→旧）。 */
export function recentLabs(item: Knowledge, count = 3): LabRecord[] {
  return [...(item.labs ?? [])].reverse().slice(0, count)
}
