import { useEffect, useMemo, useRef, useState } from 'react'
import type { DiaryEntry, GrowthReview, Knowledge } from './model'
import { generateGrowthReview } from './model'
import { computeMonthlyStats } from '../stats/monthlyStats'
import { buildBook } from './book'
import type { BookEvent } from './book'

interface ProgressPageProps {
  knowledge: Knowledge[]
  diary: DiaryEntry[]
  streak: number
  onImportData: (data: { knowledge: Knowledge[]; diary: DiaryEntry[] }) => void
  /** 点知识卡片跳到详情；可选 */
  onOpenKnowledge?: (id: string) => void
  /** 数据同步状态文字 */
  syncLabel?: string
}

type Filter = 'all' | 'diary' | 'knowledge' | 'milestone'

const REVIEW_KEY = 'progress-growth-review'
const PERIODS: { id: string; label: string }[] = [
  { id: '7', label: '近 7 天' },
  { id: '30', label: '近 30 天' },
  { id: '90', label: '近 90 天' },
  { id: 'all', label: '全部' },
]
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六']

function loadReview(): GrowthReview | null {
  try {
    const saved = JSON.parse(localStorage.getItem(REVIEW_KEY) || 'null')
    return saved && typeof saved === 'object' && typeof saved.overview === 'string' ? (saved as GrowthReview) : null
  } catch {
    return null
  }
}

function matches(event: BookEvent, filter: Filter) {
  if (filter === 'all') return true
  return event.kind === filter
}

export default function ProgressPage({ knowledge, diary, streak, onImportData, onOpenKnowledge, syncLabel }: ProgressPageProps) {
  const [monthShift, setMonthShift] = useState(0)
  const [filter, setFilter] = useState<Filter>('all')
  const [period, setPeriod] = useState('30')
  const [review, setReview] = useState<GrowthReview | null>(loadReview)
  const [reviewLoading, setReviewLoading] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (review) localStorage.setItem(REVIEW_KEY, JSON.stringify(review))
  }, [review])

  const month = useMemo(() => {
    const date = new Date()
    date.setDate(1)
    date.setMonth(date.getMonth() + monthShift)
    return { year: date.getFullYear(), month: date.getMonth() + 1 }
  }, [monthShift])

  const stats = useMemo(() => computeMonthlyStats(month, diary, knowledge), [month, diary, knowledge])
  const book = useMemo(() => buildBook(knowledge, diary), [knowledge, diary])

  const monthDays = book.timeline
    .filter(day => day.date.year === month.year && day.date.month === month.month)
    .map(day => ({ ...day, events: day.events.filter(event => matches(event, filter)) }))
    .filter(day => day.events.length > 0)

  const runReview = async () => {
    if (reviewLoading) return
    setReviewLoading(true)
    setReviewError('')
    try {
      const result = await generateGrowthReview({
        diary,
        knowledge,
        period,
        milestones: book.reached.map(m => `${m.reachedOn} ${m.title}`),
      })
      setReview(result)
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : '成长回顾失败，请稍后再试。')
    } finally {
      setReviewLoading(false)
    }
  }

  const handleExport = () => {
    const payload = { version: 1, exportedAt: new Date().toISOString(), knowledge, diary }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `进步书-${new Date().toISOString().slice(0, 10)}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const handleFile = async (file: File) => {
    try {
      const text = await file.text()
      const data = JSON.parse(text) as { knowledge?: unknown; diary?: unknown }
      const importedKnowledge = Array.isArray(data.knowledge) ? (data.knowledge as Knowledge[]) : []
      const importedDiary = Array.isArray(data.diary) ? (data.diary as DiaryEntry[]) : []
      if (!importedKnowledge.length && !importedDiary.length) throw new Error('文件里没有可导入的卡片或心事')
      const ok = window.confirm(
        `将导入 ${importedKnowledge.length} 条知识、${importedDiary.length} 条心事。\n同 ID 的记录会跳过，不会覆盖现有内容。继续吗？`,
      )
      if (!ok) return
      onImportData({ knowledge: importedKnowledge, diary: importedDiary })
    } catch (err) {
      window.alert(`导入失败：${err instanceof Error ? err.message : '文件格式不正确'}`)
    }
  }

  // 上一版知识库备份（App 每次保存前写入 progress-knowledge-backup）
  const readBackup = (): Knowledge[] => {
    try {
      const parsed: unknown = JSON.parse(localStorage.getItem('progress-knowledge-backup') || '[]')
      return Array.isArray(parsed) ? (parsed as Knowledge[]) : []
    } catch {
      return []
    }
  }
  const backupCount = readBackup().length

  const handleRestoreBackup = () => {
    const items = readBackup()
    if (!items.length) {
      window.alert('没有找到可恢复的备份')
      return
    }
    const ok = window.confirm(`备份里有 ${items.length} 条知识。\n只会补回现在没有的记录，已有的不会被覆盖。继续吗？`)
    if (!ok) return
    onImportData({ knowledge: items, diary: [] })
  }

  const reviewSections: { title: string; items: string[] }[] = review
    ? [
        { title: '想法上的变化', items: review.mindsetChanges },
        { title: '知识上的积累', items: review.knowledgeGrowth },
        { title: '反复出现的主题', items: review.recurringPatterns },
        { title: '下一步', items: review.suggestions },
      ].filter(section => section.items.length > 0)
    : []

  return (
    <>
      <header className="v2-page-head">
        <div>
          <h1>进步书</h1>
          <p>心事、学到的、走过的坎，都写在同一本书里。{syncLabel ? ` · ${syncLabel}` : ''}</p>
        </div>
        <div className="v2-page-actions">
          <button type="button" className="v2-btn v2-btn-light" onClick={handleExport}>
            导出备份
          </button>
          {backupCount > 0 && (
            <button type="button" className="v2-btn v2-btn-light" onClick={handleRestoreBackup}>
              恢复上次备份
            </button>
          )}
          <button type="button" className="v2-btn v2-btn-dark" onClick={() => fileRef.current?.click()}>
            导入
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={event => {
              const file = event.target.files?.[0]
              if (file) void handleFile(file)
              event.target.value = ''
            }}
          />
        </div>
      </header>

      <div className="v2-stat-grid">
        <div className="v2-stat-card">
          <span>连续记录</span>
          <strong>{streak} 天</strong>
          <small>最长 {book.longestStreak} 天</small>
        </div>
        <div className="v2-stat-card">
          <span>里程碑</span>
          <strong>
            {book.reached.length}
            <small className="bk-of"> / {book.milestones.length}</small>
          </strong>
          <small>{book.reached[0] ? `最近：${book.reached[0].title}` : '写下第一条就会点亮'}</small>
        </div>
        <div className="v2-stat-card">
          <span>心事</span>
          <strong>{diary.length}</strong>
          <small>写下来就够的那些</small>
        </div>
        <div className="v2-stat-card">
          <span>知识卡片</span>
          <strong>{knowledge.filter(item => item.stage !== 'inbox').length}</strong>
          <small>整理成卡片的条数</small>
        </div>
      </div>

      <div className="v2-progress-columns">
        <section className="v2-card v2-card-pad bk-review">
          <div className="v2-card-title">
            <h2>AI 成长回顾</h2>
            <span>{review ? `上次生成于 ${new Date(review.generatedAt).toLocaleDateString('zh-CN')}` : '只读你自己的记录'}</span>
          </div>
          <div className="bk-review-bar">
            <div className="v2-seg">
              {PERIODS.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className={period === item.id ? 'is-active' : ''}
                  onClick={() => setPeriod(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <button type="button" className="v2-btn v2-btn-dark v2-btn-sm" onClick={() => void runReview()} disabled={reviewLoading}>
              {reviewLoading ? '正在回顾…' : review ? '重新回顾' : '生成回顾'}
            </button>
          </div>
          {reviewError && <div className="v2-error">{reviewError}</div>}
          {review ? (
            <div className="bk-review-body">
              <p className="bk-overview">{review.overview}</p>
              {reviewSections.map(section => (
                <div className="bk-review-section" key={section.title}>
                  <h3>{section.title}</h3>
                  <ul>
                    {section.items.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                </div>
              ))}
              {review.evidence.length > 0 && (
                <details className="v2-details">
                  <summary>依据（{review.evidence.length} 条记录）</summary>
                  <ul className="bk-evidence">
                    {review.evidence.map((row, index) => (
                      <li key={index}>
                        <span>{row.date} · {row.source}</span>
                        <strong>{row.title}</strong>
                        <p>{row.insight}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ) : (
            !reviewError && (
              <p className="v2-hint" style={{ margin: 0 }}>
                选一个时间范围，AI 会读这段时间的心事和知识卡片，找出你的变化和下一步。
              </p>
            )
          )}
        </section>

        <section className="v2-card v2-card-pad">
          <div className="v2-card-title">
            <h2>下一个里程碑</h2>
            <span>自动点亮</span>
          </div>
          {book.upcoming.length === 0 ? (
            <p className="v2-hint" style={{ margin: 0 }}>全部点亮了，了不起。</p>
          ) : (
            <div className="bk-goals">
              {book.upcoming.map(m => (
                <div className="bk-goal" key={m.id}>
                  <div className="bk-goal-head">
                    <span className="bk-goal-group">{m.group}</span>
                    <strong>{m.title}</strong>
                    <span className="bk-goal-num">
                      {Math.min(m.current, m.target)} / {m.target}
                    </span>
                  </div>
                  <div className="bk-bar">
                    <span style={{ width: `${Math.min(100, (m.current / m.target) * 100)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <div className="bk-timeline-head">
        <div className="v2-month-bar">
          <button type="button" className="v2-icon-btn" onClick={() => setMonthShift(value => value - 1)} aria-label="上个月">
            ‹
          </button>
          <span>
            {month.year} 年 {month.month} 月
          </span>
          <button
            type="button"
            className="v2-icon-btn"
            onClick={() => setMonthShift(value => Math.min(0, value + 1))}
            aria-label="下个月"
            disabled={monthShift >= 0}
          >
            ›
          </button>
        </div>
        <div className="v2-seg">
          {([
            ['all', '全部'],
            ['diary', '心事'],
            ['knowledge', '知识'],
            ['milestone', '里程碑'],
          ] as [Filter, string][]).map(([id, label]) => (
            <button key={id} type="button" className={filter === id ? 'is-active' : ''} onClick={() => setFilter(id)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <p className="bk-month-summary">
        这个月有 {stats.activeDayCount} 天留下痕迹，写了 {stats.diaryCount} 条心事，新增 {stats.organizedKnowledgeCount} 张卡片，复习 {stats.reviewCount} 次。
      </p>

      {monthDays.length === 0 ? (
        <div className="v2-card v2-card-pad">
          <p className="v2-hint" style={{ margin: 0 }}>这个月还没有这类记录。</p>
        </div>
      ) : (
        <ol className="bk-timeline">
          {monthDays.map(day => {
            const weekday = WEEKDAY[new Date(day.date.year, day.date.month - 1, day.date.day).getDay()]
            return (
              <li className="bk-day" key={day.key}>
                <div className="bk-day-date">
                  <strong>{day.date.day}</strong>
                  <span>周{weekday}</span>
                </div>
                <div className="bk-day-events">
                  {day.events.map((event, index) => {
                    if (event.kind === 'milestone') {
                      return (
                        <div className="bk-event is-milestone" key={`m-${event.milestone.id}`}>
                          <span className="bk-event-tag">里程碑 · {event.milestone.level}</span>
                          <strong>{event.milestone.title}</strong>
                        </div>
                      )
                    }
                    if (event.kind === 'review') {
                      return (
                        <div className="bk-event is-review" key={`r-${index}`}>
                          <span className="bk-event-tag">复习</span>
                          <span>主动回忆了 {event.count} 次</span>
                        </div>
                      )
                    }
                    if (event.kind === 'diary') {
                      return (
                        <div className="bk-event is-diary" key={event.id}>
                          <span className="bk-event-tag">心事</span>
                          <strong>{event.title}</strong>
                          {event.text && <p>{event.text}</p>}
                        </div>
                      )
                    }
                    return (
                      <button
                        type="button"
                        className="bk-event is-knowledge"
                        key={event.id}
                        onClick={() => onOpenKnowledge?.(event.id)}
                        disabled={!onOpenKnowledge}
                      >
                        <span className="bk-event-tag">知识{event.subject ? ` · ${event.subject}` : ''}</span>
                        <strong>{event.title}</strong>
                        {event.text && <p>{event.text}</p>}
                      </button>
                    )
                  })}
                </div>
              </li>
            )
          })}
        </ol>
      )}

      {stats.unparsedDates.length > 0 && (
        <p className="v2-hint" style={{ marginTop: 16 }}>
          有 {stats.unparsedDates.length} 条旧记录的日期格式认不出来，没有放进时间线（不影响卡片本身）。
        </p>
      )}
    </>
  )
}
