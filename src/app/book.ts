// 进步书：把心事、知识、复习放到同一条时间线上，并自动算出每个里程碑是哪天达成的。
// 纯函数，不读 LocalStorage、不调 AI。
import type { DiaryEntry, Knowledge } from './model'
import { parseDate } from '../stats/monthlyStats'
import { diaryTitleIsRedundant } from './diaryTitles'
import type { CalendarDate } from '../stats/monthlyStats'

export type MilestoneGroup = '心事' | '知识' | '复习' | '连续记录'

export interface Milestone {
  id: string
  group: MilestoneGroup
  target: number
  title: string
  level: string
  current: number
  /** 达成那天的 key（YYYY-MM-DD），未达成为 null */
  reachedOn: string | null
}

export type BookEvent =
  | { kind: 'diary'; id: string; title: string; text: string; mood: string }
  | { kind: 'knowledge'; id: string; title: string; text: string; subject: string }
  | { kind: 'review'; count: number }
  | { kind: 'milestone'; milestone: Milestone }

export interface BookDay {
  key: string
  date: CalendarDate
  events: BookEvent[]
}

const MILESTONE_DEFS: { group: MilestoneGroup; target: number; title: string; level: string }[] = [
  { group: '心事', target: 1, title: '写下第一条心事', level: '起步' },
  { group: '心事', target: 10, title: '写满 10 条心事', level: '坚持' },
  { group: '心事', target: 30, title: '积累 30 条心事', level: '稳定' },
  { group: '心事', target: 100, title: '写下 100 条心事', level: '长期成长' },
  { group: '知识', target: 1, title: '收录第一张知识卡片', level: '起步' },
  { group: '知识', target: 10, title: '整理 10 张知识卡片', level: '坚持' },
  { group: '知识', target: 30, title: '积累 30 张知识卡片', level: '稳定' },
  { group: '知识', target: 100, title: '建起 100 张知识卡片', level: '长期成长' },
  { group: '知识', target: 300, title: '300 张卡片的知识库', level: '体系' },
  { group: '复习', target: 1, title: '完成第一次主动回忆', level: '起步' },
  { group: '复习', target: 50, title: '累计复习 50 次', level: '坚持' },
  { group: '复习', target: 200, title: '累计复习 200 次', level: '稳定' },
  { group: '复习', target: 1000, title: '累计复习 1000 次', level: '长期成长' },
  { group: '连续记录', target: 3, title: '连续记录 3 天', level: '挑战' },
  { group: '连续记录', target: 7, title: '连续记录一周', level: '进阶' },
  { group: '连续记录', target: 30, title: '连续记录 30 天', level: '长期挑战' },
  { group: '连续记录', target: 100, title: '连续记录 100 天', level: '习惯' },
]

const pad = (n: number) => String(n).padStart(2, '0')
export const keyOf = (d: CalendarDate) => `${d.year}-${pad(d.month)}-${pad(d.day)}`

function nextKey(key: string): string {
  const [y, m, d] = key.split('-').map(Number)
  const date = new Date(y, m - 1, d + 1)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

const isOrganized = (item: Knowledge) => item.stage !== 'inbox'

/** 第 N 个事件发生在哪天：把所有事件的日期排序后取第 N 个 */
function nthDay(sortedKeys: string[], n: number): string | null {
  return sortedKeys.length >= n ? sortedKeys[n - 1] : null
}

/** 连续记录：第一次连续达到 N 天的那一天 */
function streakReachedOn(activeKeys: Set<string>, target: number): string | null {
  const sorted = [...activeKeys].sort()
  let run = 0
  let prev: string | null = null
  for (const key of sorted) {
    run = prev && nextKey(prev) === key ? run + 1 : 1
    if (run >= target) return key
    prev = key
  }
  return null
}

function longestStreak(activeKeys: Set<string>): number {
  const sorted = [...activeKeys].sort()
  let best = 0
  let run = 0
  let prev: string | null = null
  for (const key of sorted) {
    run = prev && nextKey(prev) === key ? run + 1 : 1
    best = Math.max(best, run)
    prev = key
  }
  return best
}

export function buildBook(knowledge: Knowledge[], diary: DiaryEntry[]) {
  const days = new Map<string, BookDay>()
  const dayOf = (date: CalendarDate) => {
    const key = keyOf(date)
    let day = days.get(key)
    if (!day) {
      day = { key, date, events: [] }
      days.set(key, day)
    }
    return day
  }

  const diaryKeys: string[] = []
  const knowledgeKeys: string[] = []
  const reviewKeys: string[] = []
  const activeKeys = new Set<string>()

  for (const entry of diary) {
    const date = parseDate(entry.createdAt)
    if (!date) continue
    const key = keyOf(date)
    diaryKeys.push(key)
    activeKeys.add(key)
    // 自动截断标题和正文开头是同一段话：时间线里只留一份正文摘录
    const redundant = diaryTitleIsRedundant(entry)
    const excerpt = entry.content.replace(/\s+/g, ' ').trim()
    dayOf(date).events.push({
      kind: 'diary',
      id: entry.id,
      title: redundant ? (excerpt.slice(0, 80) || '心事') : (entry.title || '心事'),
      text: redundant ? '' : excerpt.slice(0, 80),
      mood: entry.mood,
    })
  }

  for (const item of knowledge) {
    if (isOrganized(item)) {
      const date = parseDate(item.createdAt)
      if (date) {
        const key = keyOf(date)
        knowledgeKeys.push(key)
        activeKeys.add(key)
        dayOf(date).events.push({
          kind: 'knowledge',
          id: item.id,
          title: item.title,
          text: (item.answer || item.content).replace(/\s+/g, ' ').slice(0, 60),
          subject: item.category,
        })
      }
    }
    for (const review of item.reviewHistory ?? []) {
      const date = parseDate(review.reviewedAt)
      if (date) reviewKeys.push(keyOf(date))
    }
  }

  const reviewByDay = new Map<string, number>()
  for (const key of reviewKeys) reviewByDay.set(key, (reviewByDay.get(key) ?? 0) + 1)
  for (const [key, count] of reviewByDay) {
    const [y, m, d] = key.split('-').map(Number)
    dayOf({ year: y, month: m, day: d }).events.push({ kind: 'review', count })
  }

  diaryKeys.sort()
  knowledgeKeys.sort()
  reviewKeys.sort()
  const best = longestStreak(activeKeys)

  const milestones: Milestone[] = MILESTONE_DEFS.map(def => {
    const current =
      def.group === '心事' ? diaryKeys.length :
      def.group === '知识' ? knowledgeKeys.length :
      def.group === '复习' ? reviewKeys.length :
      best
    const reachedOn =
      def.group === '心事' ? nthDay(diaryKeys, def.target) :
      def.group === '知识' ? nthDay(knowledgeKeys, def.target) :
      def.group === '复习' ? nthDay(reviewKeys, def.target) :
      streakReachedOn(activeKeys, def.target)
    return { ...def, id: `${def.group}-${def.target}`, current, reachedOn }
  })

  for (const milestone of milestones) {
    if (!milestone.reachedOn) continue
    const [y, m, d] = milestone.reachedOn.split('-').map(Number)
    dayOf({ year: y, month: m, day: d }).events.unshift({ kind: 'milestone', milestone })
  }

  const timeline = [...days.values()].sort((a, b) => (a.key < b.key ? 1 : -1))
  const reached = milestones.filter(m => m.reachedOn).sort((a, b) => (a.reachedOn! < b.reachedOn! ? 1 : -1))
  // 每一组里下一个还没达成的，按完成度排序
  const upcoming = (['心事', '知识', '复习', '连续记录'] as MilestoneGroup[])
    .map(group => milestones.find(m => m.group === group && !m.reachedOn))
    .filter((m): m is Milestone => Boolean(m))
    .sort((a, b) => b.current / b.target - a.current / a.target)

  return { timeline, milestones, reached, upcoming, longestStreak: best }
}
