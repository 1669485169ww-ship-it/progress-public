import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Knowledge, KnowledgeKind, WordExampleFields } from './model'
import { generateWordExample, highlightWord, kindOf, masteryOf, relativeDay, speakEnglish, speakWord, splitWordExample, SUBJECT_CLASS, SUBJECT_ICON, subjectOf, wordOfCard } from './model'
import { renderRichText, splitAnswerExplanation, wrapClozeSelection } from './richText'
import { recentLabs } from './labs'

export interface CardPatch {
  title: string
  question: string
  answer: string
  points: string
  pitfalls: string
}

interface DetailPageProps {
  item: Knowledge
  onBack: () => void
  onReview: () => void
  onDelete: () => void
  onChangeKind: (kind: KnowledgeKind) => void
  onSave: (patch: CardPatch) => void
  onSaveWordExample?: (item: Knowledge, fields: WordExampleFields) => void
  /** 信息安全卡片：打开「今日小实验」 */
  onStartLab?: () => void
  /** 卡片下方的附加区域（AI 学习助手） */
  children?: ReactNode
}

function whenLabel(value?: string) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function toDraft(item: Knowledge): CardPatch {
  return {
    title: item.title,
    question: item.question,
    answer: item.answer,
    points: item.details?.points ?? '',
    pitfalls: item.details?.pitfalls ?? '',
  }
}

export default function DetailPage({ item, onBack, onReview, onDelete, onChangeKind, onSave, onSaveWordExample, onStartLab, children }: DetailPageProps) {
  const [showAnswer, setShowAnswer] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<CardPatch>(() => toDraft(item))
  const [wordExample, setWordExample] = useState<WordExampleFields | null>(null)
  const [exampleLoading, setExampleLoading] = useState(false)
  const [exampleError, setExampleError] = useState('')
  const questionRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    setDraft(toDraft(item))
    setEditing(false)
    setShowAnswer(false)
    setWordExample(null)
    setExampleError('')
  }, [item.id])

  const word = wordOfCard(item)
  const makeWordExample = async () => {
    if (!word || exampleLoading) return
    setExampleLoading(true)
    setExampleError('')
    try {
      const fields = await generateWordExample(word, parts.answer)
      setWordExample(fields)
      onSaveWordExample?.(item, fields)
    } catch (err) {
      setExampleError(err instanceof Error ? err.message : 'AI 暂时不可用，请稍后再试。')
    } finally {
      setExampleLoading(false)
    }
  }

  const subject = subjectOf(item)
  const kind = kindOf(item)
  const mastery = masteryOf(item)
  const reviews = item.reviewHistory?.length ?? 0

  const pointList = (item.details?.points ?? '')
    .split(/\r?\n|；|;/)
    .map(line => line.replace(/^[-•·]\s*/, '').trim())
    .filter(Boolean)

  const parts = splitAnswerExplanation(item)
  const pitfalls = item.details?.pitfalls?.trim() ?? ''

  const rawNote = item.content?.trim() ?? ''
  const hasRawNote = Boolean(rawNote) && rawNote !== item.answer.trim()

  const wrapQuestion = () => {
    const element = questionRef.current
    if (!element) return
    const next = wrapClozeSelection(
      draft.question,
      element.selectionStart ?? draft.question.length,
      element.selectionEnd ?? draft.question.length,
    )
    setDraft({ ...draft, question: next.text })
    window.requestAnimationFrame(() => {
      element.focus()
      element.setSelectionRange(next.selectionStart, next.selectionEnd)
    })
  }

  const save = () => {
    if (!draft.title.trim()) {
      window.alert('标题不能为空')
      return
    }
    onSave({
      title: draft.title.trim(),
      question: draft.question.trim(),
      answer: draft.answer.trim(),
      points: draft.points.trim(),
      pitfalls: draft.pitfalls.trim(),
    })
    setEditing(false)
  }

  return (
    <div className="v2-detail">
      <button type="button" className="v2-back" onClick={onBack}>
        ← 知识库
      </button>

      <article className="v2-card v2-detail-card">
        <header className="v2-detail-head">
          <div className="v2-detail-tags">
            <span className={`v2-kcard-icon ${SUBJECT_CLASS[subject]}`}>{SUBJECT_ICON[subject]}</span>
            <span className="v2-kcard-subject">{subject}</span>
            <span className="v2-badge">{kind === 'memory' ? '记忆类' : '理解类'}</span>
            {item.stage === 'inbox' && <span className="v2-badge is-new">待整理</span>}
            {mastery >= 60 && <span className="v2-badge is-ok">已掌握</span>}
          </div>

          {editing ? (
            <input
              className="v2-title-input"
              value={draft.title}
              onChange={event => setDraft({ ...draft, title: event.target.value })}
              placeholder="标题"
            />
          ) : (
            <h1>{item.title}</h1>
          )}

          <p className="v2-detail-meta">
            记录于 {relativeDay(item.createdAt) || '—'}
            <i>·</i>
            {reviews > 0 ? <>掌握度 {mastery}%<i>·</i>复习 {reviews} 次</> : '还没复习'}
            {(subject === '信息安全' || (item.labs?.length ?? 0) > 0) && (
              <>
                <i>·</i>
                已动手 {item.labs?.length ?? 0} 次
              </>
            )}
            {item.nextReviewAt && (
              <>
                <i>·</i>
                下次 {whenLabel(item.nextReviewAt)}
              </>
            )}
          </p>
        </header>

        {editing ? (
          <div className="v2-fields" style={{ marginTop: 22 }}>
            <div className="v2-field">
              <label>一句话解释</label>
              <input
                value={draft.answer}
                onChange={event => setDraft({ ...draft, answer: event.target.value })}
                placeholder="用你自己的话说，不超过 40 字"
              />
            </div>

            <div className="v2-field">
              <div className="v2-field-head">
                <label>回忆问题</label>
                <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={wrapQuestion}>
                  填空
                </button>
              </div>
              <input
                ref={questionRef}
                value={draft.question}
                onChange={event => setDraft({ ...draft, question: event.target.value })}
                placeholder="不看答案，先自己回答的问题"
              />
            </div>

            <div className="v2-field">
              <label>要点</label>
              <textarea
                value={draft.points}
                onChange={event => setDraft({ ...draft, points: event.target.value })}
                placeholder={'每行一条，或者用分号隔开'}
              />
            </div>

            <div className="v2-field">
              <label>易错处</label>
              <textarea
                value={draft.pitfalls}
                onChange={event => setDraft({ ...draft, pitfalls: event.target.value })}
                placeholder="最容易记混的一点"
              />
            </div>

            <div className="v2-actions">
              <button type="button" className="v2-btn v2-btn-ghost" onClick={() => { setDraft(toDraft(item)); setEditing(false) }}>
                取消
              </button>
              <button type="button" className="v2-btn v2-btn-dark" onClick={save}>
                保存修改
              </button>
            </div>
          </div>
        ) : (
          <>
            {parts.answer && <p className="v2-lead">{renderRichText(parts.answer, { mode: 'reveal' })}</p>}
            {parts.explanation && (
              <details className="v2-details"><summary>解析</summary><p className="v2-prose">{renderRichText(parts.explanation, { mode: 'reveal' })}</p></details>
            )}

            {pointList.length > 0 && (
              <section className="v2-detail-section">
                <h2>要点</h2>
                {pointList.length > 1 ? (
                  <ul className="v2-bullets">
                    {pointList.map((line, index) => (
                      <li key={index}>{renderRichText(line, { mode: 'reveal' })}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="v2-prose">{renderRichText(pointList[0], { mode: 'reveal' })}</p>
                )}
              </section>
            )}

            {pitfalls && (
              <section className="v2-detail-section">
                <h2>易错处</h2>
                <p className="v2-prose">{renderRichText(pitfalls, { mode: 'reveal' })}</p>
              </section>
            )}

            {word && !editing && (() => {
        const exampleText = wordExample?.example || item.details?.example || ''
        const phonetic = wordExample?.phonetic || item.details?.phonetic || ''
        const partOfSpeech = wordExample?.partOfSpeech || item.details?.partOfSpeech || ''
        const collocations = wordExample?.collocations || item.details?.collocations || ''
        const mnemonic = wordExample?.mnemonic || item.details?.mnemonic || ''
        const { sentence, translation } = splitWordExample(exampleText)
        return (
          <div className="v2-word-example">
            <button type="button" className="v2-btn v2-btn-light v2-btn-sm" onClick={() => speakWord(word)} aria-label="读单词发音">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5L11 19z" fill="currentColor" stroke="none" /><path d="M14.5 9.5a4 4 0 0 1 0 5" /><path d="M17 7a7.5 7.5 0 0 1 0 10" /></svg>
            </button>
            {(phonetic || partOfSpeech) && (
              <p className="v2-word-meta">{[partOfSpeech, phonetic].filter(Boolean).join(' · ')}</p>
            )}
            {sentence ? (
              <>
                <p className="v2-word-sentence">
                  {highlightWord(sentence, word).map((part, i) => part.hit
                    ? <mark key={i}>{part.text}</mark>
                    : <span key={i}>{part.text}</span>)}
                </p>
                {translation && <p className="v2-word-translation">{translation}</p>}
                <button type="button" className="v2-speak-btn v2-speak-btn-sm" onClick={() => speakEnglish(sentence)} aria-label="读例句" title="读例句">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5L11 19z" fill="currentColor" stroke="none" /><path d="M14.5 9.5a4 4 0 0 1 0 5" /><path d="M17 7a7.5 7.5 0 0 1 0 10" /></svg>
                </button>
                {collocations && <p className="v2-word-collocations">搭配：{collocations}</p>}
                {mnemonic && <p className="v2-word-collocations">记法：{mnemonic}</p>}
              </>
            ) : (
              <>
                <button type="button" className="v2-btn v2-btn-light v2-btn-sm" onClick={makeWordExample} disabled={exampleLoading}>
                  {exampleLoading ? '正在配例句…' : 'AI 配个例句'}
                </button>
                <span className="v2-word-example-hint">生成一次存进卡片，复习翻答案时也能看</span>
                {exampleError && <p className="v2-error">{exampleError}</p>}
              </>
            )}
          </div>
        )
      })()}

      {hasRawNote && (
              <details className="v2-details v2-detail-section">
                <summary>原始笔记</summary>
                <p className="v2-prose" style={{ marginTop: 8 }}>{renderRichText(rawNote, { mode: 'blank' })}</p>
              </details>
            )}

            {item.question && (
              <section className="v2-recall">
                <h2>主动回忆</h2>
                <p className="v2-recall-q">{renderRichText(item.question, { mode: showAnswer ? 'reveal' : 'blank' })}</p>
                {showAnswer ? (
                  <p className="v2-recall-a">{renderRichText(parts.answer || '还没有写答案', { mode: 'reveal' })}</p>
                ) : (
                  <button type="button" className="v2-btn v2-btn-light v2-btn-sm" onClick={() => setShowAnswer(true)}>
                    显示答案
                  </button>
                )}
              </section>
            )}

            {item.notes && item.notes.length > 0 && (
              <details className="v2-details v2-detail-section">
                <summary>复习时的追问（{item.notes.length}）</summary>
                <div className="v2-notes">
                  {[...item.notes]
                    .reverse()
                    .slice(0, 3)
                    .map((note, index) => (
                      <article className="v2-note" key={`${note.at}-${index}`}>
                        <div className="v2-note-head">
                          <span className={`v2-verdict is-${note.verdict}`}>
                            {note.verdict === 'solid' ? '讲清楚了' : note.verdict === 'partial' ? '差一点' : '还不行'}
                          </span>
                          <time>{relativeDay(note.at)}</time>
                        </div>
                        <p className="v2-note-q">{note.followUp}</p>
                        {note.myAnswer && (
                          <p className="v2-note-line">
                            <b>我当时答</b>
                            {note.myAnswer}
                          </p>
                        )}
                        {note.explanation && (
                          <p className="v2-note-line is-answer">
                            <b>讲解</b>
                            {note.explanation}
                          </p>
                        )}
                      </article>
                    ))}
                </div>
              </details>
            )}

            {item.labs && item.labs.length > 0 && (
              <details className="v2-details v2-detail-section">
                <summary>动手实验（{item.labs.length}）</summary>
                <p className="v2-meta">已动手 {item.labs.length} 次</p>
                <div className="v2-notes">
                  {recentLabs(item, 3).map((lab, index) => (
                    <article className="v2-note" key={`${lab.at}-${index}`}>
                      <div className="v2-note-head">
                        <span className="v2-badge">
                          {lab.result === 'done' ? '做出来了' : lab.result === 'stuck' ? '卡住了' : '没做'}
                        </span>
                        <time>{relativeDay(lab.at)}</time>
                      </div>
                      <p className="v2-note-q">{lab.title}</p>
                      {lab.note && <p className="v2-note-line">{lab.note}</p>}
                    </article>
                  ))}
                </div>
              </details>
            )}
          </>
        )}

        <footer className="v2-detail-foot">
          <div className="v2-seg">
            <button type="button" className={kind === 'memory' ? 'is-active' : ''} onClick={() => onChangeKind('memory')}>
              记忆类
            </button>
            <button type="button" className={kind === 'understand' ? 'is-active' : ''} onClick={() => onChangeKind('understand')}>
              理解类
            </button>
          </div>

          <div className="v2-detail-foot-actions">
            {editing ? null : (
              <>
                <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => setEditing(true)}>
                  编辑
                </button>
                <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={onDelete}>
                  删除
                </button>
                {subject === '信息安全' && onStartLab && (
                  <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={onStartLab}>
                    做个小实验
                  </button>
                )}
                {item.question && item.answer && (
                  <button type="button" className="v2-btn v2-btn-dark" onClick={onReview}>
                    去复习 →
                  </button>
                )}
              </>
            )}
          </div>
        </footer>
      </article>
      {children}
    </div>
  )
}
