// 只读统计；不访问 LocalStorage、React 或 AI，不修改输入。
export interface MonthKey { year: number; month: number }
export interface CalendarDate extends MonthKey { day: number }
export interface DiaryLike { readonly createdAt: unknown }
export interface ReviewLike { readonly reviewedAt: unknown }
export interface KnowledgeLike extends DiaryLike {
  readonly stage?: 'inbox' | 'organized'
  readonly reviewHistory?: readonly ReviewLike[]
}
export interface UnparsedDate {
  source: 'diary' | 'knowledge' | 'review'
  index: number
  reviewIndex?: number
  value: unknown
}
export interface MonthlyStats {
  diaryCount: number
  activeDayCount: number
  organizedKnowledgeCount: number
  reviewCount: number
  // 以下计数涵盖全部输入中的无法归月项，不代表目标月份内的错误。
  unparsedDiaryCount: number
  unparsedKnowledgeCount: number
  unparsedReviewCount: number
  unparsedDates: UnparsedDate[]
}

function calendarDate(year: number, month: number, day: number): CalendarDate | null {
  if (![year, month, day].every(Number.isInteger)) return null
  if (year < 1 || year > 9999 || month < 1 || month > 12) return null
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day >= 1 && day <= days[month - 1] ? { year, month, day } : null
}

function createDateParser(timeZone?: string) {
  // 不传 timeZone 时采用系统时区。显式传入可获得跨环境可复现的结果。
  // 非法时区由 Intl 抛出 RangeError，而不是悄悄回退到另一个时区。
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone, calendar: 'gregory', numberingSystem: 'latn',
    year: 'numeric', month: 'numeric', day: 'numeric', era: 'short',
  })
  return (value: unknown): CalendarDate | null => {
    if (typeof value !== 'string') return null
    // 去掉部分 toLocaleDateString 输出的双向文字标记，不改变数字或顺序。
    const text = value.replace(/[\u200e\u200f\u061c]/g, '').trim()
    const iso = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:\d{2})$/.exec(text)
    if (iso) {
      const [, y, m, d, h, min, sec, , zone] = iso
      if (!calendarDate(Number(y), Number(m), Number(d))) return null
      if (Number(h) > 23 || Number(min) > 59 || Number(sec ?? 0) > 59) return null
      if (zone !== 'Z' && (Number(zone.slice(1, 3)) > 23 || Number(zone.slice(4)) > 59)) return null
      const date = new Date(text)
      if (!Number.isFinite(date.getTime())) return null
      const parts = formatter.formatToParts(date)
      if (parts.find(p => p.type === 'era')?.value !== 'AD') return null
      const part = (type: string) => Number(parts.find(p => p.type === type)?.value)
      return calendarDate(part('year'), part('month'), part('day'))
    }
    // 完整日期才有资格贡献一天；年月不补成 1 日。匹配必须覆盖整个字符串。
    const yearFirst = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})$/.exec(text)
    if (yearFirst) return calendarDate(Number(yearFirst[1]), Number(yearFirst[3]), Number(yearFirst[4]))
    const chinese = /^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日?$/.exec(text)
    if (chinese) return calendarDate(Number(chinese[1]), Number(chinese[2]), Number(chinese[3]))
    const yearLast = /^(\d{1,2})([/.])(\d{1,2})\2\s*(\d{4})$/.exec(text)
    if (yearLast) {
      const first = Number(yearLast[1]), second = Number(yearLast[3]), year = Number(yearLast[4])
      // 月日相同不会造成歧义；其余两者均 <= 12 的日期不能猜测。
      if (first === second) return calendarDate(year, first, second)
      if (first > 12) return calendarDate(year, second, first)
      if (second > 12) return calendarDate(year, first, second)
    }
    return null
  }
}

// ISO 时间戳先转换为指定时区；不带时间的日期保持字面自然日。
// 不接受无时区时间戳、模糊月日、缺失日或未知语言格式。
export function parseDate(value: unknown, timeZone?: string): CalendarDate | null {
  return createDateParser(timeZone)(value)
}

export function computeMonthlyStats(
  month: MonthKey,
  diaries: readonly DiaryLike[],
  knowledge: readonly KnowledgeLike[],
  options: { timeZone?: string } = {},
): MonthlyStats {
  if (!calendarDate(month.year, month.month, 1)) throw new RangeError('月份必须为有效的整数年份（1–9999）和月份（1–12）')
  const parse = createDateParser(options.timeZone)
  const stats: MonthlyStats = {
    diaryCount: 0, activeDayCount: 0, organizedKnowledgeCount: 0, reviewCount: 0,
    unparsedDiaryCount: 0, unparsedKnowledgeCount: 0, unparsedReviewCount: 0,
    unparsedDates: [],
  }
  const days = new Set<number>()
  const inMonth = (date: CalendarDate) => date.year === month.year && date.month === month.month
  diaries.forEach((entry, index) => {
    const date = parse(entry.createdAt)
    if (!date) {
      stats.unparsedDiaryCount++
      stats.unparsedDates.push({ source: 'diary', index, value: entry.createdAt })
    } else if (inMonth(date)) {
      stats.diaryCount++
      days.add(date.day)
    }
  })
  knowledge.forEach((entry, index) => {
    const date = parse(entry.createdAt)
    if (!date) {
      stats.unparsedKnowledgeCount++
      stats.unparsedDates.push({ source: 'knowledge', index, value: entry.createdAt })
    } else if (inMonth(date)) {
      // 与现有 App 的 stage !== 'inbox' 口径一致，兼容没有 stage 的旧知识。
      if (entry.stage !== 'inbox') stats.organizedKnowledgeCount++
      // 记录天数包括日记及所有知识记录（含收集箱），不包括复习动作。
      days.add(date.day)
    }
    // 复习月份不依赖知识的创建月份或当前阶段，也不依赖排期或 repetitions。
    entry.reviewHistory?.forEach((review, reviewIndex) => {
      const reviewed = parse(review.reviewedAt)
      if (!reviewed) {
        stats.unparsedReviewCount++
        stats.unparsedDates.push({ source: 'review', index, reviewIndex, value: review.reviewedAt })
      } else if (inMonth(reviewed)) stats.reviewCount++
    })
  })
  stats.activeDayCount = days.size
  return stats
}
