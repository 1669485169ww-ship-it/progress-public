import { useState } from 'react'
import type { DiaryEntry } from './model'
import { relativeDay, toDate } from './model'
import { diaryTitleIsRedundant } from './diaryTitles'

interface HeartPageProps {
  diary: DiaryEntry[]
  onWrite: () => void
}

export default function HeartPage({ diary, onWrite }: HeartPageProps) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})

  const sorted = [...diary].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  const now = new Date()
  const thisMonth = sorted.filter(entry => {
    const date = toDate(entry.createdAt)
    return Boolean(date && date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth())
  }).length

  const streak = (() => {
    const days = new Set(sorted.map(entry => toDate(entry.createdAt)?.toDateString()).filter(Boolean))
    let count = 0
    const cursor = new Date()
    if (!days.has(cursor.toDateString())) cursor.setDate(cursor.getDate() - 1)
    while (days.has(cursor.toDateString())) {
      count += 1
      cursor.setDate(cursor.getDate() - 1)
    }
    return count
  })()

  return (
    <>
      <header className="v2-page-head">
        <div>
          <h1>心事</h1>
          <p>跟学习无关的那些。写下来就行，不打分、不排期、不提醒。</p>
        </div>
        <div className="v2-page-actions">
          <button type="button" className="v2-btn v2-btn-dark" onClick={onWrite}>
            ＋ 写一条
          </button>
        </div>
      </header>

      <div className="v2-heart-wrap">
        <div className="v2-heart-list">
          {sorted.length === 0 ? (
            <div className="v2-card v2-empty">
              <div className="v2-empty-icon">🫧</div>
              <h3>这里还空着</h3>
              <p>想不通的事、突然想明白的事，都可以放进来。没人会给你打分。</p>
              <button type="button" className="v2-btn v2-btn-light" onClick={onWrite}>
                写下第一条
              </button>
            </div>
          ) : (
            sorted.map(entry => {
              const isOpen = expanded[entry.id] ?? false
              const long = entry.content.length > 160
              return (
                <article className="v2-heart-item" key={entry.id}>
                  <time>
                    {relativeDay(entry.createdAt)}
                    {entry.mood ? ` · ${entry.mood}` : ''}
                  </time>
                  {/* 自动截断/兜底标题不和正文重复显示；AI 标题回来或手写标题才显示 */}
                  {entry.title && !diaryTitleIsRedundant(entry) && <h3>{entry.title}</h3>}
                  <p style={long && !isOpen ? { display: '-webkit-box', WebkitLineClamp: 5, WebkitBoxOrient: 'vertical', overflow: 'hidden' } : undefined}>
                    {entry.content}
                  </p>
                  {long && (
                    <button
                      type="button"
                      className="v2-btn v2-btn-ghost v2-btn-sm"
                      style={{ marginTop: 8, paddingLeft: 0 }}
                      onClick={() => setExpanded(prev => ({ ...prev, [entry.id]: !isOpen }))}
                    >
                      {isOpen ? '收起' : '展开'}
                    </button>
                  )}
                </article>
              )
            })
          )}
        </div>

        <aside className="v2-aside">
          <h3>这一年</h3>
          <div className="v2-stat-row">
            <span>总条数</span>
            <strong>{sorted.length}</strong>
          </div>
          <div className="v2-stat-row">
            <span>这个月</span>
            <strong>{thisMonth}</strong>
          </div>
          <div className="v2-stat-row">
            <span>连续</span>
            <strong>{streak} 天</strong>
          </div>
          <hr />
          <p>这里不参与复习，也不进入学习统计。它只是你放东西的地方。</p>
        </aside>
      </div>
    </>
  )
}
