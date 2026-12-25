/**
 * 考试模式：考试数据结构、本地日期、考试队列与每日配额（纯函数）。
 * 日期一律用本地日历日（YYYY-MM-DD + 本地 00:00），不用 toISOString() 的 UTC 日期。
 */
import type { Knowledge } from './model.ts'
import { kindOf, masteryOf, subjectOf } from './model.ts'

export interface Exam {
  id: string
  name: string
  /** 本地日历日：YYYY-MM-DD */
  date: string
  subjects: string[]
  createdAt: string
}

const EXAM_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 本地日历日 YYYY-MM-DD（不用 toISOString）。 */
export function localDateKey(date: Date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

/** 把 YYYY-MM-DD 解析为本地 00:00；格式或日期非法（如 2026-02-31）返回 null。 */
export function parseExamDate(value: string): Date | null {
  if (!EXAM_DATE_PATTERN.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null
  return date
}

function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** 距考试还有几天（本地日期）；考试当天为 0，已过为负；日期非法返回 null。 */
export function daysUntilExam(exam: Exam, now: Date = new Date()): number | null {
  const examDay = parseExamDate(exam.date)
  if (!examDay) return null
  return Math.round((examDay.getTime() - startOfLocalDay(now).getTime()) / 86400000)
}

/** 进行中的考试：今天及以后最近的场；考试日期过后自动隐藏。 */
export function activeExam(exams: Exam[], now: Date = new Date()): Exam | null {
  const today = startOfLocalDay(now).getTime()
  const upcoming = exams
    .map(exam => ({ exam, day: parseExamDate(exam.date) }))
    .filter((entry): entry is { exam: Exam; day: Date } => entry.day !== null && entry.day.getTime() >= today)
    .sort((a, b) => a.day.getTime() - b.day.getTime())
  return upcoming[0]?.exam ?? null
}

export function inExamScope(item: Knowledge, exam: Exam): boolean {
  return !item.deletedAt && exam.subjects.includes(subjectOf(item))
}

/**
 * 考试合格卡：唯一口径。首页建议张数、达标分母、实际考试队列都从这里派生，
 * 避免三处各算各的导致数字对不上。条件：未删除、科目匹配、已整理（stage 非 inbox）、
 * 并且有问题和答案的卡。待整理（inbox）或无问答的卡不参与考试统计。
 */
export function examEligibleCards(cards: Knowledge[], exam: Exam): Knowledge[] {
  return cards.filter(item =>
    inExamScope(item, exam) &&
    item.stage !== 'inbox' &&
    item.question.trim() &&
    item.answer.trim()
  )
}

export function examScopedCards(cards: Knowledge[], exam: Exam): Knowledge[] {
  return examEligibleCards(cards, exam)
}

/**
 * 「达标」= 考试创建之后复习过至少 2 次，且最近一次不是「忘了」。
 * 复习记录按原有顺序（applyRating 追加在末尾）。
 */
export function isExamMet(item: Knowledge, exam: Exam): boolean {
  const created = Date.parse(exam.createdAt)
  const reviews = (item.reviewHistory ?? []).filter(review => {
    const at = Date.parse(review.reviewedAt)
    if (!Number.isFinite(at)) return false
    return !Number.isFinite(created) || at > created
  })
  if (reviews.length < 2) return false
  return reviews[reviews.length - 1].rating !== 'again'
}

/**
 * 考试队列：范围内的合格卡满足任一条件就进队列：
 * - 从没复习过；
 * - 掌握度 < 60；
 * - 下次复习时间晚于考试前一天（否则考前看不到）。
 * 考试当天及之后返回空；按掌握度从低到高排序。不改写卡片本身的 nextReviewAt。
 *
 * limit 省略表示不截断（供直接查询完整队列）；显式传入则按值截断。
 * 关键：传入 0 表示「今日配额已用完」，必须返回空队列——区分「未传」与「传 0」。
 */
export function buildExamQueue(cards: Knowledge[], exam: Exam, now: Date = new Date(), limit?: number): Knowledge[] {
  const examDay = parseExamDate(exam.date)
  if (!examDay) return []
  const today = startOfLocalDay(now)
  if (today.getTime() >= examDay.getTime()) return []

  const examStart = examDay.getTime()
  const queue = examEligibleCards(cards, exam)
    .filter(item => {
      const neverReviewed = (item.reviewHistory?.length ?? 0) === 0
      const lowMastery = masteryOf(item) < 60
      const next = item.nextReviewAt ? Date.parse(item.nextReviewAt) : NaN
      const dueTooLate = Number.isFinite(next) && next >= examStart
      return neverReviewed || lowMastery || dueTooLate
    })
    .sort((a, b) => masteryOf(a) - masteryOf(b) || Date.parse(a.createdAt) - Date.parse(b.createdAt))
  // 未传上限 → 完整队列；传 0 → 空；传 N → 前 N 张。负数和 NaN 按 0 处理。
  if (limit === undefined) return queue
  if (!Number.isFinite(limit) || limit <= 0) return []
  return queue.slice(0, Math.floor(limit))
}

/**
 * 每日建议张数：ceil(未达标合格卡 / 剩余天数)。
 * 不超过合格卡总数，也不强制最少 5 张；考试当天/已过或全部达标返回 0。
 * 注意：这是「今日应做多少」的建议数，不含「今天已做」的扣除；
 * 页面实际显示/队列使用的是下面的 examRemainingQuota。
 */
export function examQuota(cards: Knowledge[], exam: Exam, now: Date = new Date()): number {
  const days = daysUntilExam(exam, now)
  if (days === null || days <= 0) return 0
  const eligible = examEligibleCards(cards, exam)
  const unmet = eligible.filter(item => !isExamMet(item, exam)).length
  if (unmet === 0) return 0
  return Math.min(eligible.length, Math.ceil(unmet / days))
}

/**
 * 今天（按本地日期）已经评分过的合格卡 id 集合，按卡去重。
 * 一条 reviewHistory.reviewedAt 落在今天即视为今天已评；同一张卡当天评多次只算一张。
 * 用于「今日剩余配额」和考试队列排除，避免离开再进复习页时同一张卡再次出现。
 */
export function reviewedTodayIds(cards: Knowledge[], exam: Exam, now: Date = new Date()): Set<string> {
  const key = localDateKey(now)
  const ids = new Set<string>()
  for (const item of examEligibleCards(cards, exam)) {
    if ((item.reviewHistory ?? []).some(review => {
      const at = Date.parse(review.reviewedAt)
      return Number.isFinite(at) && localDateKey(new Date(at)) === key
    })) {
      ids.add(item.id)
    }
  }
  return ids
}

/**
 * 今日剩余配额 = max(0, 今日建议数 - 今天已评唯一合格卡数)。
 * 首页显示与复习页队列共用本结果，保证数字一致且不会重复评分当天已做的卡。
 */
export function examRemainingQuota(cards: Knowledge[], exam: Exam, now: Date = new Date()): number {
  return Math.max(0, examQuota(cards, exam, now) - reviewedTodayIds(cards, exam, now).size)
}

export interface DailyReviewLimits {
  memory: number
  understand: number
}

export interface DailyReviewStat {
  limit: number
  /** 今天已经评过的唯一卡数（同一张评多次只算一张） */
  done: number
  /** 今天还能新安排的张数 = max(0, limit - done) */
  remaining: number
}

export interface ReviewQueues {
  memory: Knowledge[]
  understand: Knowledge[]
  exam: Knowledge[]
  /** 三个队列去重后的唯一卡片数 */
  uniqueTotal: number
  /** 记忆/理解的今日配额进度，界面与队列共用同一口径 */
  daily: Record<'memory' | 'understand', DailyReviewStat>
}

export const DEFAULT_DAILY_LIMITS: DailyReviewLimits = { memory: 30, understand: 5 }

/** 把任意输入清洗成合法每日上限：0–200 的整数，非法值回退默认。 */
export function normalizeDailyLimits(value: unknown): DailyReviewLimits {
  const raw = (value && typeof value === 'object') ? value as Record<string, unknown> : {}
  const clean = (input: unknown, fallback: number) => {
    const n = typeof input === 'number' ? input : Number(input)
    if (!Number.isFinite(n)) return fallback
    return Math.max(0, Math.min(200, Math.floor(n)))
  }
  return {
    memory: clean(raw.memory, DEFAULT_DAILY_LIMITS.memory),
    understand: clean(raw.understand, DEFAULT_DAILY_LIMITS.understand),
  }
}

/** 到期的、有问答的卡（按最早到期排序）。 */
function dueList(knowledge: Knowledge[], now: Date): Knowledge[] {
  const nowMs = now.getTime()
  return knowledge
    .filter(item => item.question.trim() && item.answer.trim())
    .filter(item => !item.nextReviewAt || Date.parse(item.nextReviewAt) <= nowMs)
    .sort((a, b) => (a.nextReviewAt ? Date.parse(a.nextReviewAt) : 0) - (b.nextReviewAt ? Date.parse(b.nextReviewAt) : 0))
}

/**
 * 构造三个复习队列。同一张卡在考试队列和普通到期队列里都可能出现；
 * 这里让考试队列优先，从普通队列里剔除所有考试卡片 id，保证同一次复习里
 * 一张卡只属于一个队列，不会被评分两次、计数两次。总进度按唯一卡计数。
 * 记忆/理解是「每日上限」不是「每批上限」：今天已评的唯一卡先扣掉，
 * 做完刷新不会再补一批新卡；只有今天评了「忘了」且到点的卡回来重练。
 */
export function buildReviewQueues(
  knowledge: Knowledge[],
  exams: Exam[],
  dailyLimit: number | DailyReviewLimits = DEFAULT_DAILY_LIMITS,
  now: Date = new Date(),
): ReviewQueues {
  const limits = typeof dailyLimit === 'number'
    ? normalizeDailyLimits({ memory: dailyLimit, understand: dailyLimit })
    : normalizeDailyLimits(dailyLimit)
  const all = dueList(knowledge, now)
  const exam = activeExam(exams, now)
  const examQueue = exam ? examSummary(knowledge, exam, now).queue : []
  const examIds = new Set(examQueue.map(item => item.id))
  // 考试队列本身有独立配额；普通队列只剔除已进考试队列的卡，
  // 超出考试配额的到期卡仍回普通队列，并按普通每日上限计数。
  const todayKey = localDateKey(now)

  const laneQueue = (kind: 'memory' | 'understand'): { queue: Knowledge[]; stat: DailyReviewStat } => {
    const doneIds = new Set<string>()
    const againIds = new Set<string>()
    for (const item of knowledge) {
      if (item.deletedAt || kindOf(item) !== kind) continue
      const todays = (item.reviewHistory ?? []).filter(review => {
        const at = Date.parse(review.reviewedAt)
        return Number.isFinite(at) && localDateKey(new Date(at)) === todayKey
      })
      if (todays.length === 0) continue
      doneIds.add(item.id)
      // 今天最后一次评了「忘了」的卡，到点后回来重练；它今天已经计数，不占新卡配额。
      if (todays[todays.length - 1].rating === 'again') againIds.add(item.id)
    }
    const limit = limits[kind]
    const remaining = Math.max(0, limit - doneIds.size)
    const due = all.filter(item => kindOf(item) === kind && !examIds.has(item.id))
    // 今日量做满后，忘了的卡也不再蹦回来（明天优先练），刷新直接是完成页；
    // 没做满时才回来重练。否则评了很多「忘了」时刷新会一茬茬冒单词，永远做不完。
    const againDue = remaining > 0 ? due.filter(item => againIds.has(item.id)) : []
    const fresh = due.filter(item => !doneIds.has(item.id)).slice(0, remaining)
    return {
      queue: [...againDue, ...fresh],
      stat: { limit, done: doneIds.size, remaining },
    }
  }

  const memoryLane = laneQueue('memory')
  const understandLane = laneQueue('understand')
  const unique = new Set<string>()
  for (const item of [...examQueue, ...memoryLane.queue, ...understandLane.queue]) unique.add(item.id)
  return {
    memory: memoryLane.queue,
    understand: understandLane.queue,
    exam: examQueue,
    uniqueTotal: unique.size,
    daily: { memory: memoryLane.stat, understand: understandLane.stat },
  }
}

export interface ExamSummary {
  daysLeft: number
  quota: number
  met: number
  total: number
  queue: Knowledge[]
}

/**
 * 唯一的考试数字出口：首页显示与复习页队列都用它，保证同一结果。
 * - total/met 基于同一份合格卡 eligible；
 * - quota 是「今日剩余配额」（已扣今天评分过的合格卡）；
 * - queue 排除今天已评卡，再按剩余配额截断。
 * 因此 quota=0 时 queue 必为空，且队列里不会出现今天已评分的卡。
 */
export function examSummary(cards: Knowledge[], exam: Exam, now: Date = new Date()): ExamSummary {
  const eligible = examEligibleCards(cards, exam)
  const quota = examRemainingQuota(cards, exam, now)
  const met = eligible.filter(item => isExamMet(item, exam)).length
  const doneToday = reviewedTodayIds(cards, exam, now)
  const pending = eligible.filter(item => !doneToday.has(item.id))
  return {
    daysLeft: daysUntilExam(exam, now) ?? 0,
    quota,
    met,
    total: eligible.length,
    queue: buildExamQueue(pending, exam, now, quota),
  }
}

/**
 * 评了「忘了」的卡排到本轮队尾再练一次：同一张卡一轮最多回队两次，
 * 第三次还忘了就不再回队、明天优先练，避免无限循环永远做不完。
 */
export function appendAgainToQueue(queue: Knowledge[], card: Knowledge, counts: Map<string, number>): Knowledge[] {
  const used = counts.get(card.id) ?? 0
  if (used >= 2) return queue
  counts.set(card.id, used + 1)
  return [...queue, card]
}
