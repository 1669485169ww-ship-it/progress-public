import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Knowledge, KnowledgeKind, Subject } from './model'
import { masteryOf, kindOf, relativeDay, SUBJECT_CLASS, SUBJECT_ICON, SUBJECTS, subjectOf } from './model'
import { renderRichText, searchableText, splitAnswerExplanation } from './richText'

type Tab = 'all' | 'inbox' | 'organized'

interface LibraryPageProps {
  knowledge: Knowledge[]
  onOpen: (item: Knowledge) => void
  onCapture: () => void
  onImportWords: () => void
  onBulkUpdate: (ids: string[], patch: { category?: string; kind?: KnowledgeKind }) => void
  onBulkDelete: (ids: string[]) => void
}

const TABS: { id: Tab; name: string }[] = [
  { id: 'all', name: '全部' },
  { id: 'inbox', name: '待整理' },
  { id: 'organized', name: '已整理' },
]

export default function LibraryPage({ knowledge, onOpen, onCapture, onImportWords, onBulkUpdate, onBulkDelete }: LibraryPageProps) {
  const [tab, setTab] = useState<Tab>('all')
  const [subject, setSubject] = useState<Subject | 'all'>('all')
  const [query, setQuery] = useState('')
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [manageOpen, setManageOpen] = useState(false)
  const manageRef = useRef<HTMLDivElement>(null)
  const manageButtonRef = useRef<HTMLButtonElement>(null)

  // 「管理」菜单：点外面或按 Esc 关闭，Esc 后焦点回到按钮。
  useEffect(() => {
    if (!manageOpen) return
    const onPointer = (event: PointerEvent) => {
      if (!manageRef.current?.contains(event.target as Node)) setManageOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setManageOpen(false)
        manageButtonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [manageOpen])

  const togglePick = (id: string) => {
    setPicked(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]))
  }

  const exitSelect = () => {
    setSelecting(false)
    setPicked([])
  }

  const inboxCount = knowledge.filter(item => item.stage === 'inbox').length

  const list = knowledge
    .filter(item => {
      if (tab === 'inbox' && item.stage !== 'inbox') return false
      if (tab === 'organized' && item.stage === 'inbox') return false
      if (subject !== 'all' && subjectOf(item) !== subject) return false
      const haystack = `${item.title} ${searchableText(item.content)} ${item.category} ${item.tags} ${searchableText(item.question)} ${searchableText(item.answer)}`.toLowerCase()
      return haystack.includes(query.trim().toLowerCase())
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())

  return (
    <>
      <header className="v2-page-head v2-library-head">
        <div className="v2-library-title">
          <h1>知识库</h1>
          <p>
            {knowledge.length} 条记录 · {inboxCount} 条待整理
            <span className="v2-library-motto"> · 用自己的话讲得出来，才算真的学会。</span>
          </p>
        </div>
        <div className="v2-page-actions v2-library-actions">
          {selecting ? (
            <button type="button" className="v2-btn v2-btn-light" onClick={exitSelect}>
              取消选择
            </button>
          ) : (
            <div className="v2-manage" ref={manageRef}>
              <button
                type="button"
                ref={manageButtonRef}
                className="v2-btn v2-btn-light"
                aria-haspopup="menu"
                aria-expanded={manageOpen}
                onClick={() => setManageOpen(open => !open)}
              >
                管理 <span aria-hidden="true">▾</span>
              </button>
              {manageOpen && (
                <div className="v2-manage-menu" role="menu">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setManageOpen(false)
                      setSelecting(true)
                    }}
                  >
                    选择多条
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setManageOpen(false)
                      onImportWords()
                    }}
                  >
                    批量导入单词
                  </button>
                </div>
              )}
            </div>
          )}
          <button type="button" className="v2-btn v2-btn-dark" onClick={onCapture}>
            ＋ 记录
          </button>
        </div>
      </header>

      <div className="v2-toolbar v2-library-toolbar">
        <div className="v2-search">
          <span style={{ color: 'var(--ink-3)', fontSize: 13 }}>⌕</span>
          <input
            value={query}
            onChange={event => setQuery(event.target.value)}
            placeholder="搜索标题、正文、要点……"
            aria-label="搜索知识库"
          />
        </div>

        <div className="v2-library-filters">
          <div className="v2-tabs">
            {TABS.map(item => (
              <button
                key={item.id}
                type="button"
                className={`v2-tab ${tab === item.id ? 'is-active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                {item.name}
                {item.id === 'inbox' && inboxCount > 0 ? ` ${inboxCount}` : ''}
              </button>
            ))}
          </div>
          <label className="v2-subject-select">
            <span className="v2-visually-hidden">科目筛选</span>
            <select value={subject} onChange={event => setSubject(event.target.value as Subject | 'all')}>
              <option value="all">全部科目</option>
              {SUBJECTS.map(item => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {list.length === 0 ? (
        <div className="v2-empty">
          <div className="v2-empty-icon">{query ? '🔍' : '🗂️'}</div>
          <h3>{query ? '没有找到相关内容' : '还没有笔记卡片'}</h3>
          <p>
            {query
              ? '换个关键词试试，或者切换到「全部」。'
              : '创建你的第一条记录，开始积累。学完一个点就记一条，比攒一堆资料有用。'}
          </p>
          {!query && (
            <button type="button" className="v2-btn v2-btn-dark" onClick={onCapture}>
              创建第一条记录
            </button>
          )}
        </div>
      ) : (
        <div className="v2-grid">
          {list.map(item => {
            const itemSubject = subjectOf(item)
            const mastery = masteryOf(item)
            return (
              <button
                key={item.id}
                type="button"
                className={`v2-kcard ${selecting && picked.includes(item.id) ? 'is-picked' : ''}`}
                onClick={() => (selecting ? togglePick(item.id) : onOpen(item))}
              >
                {selecting && (
                  <span className={`v2-pick ${picked.includes(item.id) ? 'is-on' : ''}`}>
                    {picked.includes(item.id) ? '✓' : ''}
                  </span>
                )}
                <div className="v2-kcard-top">
                  <span className={`v2-kcard-icon ${SUBJECT_CLASS[itemSubject]}`}>
                    {SUBJECT_ICON[itemSubject]}
                  </span>
                  <span className="v2-kcard-subject">
                    {itemSubject} · {kindOf(item) === 'memory' ? '记忆' : '理解'}
                  </span>
                  {item.stage === 'inbox' && <span className="v2-badge is-new">待整理</span>}
                  {item.stage !== 'inbox' && mastery >= 60 && <span className="v2-badge is-ok">已掌握</span>}
                </div>

                <h3>{item.title}</h3>
                <p>{renderRichText(splitAnswerExplanation(item).answer || item.content.replace(/\s+/g, ' '), { mode: 'blank' })}</p>

                <div className="v2-kcard-foot">
                  {(item.reviewHistory?.length ?? 0) > 0 ? (
                    <>
                      <span>
                        掌握度 <strong>{mastery}%</strong>
                      </span>
                      <span>{item.reviewHistory?.length ?? 0} 次复习</span>
                    </>
                  ) : (
                    <span>还没复习</span>
                  )}
                  <span style={{ marginLeft: 'auto' }}>{relativeDay(item.createdAt)}</span>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {selecting &&
        createPortal(
          <div className="v2-bulkbar">
            <strong>已选 {picked.length} 条</strong>

          <div className="v2-bulkbar-group">
            <span>科目</span>
            {SUBJECTS.map(item => (
              <button
                key={item}
                type="button"
                className="v2-chip"
                disabled={picked.length === 0}
                onClick={() => onBulkUpdate(picked, { category: item })}
              >
                {item}
              </button>
            ))}
          </div>

          <div className="v2-bulkbar-group">
            <span>类型</span>
            <button
              type="button"
              className="v2-chip"
              disabled={picked.length === 0}
              onClick={() => onBulkUpdate(picked, { kind: 'memory' })}
            >
              记忆类
            </button>
            <button
              type="button"
              className="v2-chip"
              disabled={picked.length === 0}
              onClick={() => onBulkUpdate(picked, { kind: 'understand' })}
            >
              理解类
            </button>
          </div>

          <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
            <button
              type="button"
              className="v2-btn v2-btn-ghost v2-btn-sm"
              disabled={picked.length === 0}
              onClick={() => {
                onBulkDelete(picked)
                exitSelect()
              }}
            >
              删除
            </button>
            <button type="button" className="v2-btn v2-btn-dark v2-btn-sm" onClick={exitSelect}>
              完成
            </button>
          </div>
          </div>,
          document.body,
        )}
    </>
  )
}
