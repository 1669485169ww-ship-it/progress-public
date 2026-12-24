import { useEffect, useMemo, useState } from 'react'
import type { FeynmanCheck, Knowledge, KnowledgeKind, Rating, ReviewNote, WordExampleFields } from './model'
import { checkExplanation, checkFollowUp, blankWordInExample, generateWordExample, highlightWord, kindOf, relativeDay, speakEnglish, speakWord, splitWordExample, subjectOf, wordOfCard } from './model'
import type { DailyReviewLimits, Exam } from './exam'
import { activeExam, buildReviewQueues, examSummary } from './exam'
import { renderRichText, splitAnswerExplanation } from './richText'

interface ReviewPageProps {
  knowledge: Knowledge[]
  dailyLimits?: DailyReviewLimits
  onRate: (item: Knowledge, rating: Rating, note?: ReviewNote) => string | null
  onUndoRate: (token: string) => 'ok' | 'busy' | 'unavailable'
  onOpenLibrary: () => void
  /** AI 配好的例句存回卡片 details，下次直接显示 */
  onSaveWordExample?: (item: Knowledge, fields: WordExampleFields) => void
  /** 答题前是否显示例句（挖空版，不剧透释义） */
  showExampleBeforeAnswer?: boolean
  onToggleShowExampleBeforeAnswer?: (value: boolean) => void
  /** 考试只存本机；有进行中的考试时多一个「考试」标签 */
  exams?: Exam[]
  /** 今日小实验入口；即使复习队列空也要能找到 */
  onStartLab?: () => void
}

type Stage = 'recall' | 'feedback' | 'reveal'
type Lane = KnowledgeKind | 'exam'
const LANE_ORDER: Lane[] = ['memory', 'understand', 'exam']
const LANE_LABEL: Record<Lane, string> = { memory: '记忆', understand: '理解', exam: '考试' }

const RATING_COPY: Record<KnowledgeKind, { id: Rating; label: string; hint: string }[]> = {
  memory: [
    { id: 'again', label: '忘了', hint: '5 分钟后再来' },
    { id: 'hard', label: '想了一下', hint: '明天再问一次' },
    { id: 'good', label: '秒答', hint: '2 天后再问' },
  ],
  understand: [
    { id: 'again', label: '讲不出来', hint: '10 分钟后再来' },
    { id: 'hard', label: '讲得磕巴', hint: '明天再问一次' },
    { id: 'good', label: '讲清楚了', hint: '3 天后再问' },
  ],
}


export default function ReviewPage({ knowledge, dailyLimits, onRate, onUndoRate, onOpenLibrary, onSaveWordExample, showExampleBeforeAnswer = false, onToggleShowExampleBeforeAnswer, exams = [], onStartLab }: ReviewPageProps) {
  const [queues] = useState(() => buildReviewQueues(knowledge, exams, dailyLimits))
  const exam = activeExam(exams)
  const examInfo = exam ? examSummary(knowledge, exam) : null

  const [lane, setLane] = useState<Lane>(() => {
    if (queues.memory.length > 0) return 'memory'
    if (queues.understand.length > 0) return 'understand'
    return 'exam'
  })
  const [pos, setPos] = useState<Record<Lane, number>>({ memory: 0, understand: 0, exam: 0 })
  const [tally, setTally] = useState({ again: 0, hard: 0, good: 0 })

  const [revealed, setRevealed] = useState(false)
  const [stage, setStage] = useState<Stage>('recall')
  const [explanation, setExplanation] = useState('')
  const [check, setCheck] = useState<FeynmanCheck | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [reply, setReply] = useState('')
  const [followLoading, setFollowLoading] = useState(false)
  const [followRound, setFollowRound] = useState(0)
  const [exchange, setExchange] = useState<ReviewNote | null>(null)
  const [undo, setUndo] = useState<{
    token: string
    lane: Lane
    pos: Record<Lane, number>
    tally: { again: number; hard: number; good: number }
    revealed: boolean
    stage: Stage
    explanation: string
    check: FeynmanCheck | null
    error: string
    reply: string
    followRound: number
    exchange: ReviewNote | null
  } | null>(null)
  const [undoMessage, setUndoMessage] = useState('')
  const [wordExamples, setWordExamples] = useState<Record<string, WordExampleFields>>({})
  const [exampleLoading, setExampleLoading] = useState(false)
  const [exampleError, setExampleError] = useState('')

  useEffect(() => {
    if (!undo) return
    const timer = window.setTimeout(() => {
      setUndo(null)
      setUndoMessage('')
    }, 6000)
    return () => window.clearTimeout(timer)
  }, [undo])

  const cancelUndo = () => {
    setUndo(null)
    setUndoMessage('')
  }

  const waiting = useMemo(
    () => knowledge.filter(item => item.question.trim() && item.answer.trim() && new Date(item.nextReviewAt || 0).getTime() > Date.now()).length,
    [knowledge],
  )

  const queue = queues[lane]
  const index = pos[lane]
  const current = queue[index]
  // 考试队列里的卡片仍按它自己的记忆/理解类型来复习
  const mode: KnowledgeKind = lane === 'exam' ? (current ? kindOf(current) : 'memory') : lane
  // 三队列已按 id 互斥（考试卡从普通队列剔除），相加即唯一卡数；用 uniqueTotal 兜底。
  const totalAll = queues.uniqueTotal
  const allDone = LANE_ORDER.every(item => pos[item] >= queues[item].length)

  const resetCard = () => {
    setExampleError('')
    setRevealed(false)
    setStage('recall')
    setExplanation('')
    setCheck(null)
    setError('')
    setLoading(false)
    setReply('')
    setFollowRound(0)
    setFollowLoading(false)
    setExchange(null)
  }

  const submitFollowUp = async () => {
    if (!current || !check || !check.question || !reply.trim()) return
    const askedQuestion = check.question
    const myAnswer = reply.trim()
    setFollowLoading(true)
    setError('')
    try {
      const result = await checkFollowUp({
        question: current.question,
        reference: current.answer,
        points: current.details?.points ?? '',
        pitfalls: current.details?.pitfalls ?? '',
        firstExplanation: explanation,
        followUp: askedQuestion,
        answer: myAnswer,
      })
      setExchange(prev => ({
        at: new Date().toISOString(),
        verdict: result.verdict,
        followUp: askedQuestion,
        myAnswer,
        explanation: result.answer || result.summary,
      }))
      setCheck(result)
      setReply('')
      setFollowRound(value => value + 1)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 暂时不可用，请稍后再试。')
    } finally {
      setFollowLoading(false)
    }
  }

  const advance = () => {
    setPos(prev => ({ ...prev, [lane]: prev[lane] + 1 }))
    resetCard()
  }

  /** 看完答案马上再来一遍：不重新排队，只把当前这张重置回「讲」的阶段。 */
  const retryNow = () => {
    if (mode === 'memory') {
      setRevealed(false)
      return
    }
    setStage('recall')
    setExplanation('')
    setCheck(null)
    setExchange(null)
    setReply('')
    setFollowRound(0)
    setError('')
  }

  const handleRate = (rating: Rating) => {
    if (!current) return
    const note: ReviewNote | undefined = exchange
      ? exchange
      : check?.question && check.answer
        ? {
            at: new Date().toISOString(),
            verdict: check.verdict,
            followUp: check.question,
            myAnswer: '',
            explanation: check.answer,
          }
        : undefined
    const before = {
      lane,
      pos: { ...pos },
      tally: { ...tally },
      revealed,
      stage,
      explanation,
      check,
      error,
      reply,
      followRound,
      exchange,
    }
    const token = onRate(current, rating, note)
    setTally(prev => ({ ...prev, [rating]: prev[rating] + 1 }))
    advance()
    // 连续评分时只保留最近一次，避免旧撤销跳过中间的队列动作。
    setUndo(token ? { token, ...before } : null)
    setUndoMessage('')
  }

  const handleUndo = () => {
    if (!undo) return
    const result = onUndoRate(undo.token)
    if (result === 'busy') {
      setUndoMessage('正在同步，稍等一下再点撤销。')
      return
    }
    if (result !== 'ok') {
      setUndoMessage('这张卡刚被同步或其他操作改过，先不撤销，避免盖掉新内容。')
      return
    }
    setLane(undo.lane)
    setPos(undo.pos)
    setTally(undo.tally)
    setRevealed(undo.revealed)
    setStage(undo.stage)
    setExplanation(undo.explanation)
    setCheck(undo.check)
    setError(undo.error)
    setLoading(false)
    setReply(undo.reply)
    setFollowLoading(false)
    setFollowRound(undo.followRound)
    setExchange(undo.exchange)
    cancelUndo()
  }

  const undoBar = undo ? (
    <div className="v2-undo-bar" role="status">
      <span>{undoMessage || '刚才那张已经记下'}</span>
      <button type="button" onClick={handleUndo}>撤销</button>
    </div>
  ) : null

  // 考试信息与小实验入口统一放在复习页顶部；队列空/复习完也能找到，且不插在卡片中间。
  const reviewTopBar = (examInfo || onStartLab) ? (
    <section className={`v2-review-topbar${examInfo ? '' : ' is-lab-only'}`} aria-label="考试与今日小实验">
      {examInfo ? (
        <details className="v2-review-topbar-exam">
          <summary><b>{exam?.name}</b><span>还有 {examInfo.daysLeft} 天</span></summary>
          <small>今日还剩 {examInfo.quota} 张 · 已达标 {examInfo.met}/{examInfo.total}</small>
        </details>
      ) : null}
      {onStartLab && (
        <button type="button" className="v2-review-topbar-lab" onClick={onStartLab}>
          <span>今日小实验</span><i aria-hidden="true">→</i>
        </button>
      )}
    </section>
  ) : null

  const makeWordExample = async () => {
    if (!current || exampleLoading) return
    const word = wordOfCard(current)
    if (!word) return
    setExampleLoading(true)
    setExampleError('')
    try {
      const fields = await generateWordExample(word, parts.answer)
      setWordExamples(prev => ({ ...prev, [current.id]: fields }))
      onSaveWordExample?.(current, fields)
    } catch (err) {
      setExampleError(err instanceof Error ? err.message : 'AI 暂时不可用，请稍后再试。')
    } finally {
      setExampleLoading(false)
    }
  }

  const askAI = async () => {
    if (!current) return
    if (explanation.trim().length < 8) {
      setError('先用自己的话写两句，再让 AI 挑刺。')
      return
    }
    setLoading(true)
    setError('')
    try {
      const result = await checkExplanation({
        question: current.question,
        explanation,
        reference: current.answer,
        points: current.details?.points ?? '',
        pitfalls: current.details?.pitfalls ?? '',
      })
      setCheck(result)
      setStage('feedback')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI 暂时不可用，请稍后再试。')
    } finally {
      setLoading(false)
    }
  }

  if (totalAll === 0) {
    return (
      <div className="v2-focus">
        {reviewTopBar}
        <div className="v2-empty v2-review-empty" style={{ paddingTop: 40 }}>
          <div className="v2-empty-icon">🌤️</div>
          <h3>{queues.daily.memory.remaining === 0 && queues.daily.understand.remaining === 0 && (queues.daily.memory.done > 0 || queues.daily.understand.done > 0) ? '今天的量做完了' : '今天没有到期的复习'}</h3>
          <p>{queues.daily.memory.done > 0 || queues.daily.understand.done > 0
            ? `今日记忆 ${queues.daily.memory.done}/${queues.daily.memory.limit} · 理解 ${queues.daily.understand.done}/${queues.daily.understand.limit}。刷新不会再补新卡，明天自动换新的一批；想多做一点，去设置里把每日上限调高。`
            : '复习只挑那些已经写下「问题 + 答案」的卡片。去知识库把几条待整理的内容补上，明天它们就会出现在这里。'}</p>
          <button type="button" className="v2-btn v2-btn-dark" onClick={onOpenLibrary}>
            去知识库
          </button>
        </div>
      </div>
    )
  }

  const laneTabs = (
    <div className="v2-seg v2-review-lanes">
      {LANE_ORDER.filter(item => queues[item].length > 0).map(item => (
        <button
          key={item}
          type="button"
          className={lane === item ? 'is-active' : ''}
          onClick={() => {
            cancelUndo()
            setLane(item)
            resetCard()
          }}
        >
          {LANE_LABEL[item]} {Math.max(0, queues[item].length - pos[item])}
        </button>
      ))}
    </div>
  )

  if (allDone) {
    return (
      <div className="v2-focus">
        {reviewTopBar}
        {undoBar}
        <div className="v2-card v2-card-pad v2-card-anim v2-review-done" style={{ textAlign: 'center', padding: '48px 28px' }}>
          <div style={{ fontSize: 40, marginBottom: 10 }}>✅</div>
          <h1 style={{ margin: 0, fontSize: 24, fontWeight: 550, letterSpacing: '-0.02em' }}>这一轮走完了</h1>
          <p style={{ margin: '10px 0 22px', fontSize: 14, color: 'var(--ink-2)' }}>
            顺利 {tally.good} 张 · 有点卡 {tally.hard} 张 · 没想起来 {tally.again} 张
            {waiting > 0 ? ` · 还有 ${waiting} 张在后面排着` : ''}
          </p>
          <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="v2-btn v2-btn-light" onClick={onOpenLibrary}>
              去知识库
            </button>
            <button
              type="button"
              className="v2-btn v2-btn-dark"
              onClick={() => {
                cancelUndo()
                setPos({ memory: 0, understand: 0, exam: 0 })
                setTally({ again: 0, hard: 0, good: 0 })
                resetCard()
              }}
            >
              再来一轮
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (index >= queue.length) {
    const otherLanes = LANE_ORDER.filter(item => item !== lane && queues[item].length > pos[item])
    return (
      <div className="v2-focus">
        {reviewTopBar}
        {undoBar}
        {laneTabs}
        <div className="v2-card v2-card-pad v2-card-anim" style={{ textAlign: 'center', padding: '40px 24px' }}>
          <div style={{ fontSize: 32, marginBottom: 8 }}>🌱</div>
          <h2 style={{ margin: 0, fontSize: 19, fontWeight: 550 }}>
            「{LANE_LABEL[lane]}」这条道走完了
          </h2>
          <p style={{ margin: '8px 0 20px', fontSize: 13.5, color: 'var(--ink-3)' }}>
            {otherLanes.length > 0
              ? `还有 ${otherLanes.map(item => `${Math.max(0, queues[item].length - pos[item])} 张${LANE_LABEL[item]}`).join('、')}`
              : '今天到这里就够了'}
          </p>
          {otherLanes.length > 0 ? (
            <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
              {otherLanes.map(item => (
                <button
                  key={item}
                  type="button"
                  className="v2-btn v2-btn-dark"
                  onClick={() => {
                    cancelUndo()
                    setLane(item)
                    resetCard()
                  }}
                >
                  去{LANE_LABEL[item]}那一条 →
                </button>
              ))}
            </div>
          ) : (
            <button type="button" className="v2-btn v2-btn-light" onClick={onOpenLibrary}>
              去知识库
            </button>
          )}
        </div>
      </div>
    )
  }

  const ratings = RATING_COPY[mode]
  const parts = splitAnswerExplanation(current)
  const questionMode = mode === 'memory'
    ? (revealed ? 'reveal' : 'blank')
    : (stage === 'reveal' ? 'reveal' : 'blank')

  return (
    <div className="v2-focus">
      {reviewTopBar}
      {undoBar}
      <div className="v2-review-controls">
        {laneTabs}
        <div className="v2-review-meta">
          <span>{index + 1} / {queue.length} · {subjectOf(current)}</span>
          <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => { cancelUndo(); advance() }}>跳过</button>
        </div>
      </div>

      <div
        className="v2-review-progress"
        role="progressbar"
        aria-label={`${LANE_LABEL[lane]}复习进度`}
        aria-valuemin={1}
        aria-valuemax={queue.length}
        aria-valuenow={index + 1}
      >
        <span style={{ width: `${((index + 1) / queue.length) * 100}%` }} />
      </div>
      {lane !== 'exam' && (
        <p className="v2-review-daily">今日{LANE_LABEL[lane]} {queues.daily[lane].done + pos[lane]}/{queues.daily[lane].limit}{queues.daily[lane].done + pos[lane] > queues.daily[lane].limit ? ' · 忘了的卡会回来重练' : ''}</p>
      )}

      <div className="v2-card v2-card-pad v2-card-anim v2-review-card" key={`${lane}-${index}`}>
        <div className="v2-question-row">
          <h1 className="v2-question">{renderRichText(current.question, { mode: questionMode })}</h1>
          {mode === 'memory' && wordOfCard(current) && (
            <button type="button" className="v2-speak-btn" onClick={() => speakWord(wordOfCard(current))} aria-label="读单词发音" title="发音">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5L11 19z" fill="currentColor" stroke="none" /><path d="M14.5 9.5a4 4 0 0 1 0 5" /><path d="M17 7a7.5 7.5 0 0 1 0 10" /></svg>
            </button>
          )}
        </div>

        <div className="v2-stagger" key={`${lane}-${stage}-${revealed}`}>

          {mode === 'memory' && !revealed && showExampleBeforeAnswer && wordOfCard(current) && (() => {
            const word = wordOfCard(current)
            const exampleText = wordExamples[current.id]?.example || current.details?.example || ''
            const { sentence } = splitWordExample(exampleText)
            return (
              <div className="v2-word-example">
                {sentence ? (
                  <>
                    <p className="v2-word-sentence">{blankWordInExample(sentence, word)}</p>
                    <button type="button" className="v2-speak-btn v2-speak-btn-sm" onClick={() => speakEnglish(sentence.replace(new RegExp(word, 'gi'), word))} aria-label="读例句" title="读例句">
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M11 5 6.5 9H3v6h3.5L11 19z" fill="currentColor" stroke="none" /><path d="M14.5 9.5a4 4 0 0 1 0 5" /><path d="M17 7a7.5 7.5 0 0 1 0 10" /></svg>
                    </button>
                  </>
                ) : (
                  <>
                    <button type="button" className="v2-btn v2-btn-light v2-btn-sm" onClick={makeWordExample} disabled={exampleLoading}>
                      {exampleLoading ? '正在配例句…' : 'AI 配个例句'}
                    </button>
                    <span className="v2-word-example-hint">生成后答题前只显示挖空版，不剧透释义</span>
                    {exampleError && <p className="v2-error">{exampleError}</p>}
                  </>
                )}
              </div>
            )
          })()}

          {mode === 'memory' && !revealed && (
            <>
              <p className="v2-hint">先在心里答一遍，再翻答案。</p>
              <button type="button" className="v2-btn v2-btn-dark v2-review-primary" onClick={() => setRevealed(true)}>
                看答案
              </button>
            </>
          )}

          {mode === 'memory' && revealed && (
            <>
              <p className="v2-answer-lead">{renderRichText(parts.answer, { mode: 'reveal' })}</p>

              {(() => {
                const word = wordOfCard(current)
                if (!word) return null
                const saved = wordExamples[current.id]
                const exampleText = saved?.example || current.details?.example || ''
                const phonetic = saved?.phonetic || current.details?.phonetic || ''
                const partOfSpeech = saved?.partOfSpeech || current.details?.partOfSpeech || ''
                const collocations = saved?.collocations || current.details?.collocations || ''
                const mnemonic = saved?.mnemonic || current.details?.mnemonic || ''
                const { sentence, translation } = splitWordExample(exampleText)
                return (
                  <div className="v2-word-example">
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
                        <span className="v2-word-example-hint">生成一次存进卡片，以后翻答案直接看</span>
                        {exampleError && <p className="v2-error">{exampleError}</p>}
                      </>
                    )}
                  </div>
                )
              })()}

              {(parts.explanation || current.details?.points) && (
                <details className="v2-details v2-answer-more">
                  <summary>{parts.explanation ? '解析' : '补充'}</summary>
                  {parts.explanation && <p className="v2-prose">{renderRichText(parts.explanation, { mode: 'reveal' })}</p>}
                  {current.details?.points && <p className="v2-prose"><b>补充</b>{renderRichText(current.details.points, { mode: 'reveal' })}</p>}
                </details>
              )}

              <p className="v2-meta">上次复习：{relativeDay(current.lastReviewedAt) || '还没复习过'}</p>

                            <div className="v2-retry">
                <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={retryNow}>
                  再记一次
                </button>
                <span>看完答案马上再想一遍，比隔十分钟更牢</span>
              </div>

              <div className="v2-rate-row">
                {ratings.map(item => (
                  <button key={item.id} type="button" className="v2-rate" onClick={() => handleRate(item.id)}>
                    <strong>{item.label}</strong>
                    <span>{item.hint}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {mode === 'understand' && stage === 'recall' && (
            <>
              <p className="v2-hint">先别看答案。用你自己的话讲一遍，讲不出来的地方就是没学会的地方。</p>
              <textarea
                autoFocus
                className="v2-explain"
                value={explanation}
                onChange={event => setExplanation(event.target.value)}
                placeholder="它是什么 / 为什么这样 / 举个自己的例子……"
              />
              {error && <div className="v2-error">{error}</div>}
              <div className="v2-actions v2-review-actions">
                <button type="button" className="v2-btn v2-btn-ghost" onClick={() => setStage('reveal')}>
                  直接看答案
                </button>
                <button type="button" className="v2-btn v2-btn-dark" onClick={askAI} disabled={loading}>
                  {loading ? (
                    <span className="v2-loading">
                      <span className="v2-spinner" />
                      正在听…
                    </span>
                  ) : (
                    '讲完了，让 AI 挑刺'
                  )}
                </button>
              </div>
            </>
          )}

          {mode === 'understand' && stage === 'feedback' && check && (
            <>
              <div className="v2-verdict-row">
                <span className={`v2-verdict is-${check.verdict}`}>
                  {check.verdict === 'solid' ? '讲清楚了' : check.verdict === 'partial' ? '差一点' : '还不行'}
                </span>
                <span className="v2-verdict-text">{check.summary}</span>
              </div>

              {(check.wrong.length > 0 || check.missed.length > 0) && (
                <ul className="v2-issues">
                  {check.wrong.map((item, i) => (
                    <li className="is-wrong" key={`w${i}`}>
                      <span>✕</span>
                      {item}
                    </li>
                  ))}
                  {check.missed.map((item, i) => (
                    <li className="is-missed" key={`m${i}`}>
                      <span>○</span>
                      {item}
                    </li>
                  ))}
                </ul>
              )}

              {exchange && (
                <div className="v2-explainbox">
                  <h4>刚才那句的讲解</h4>
                  <p>{exchange.explanation}</p>
                </div>
              )}

              {check.question && (
                <div className="v2-followup-box">
                  <p className="v2-followup">
                    <b>追问一句</b>
                    {check.question}
                  </p>

                  {check.answer && (
                    <details className="v2-details" style={{ marginTop: 8 }}>
                      <summary>想不出来？看讲解</summary>
                      <p className="v2-prose" style={{ marginTop: 6 }}>{check.answer}</p>
                    </details>
                  )}

                  {followRound < 2 && (
                    <div className="v2-reply">
                      <textarea
                        value={reply}
                        onChange={event => setReply(event.target.value)}
                        placeholder="直接回答这句追问。答不上来就写「不确定」，也是有用的信息。"
                      />
                      <div className="v2-reply-foot">
                        <span>{followRound === 0 ? '答完 AI 会再判一次' : '还有最后一次机会'}</span>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <button
                            type="button"
                            className="v2-btn v2-btn-ghost v2-btn-sm"
                            onClick={() => setStage('reveal')}
                          >
                            看参考答案
                          </button>
                          <button
                            type="button"
                            className="v2-btn v2-btn-dark v2-btn-sm"
                            onClick={submitFollowUp}
                            disabled={!reply.trim() || followLoading}
                          >
                            {followLoading ? '正在判…' : '回答这句'}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {error && <div className="v2-error">{error}</div>}

              {(!check.question || followRound >= 2) && (
                <div className="v2-actions v2-review-actions">
                  <button type="button" className="v2-btn v2-btn-dark" onClick={() => setStage('reveal')}>
                    看参考答案
                  </button>
                </div>
              )}
            </>
          )}

          {mode === 'understand' && stage === 'reveal' && (
            <>
              <p className="v2-answer-lead">{renderRichText(parts.answer, { mode: 'reveal' })}</p>

              {(parts.explanation || current.details?.points || current.details?.pitfalls) && (
                <details className="v2-details v2-answer-more">
                  <summary>解析 · 要点 · 易错</summary>
                  {parts.explanation && <p className="v2-prose">{renderRichText(parts.explanation, { mode: 'reveal' })}</p>}
                  {current.details?.points && <p className="v2-prose"><b>要点</b>{renderRichText(current.details.points, { mode: 'reveal' })}</p>}
                  {current.details?.pitfalls && <p className="v2-prose"><b>易错</b>{renderRichText(current.details.pitfalls, { mode: 'reveal' })}</p>}
                </details>
              )}

              {explanation.trim() && (
                <details className="v2-details">
                  <summary>看看自己刚才怎么讲的</summary>
                  <p className="v2-meta" style={{ whiteSpace: 'pre-wrap', marginTop: 6 }}>{explanation}</p>
                </details>
              )}

              <p className="v2-meta">上次复习：{relativeDay(current.lastReviewedAt) || '还没复习过'}</p>

                            <div className="v2-retry">
                <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={retryNow}>
                  重新讲一遍
                </button>
                <span>刚看完答案，趁热再讲一次</span>
              </div>

              <div className="v2-rate-row">
                {ratings.map(item => (
                  <button key={item.id} type="button" className="v2-rate" onClick={() => handleRate(item.id)}>
                    <strong>{item.label}</strong>
                    <span>{item.hint}</span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
