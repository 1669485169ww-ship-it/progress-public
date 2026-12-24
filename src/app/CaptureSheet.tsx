import { useEffect, useRef, useState } from 'react'
import type { KnowledgeKind, StructuredCard, Subject } from './model'
import { KINDS, structureNote, SUBJECTS } from './model'
import { clearDraft, readDraft, saveDraft } from './localUi'
import { wrapClozeSelection } from './richText'

interface CaptureSheetProps {
  open: boolean
  initialTab: 'knowledge' | 'heart'
  onClose: () => void
  onSaveKnowledge: (card: StructuredCard, raw: string) => void
  onSaveHeart: (content: string) => void
  /** AI 失败时的兜底：原样存进待整理，绝不丢内容 */
  onSaveRaw: (text: string) => void
  /** 从「今日」带过来的草稿，打开时直接填好 */
  initialText?: string
}

export default function CaptureSheet({ open, initialTab, onClose, onSaveKnowledge, onSaveHeart, onSaveRaw, initialText = '' }: CaptureSheetProps) {
  const [tab, setTab] = useState<'knowledge' | 'heart'>(initialTab)
  const [knowledgeText, setKnowledgeText] = useState('')
  const [heartText, setHeartText] = useState('')
  const [card, setCard] = useState<StructuredCard | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const rawRef = useRef<HTMLTextAreaElement>(null)
  const questionRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    setTab(initialTab)
    // 今日带入的文字本来就是知识草稿本身；若浏览器存储刚好不可用，
    // 以输入框里的当前文字为准。没有带入文字时恢复上次未保存的知识草稿。
    const knowledge = initialText || readDraft('knowledge')
    setKnowledgeText(knowledge)
    if (initialText) saveDraft('knowledge', initialText)
    setHeartText(readDraft('heart'))
    setCard(null)
    setError('')
    setLoading(false)
  }, [open, initialTab, initialText])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const text = tab === 'knowledge' ? knowledgeText : heartText
  const raw = text.trim()
  const updateText = (value: string) => {
    if (tab === 'knowledge') setKnowledgeText(value)
    else setHeartText(value)
    saveDraft(tab, value)
  }

  const wrapRawSelection = () => {
    const element = rawRef.current
    if (!element) return
    const next = wrapClozeSelection(text, element.selectionStart ?? text.length, element.selectionEnd ?? text.length)
    updateText(next.text)
    window.requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(next.selectionStart, next.selectionEnd)
    })
  }

  const wrapQuestionSelection = () => {
    if (!card) return
    const element = questionRef.current
    if (!element) return
    const next = wrapClozeSelection(
      card.question,
      element.selectionStart ?? card.question.length,
      element.selectionEnd ?? card.question.length,
    )
    setCard({ ...card, question: next.text })
    window.requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(next.selectionStart, next.selectionEnd)
    })
  }

  const handleStructure = async () => {
    if (!raw || loading) return
    setLoading(true)
    setError('')
    try {
      setCard(await structureNote(raw))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 整理失败，请重试。')
    } finally {
      setLoading(false)
    }
  }

  const handleSave = () => {
    if (tab === 'heart') {
      if (!raw) return
      onSaveHeart(raw)
      setHeartText('')
      clearDraft('heart')
      onClose()
      return
    }
    if (card) {
      onSaveKnowledge(card, raw)
      setKnowledgeText('')
      clearDraft('knowledge')
      onClose()
    }
  }

  const canSave = tab === 'heart' ? Boolean(raw) : Boolean(card)

  return (
    <div
      className="v2-overlay"
      role="dialog"
      aria-modal="true"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="v2-sheet">
        <div className="v2-sheet-head">
          <div className="v2-seg">
            <button
              type="button"
              className={tab === 'knowledge' ? 'is-active' : ''}
              onClick={() => {
                setTab('knowledge')
                setCard(null)
                setError('')
              }}
            >
              知识
            </button>
            <button
              type="button"
              className={tab === 'heart' ? 'is-active' : ''}
              onClick={() => {
                setTab('heart')
                setCard(null)
                setError('')
              }}
            >
              心事
            </button>
          </div>
          <button type="button" className="v2-icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        {!card ? (
          <>
            <textarea
              autoFocus
              ref={rawRef}
              value={text}
              onChange={event => updateText(event.target.value)}
              placeholder={
                tab === 'knowledge'
                  ? '把 AI 给你的讲解、书上的段落、自己的理解直接粘进来。\n\n例如：SQL 注入的核心是拼接字符串，用户输入被当成代码执行……'
                  : '想不通的事、突然想明白的事，写下来。'
              }
            />
            {error && (
              <>
                <div className="v2-error">{error}</div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
                  <button
                    type="button"
                    className="v2-btn v2-btn-ghost v2-btn-sm"
                    onClick={() => {
                      onSaveRaw(raw)
                      setKnowledgeText('')
                      clearDraft('knowledge')
                      onClose()
                    }}
                  >
                    先原样存下来（之后可编辑）
                  </button>
                </div>
              </>
            )}
            <div className="v2-sheet-foot">
              <small>
                {tab === 'knowledge' ? 'AI 会把它切成：问题 / 要点 / 易错处 / 一句话解释。' : '只存不评，不进复习。'}
              </small>
              <div>
                {tab === 'knowledge' && (
                  <>
                    <button type="button" className="v2-btn v2-btn-ghost" onClick={wrapRawSelection} disabled={!raw}>
                      填空
                    </button>
                    <button
                      type="button"
                      className="v2-btn v2-btn-light"
                      onClick={handleStructure}
                      disabled={!raw || loading}
                    >
                    {loading ? (
                      <span className="v2-loading">
                        <span className="v2-spinner" style={{ borderColor: 'var(--line-strong)', borderTopColor: 'var(--ink)' }} />
                        整理中…
                      </span>
                    ) : (
                      '用 AI 整理'
                    )}
                    </button>
                  </>
                )}
                {tab === 'heart' && (
                  <button type="button" className="v2-btn v2-btn-dark" onClick={handleSave} disabled={!raw}>
                    收下这条
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="v2-fields">
              <div className="v2-field">
                <label>标题</label>
                <input
                  value={card.title}
                  onChange={event => setCard({ ...card, title: event.target.value })}
                  placeholder="一句话说清这是什么"
                />
              </div>

              <div className="v2-field">
                <label>科目</label>
                <div className="v2-chip-row">
                  {SUBJECTS.map(item => (
                    <button
                      key={item}
                      type="button"
                      className={`v2-chip ${card.subject === item ? 'is-active' : ''}`}
                      onClick={() => setCard({ ...card, subject: item as Subject })}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>

              <div className="v2-field">
                <label>类型（决定以后怎么复习）</label>
                <div className="v2-chip-row">
                  {KINDS.map(item => (
                    <button
                      key={item.id}
                      type="button"
                      className={`v2-chip ${card.kind === item.id ? 'is-active' : ''}`}
                      onClick={() => setCard({ ...card, kind: item.id as KnowledgeKind })}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <p style={{ margin: '7px 0 0', fontSize: 12, lineHeight: 1.6, color: 'var(--ink-3)' }}>
                  {KINDS.find(item => item.id === card.kind)?.hint}
                </p>
              </div>

              <div className="v2-field">
                <div className="v2-field-head">
                  <label>问题（不看答案，先自己回答）</label>
                  <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={wrapQuestionSelection}>
                    填空
                  </button>
                </div>
                <input
                  ref={questionRef}
                  value={card.question}
                  onChange={event => setCard({ ...card, question: event.target.value })}
                />
              </div>

              <div className="v2-field">
                <label>一句话解释</label>
                <input
                  value={card.answer}
                  onChange={event => setCard({ ...card, answer: event.target.value })}
                  placeholder="用你自己的话说，不超过 40 字"
                />
              </div>

              <div className="v2-field">
                <label>要点</label>
                <textarea
                  value={card.points}
                  onChange={event => setCard({ ...card, points: event.target.value })}
                  placeholder={'- 第一条\n- 第二条'}
                />
              </div>

              <div className="v2-field">
                <label>易错处</label>
                <textarea
                  value={card.pitfalls}
                  onChange={event => setCard({ ...card, pitfalls: event.target.value })}
                  placeholder="最容易记混的一点"
                />
              </div>
            </div>

            <div className="v2-sheet-foot">
              <small>原文会一起保存，之后可以随时改。</small>
              <div>
                <button type="button" className="v2-btn v2-btn-ghost" onClick={() => setCard(null)}>
                  ← 返回
                </button>
                <button type="button" className="v2-btn v2-btn-dark" onClick={handleSave} disabled={!canSave}>
                  存进知识库
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
