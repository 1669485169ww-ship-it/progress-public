/**
 * 只存在这台设备上的界面状态：主题和未保存草稿。
 * 这里故意使用独立的新 key；sync.ts 只同步它原有的四份数据，
 * 所以主题和草稿不会进入服务器同步或数据备份。
 */

export type ProgressTheme = 'apple' | 'paper' | 'dark'
export type DraftKind = 'knowledge' | 'heart'

import type { Exam } from './exam.ts'
import { normalizeDailyLimits, parseExamDate } from './exam.ts'
import type { DailyReviewLimits } from './exam.ts'
import type { GeneratedLab, LabEvaluation } from './labs.ts'

const THEME_KEY = 'progress-ui-theme-v1'
const DRAFT_KEYS: Record<DraftKind, string> = {
  // 今日输入框和记录浮层的「知识」共用同一份草稿，避免两边互相覆盖。
  knowledge: 'progress-draft-knowledge-v1',
  heart: 'progress-draft-heart-v1',
}

export const DRAFT_EVENT = 'progress-draft-change'

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeLocal(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {
    /* 隐私模式、存储已满等情况下只保留当前页面内存，不让输入崩掉。 */
  }
}

export function readTheme(): ProgressTheme {
  const value = readLocal(THEME_KEY)
  return value === 'paper' || value === 'dark' || value === 'apple' ? value : 'apple'
}

export function applyTheme(theme: ProgressTheme) {
  document.documentElement.dataset.progressTheme = theme
  document.documentElement.style.colorScheme = theme === 'dark' ? 'dark' : 'light'
}

export function saveTheme(theme: ProgressTheme) {
  writeLocal(THEME_KEY, theme)
  applyTheme(theme)
}

export function readDraft(kind: DraftKind): string {
  return readLocal(DRAFT_KEYS[kind]) ?? ''
}

export function saveDraft(kind: DraftKind, value: string) {
  writeLocal(DRAFT_KEYS[kind], value)
  window.dispatchEvent(new CustomEvent(DRAFT_EVENT, { detail: { kind, value } }))
}

export function clearDraft(kind: DraftKind) {
  saveDraft(kind, '')
}

/* ---------------- 只存本机：考试 ---------------- */

const EXAMS_KEY = 'progress-exams-v1'
const DAILY_LAB_KEY = 'progress-daily-lab'

function isExamShape(value: unknown): value is Exam {
  if (!value || typeof value !== 'object') return false
  const exam = value as Record<string, unknown>
  return (
    typeof exam.id === 'string' &&
    typeof exam.name === 'string' &&
    typeof exam.date === 'string' &&
    parseExamDate(exam.date) !== null &&
    Array.isArray(exam.subjects) &&
    exam.subjects.every(subject => typeof subject === 'string') &&
    typeof exam.createdAt === 'string'
  )
}

export function readExams(): Exam[] {
  const raw = readLocal(EXAMS_KEY)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isExamShape)
  } catch {
    return []
  }
}

export function saveExams(exams: Exam[]) {
  writeLocal(EXAMS_KEY, JSON.stringify(exams))
}

/* ---------------- 只存本机：今日小实验缓存（不进同步） ---------------- */

export interface DailyLabCache {
  /** 本地日期 YYYY-MM-DD */
  date: string
  generations: number
  lab: GeneratedLab | null
  cardIds: string[]
  evaluation?: LabEvaluation | null
  /** 用户提交内容，刷新后仍能看到自己写了什么 */
  submission?: string
  /** 已经保存进卡片的实验 id 列表；同一实验不重复追加 */
  savedLabIds?: string[]
}

/**
 * 清洗读到的今日小实验缓存（纯函数，便于测试）。
 *
 * 升级前生成的 lab 没有稳定 id（GeneratedLab.id）。这类旧缓存无法判定
 * 「这次实验是否已经保存过」——若继续接受，用户保存后刷新可能因 id 缺失而
 * 再次追加记录。这里采用「安全失效」：无 id 的 lab 及其 evaluation 一律作废，
 * 但保留当日 generations（不退还生成次数，也不让旧实验复活），用户需重新生成。
 * 失效结果会在下次任何 saveDailyLabCache 时自然落盘。
 */
export function normalizeDailyLabCache(parsed: unknown): DailyLabCache | null {
  if (!parsed || typeof parsed !== 'object') return null
  const cache = parsed as Record<string, unknown>
  if (typeof cache.date !== 'string') return null

  const rawLab = cache.lab as Partial<GeneratedLab> | null | undefined
  const hasValidShape = Boolean(
    rawLab && typeof rawLab === 'object' && typeof rawLab.title === 'string' && Array.isArray(rawLab.steps),
  )
  // 关键：旧缓存的 lab 没有非空 id → 整条实验失效，连带评价一起作废。
  const hasStableId = hasValidShape && typeof (rawLab as GeneratedLab).id === 'string' && (rawLab as GeneratedLab).id.length > 0
  const lab = hasStableId ? (rawLab as GeneratedLab) : null

  const rawEvaluation = cache.evaluation as Partial<LabEvaluation> | null | undefined
  const evaluation = lab && rawEvaluation && typeof rawEvaluation === 'object' && (rawEvaluation.verdict === 'pass' || rawEvaluation.verdict === 'partial' || rawEvaluation.verdict === 'fail')
    ? (rawEvaluation as LabEvaluation)
    : null

  return {
    date: cache.date,
    generations: typeof cache.generations === 'number' && Number.isFinite(cache.generations) ? Math.max(0, Math.floor(cache.generations)) : 0,
    lab,
    cardIds: Array.isArray(cache.cardIds) ? cache.cardIds.filter((id): id is string => typeof id === 'string') : [],
    evaluation,
    // lab 失效时提交内容也一并作废，避免出现「实验已失效但还留着上次提交」的错乱状态。
    submission: lab && typeof cache.submission === 'string' ? cache.submission : '',
    savedLabIds: Array.isArray(cache.savedLabIds) ? cache.savedLabIds.filter((id): id is string => typeof id === 'string') : [],
  }
}

export function readDailyLabCache(): DailyLabCache | null {
  const raw = readLocal(DAILY_LAB_KEY)
  if (!raw) return null
  try {
    return normalizeDailyLabCache(JSON.parse(raw))
  } catch {
    return null
  }
}

export function saveDailyLabCache(cache: DailyLabCache) {
  writeLocal(DAILY_LAB_KEY, JSON.stringify(cache))
}

/** 比较两份 JSON 数据时忽略对象键顺序，用来确认卡片没有被同步或其他操作改过。 */
export function sameJsonValue(a: unknown, b: unknown): boolean {
  const stable = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(stable)
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .filter(([, entry]) => entry !== undefined)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([key, entry]) => [key, stable(entry)]),
      )
    }
    return value
  }
  return JSON.stringify(stable(a)) === JSON.stringify(stable(b))
}


/* ---------------- 只存本机：每日复习上限 ---------------- */

const DAILY_LIMITS_KEY = 'progress-daily-review-limits-v1'

export function readDailyLimits(): DailyReviewLimits {
  const raw = readLocal(DAILY_LIMITS_KEY)
  if (!raw) return normalizeDailyLimits(null)
  try {
    return normalizeDailyLimits(JSON.parse(raw))
  } catch {
    return normalizeDailyLimits(null)
  }
}

export function saveDailyLimits(limits: DailyReviewLimits) {
  writeLocal(DAILY_LIMITS_KEY, JSON.stringify(normalizeDailyLimits(limits)))
}


const SHOW_EXAMPLE_BEFORE_KEY = 'progress-show-example-before-answer-v1'

export function readShowExampleBeforeAnswer(): boolean {
  return readLocal(SHOW_EXAMPLE_BEFORE_KEY) === '1'
}

export function saveShowExampleBeforeAnswer(value: boolean) {
  writeLocal(SHOW_EXAMPLE_BEFORE_KEY, value ? '1' : '')
}
