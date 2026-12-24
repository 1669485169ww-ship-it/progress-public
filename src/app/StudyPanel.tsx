import { useEffect, useState } from 'react'
import type { Knowledge } from './model'
import { newId } from './model'
import type { ExpandItem, ExplainResult, QuizQuestion, StudyMode, StudySession } from './study'
import {
  checkTeachBack, combineQuizEvaluation, deepDiveKey, explainQuizQuestion, generateStudyImage,
  gradeQuiz, loadSession, quizCardFields, quizFingerprint, runStudy, studyTasks, subscribeStudy, updateSession,
} from './study'

interface StudyPanelProps {
  item: Knowledge
  all: Knowledge[]
  /** 新建一张卡片，并和当前卡片互相关联 */
  onAddCard: (card: Knowledge) => void
  /** 当前卡片和另一张互相关联 */
  onLink: (relatedId: string) => void
  onOpen: (id: string) => void
  /** 待整理的记录：让 AI 整理成正式卡片 */
  onOrganize?: () => Promise<void>
}

const MODES: { id: StudyMode; label: string; hint: string }[] = [
  { id: 'explain', label: '讲明白', hint: '大白话讲一遍，再让你讲回来' },
  { id: 'quiz', label: '练一练', hint: '按卡片类型出题，AI 批改' },
  { id: 'expand', label: '往外拓', hint: '先易后难，推荐接着学什么' },
  { id: 'related', label: '找关联', hint: '在你自己的知识库里找联系' },
]

export default function StudyPanel({ item, all, onAddCard, onLink, onOpen, onOrganize }: StudyPanelProps) {
  const [session, setSession] = useState<StudySession>(() => loadSession(item.id))
  const [, setVersion] = useState(0)
  const [notice, setNotice] = useState('')
  const [saved, setSaved] = useState<Record<string, boolean>>({})
  const [closedDives, setClosedDives] = useState<Record<string, boolean>>({})

  // 会话与任务状态都在组件外：网站内切页卸载本页，AI 照常跑完并写回；回来重新订阅即恢复。
  useEffect(() => {
    setSession(loadSession(item.id))
    setNotice('')
    setSaved({})
    setClosedDives({})
    return subscribeStudy(() => { setSession(loadSession(item.id)); setVersion(v => v + 1) })
  }, [item.id])

  const mode = session.mode ?? 'explain'
  const teachBack = session.teachBackDraft ?? ''
  const loadingSlots = studyTasks.loadingSlots(item.id)
  const loading = loadingSlots[0] ?? null
  const taskErrors = studyTasks.errors(item.id)
  const error = notice || Object.entries(taskErrors).find(([slot]) => !slot.startsWith('deep:'))?.[1] || ''
  const isLoading = (slot: string) => loadingSlots.includes(slot)

  const update = (patch: Partial<StudySession> | ((prev: StudySession) => Partial<StudySession>)) => updateSession(item.id, patch)
  const setMode = (next: StudyMode) => { setNotice(''); update({ mode: next }) }

  /** 跑一个绑定卡片的 AI 任务：同类防重复，旧令牌的结果写不回来，错误留在注册表里等用户回来。 */
  const runTask = (slot: string, work: (isCurrent: () => boolean) => Promise<void>) => {
    const cardId = item.id
    const token = studyTasks.begin(cardId, slot)
    if (token === null) return
    setNotice('')
    void (async () => {
      try {
        await work(() => studyTasks.isCurrent(cardId, slot, token))
        studyTasks.finish(cardId, slot, token)
      } catch (err) {
        studyTasks.finish(cardId, slot, token, err instanceof Error ? err.message : 'AI 暂时不可用，请稍后再试。')
      }
    })()
  }

  const generate = (target: StudyMode) =>
    runTask(target, async isCurrent => {
      const cardId = item.id
      const count = Number.parseInt(session.questionCount, 10) || 5
      const result = await runStudy(target, item, all, count)
      if (!isCurrent()) return
      if (target === 'quiz') studyTasks.invalidate(cardId, slot => slot === 'grade' || slot.startsWith('deep:'))
      if (target === 'explain') studyTasks.invalidate(cardId, slot => slot === 'teachback' || slot === 'image')
      updateSession(cardId, prev => ({
        results: { ...prev.results, [target]: result },
        ...(target === 'quiz' ? { userAnswers: {}, quizEvaluation: null, confused: {}, deepDives: {} } : {}),
        ...(target === 'explain' ? { teachBackHistory: [], imageUrl: '' } : {}),
      }))
    })

  const explain = session.results.explain as ExplainResult | undefined
  const quiz = session.results.quiz?.kind === 'quiz' ? session.results.quiz : undefined
  const expand = session.results.expand?.kind === 'expand' ? session.results.expand : undefined
  const related = session.results.related?.kind === 'related' ? session.results.related : undefined
  const current = session.results[mode]
  const lastFeedback = session.teachBackHistory[session.teachBackHistory.length - 1]?.feedback

  const submitTeachBack = () => {
    if (!explain) return
    const answer = teachBack.trim()
    if (!answer) { setNotice('先试着用自己的话讲一遍，再交给 AI。'); return }
    const cardId = item.id
    const history = session.teachBackHistory
    runTask('teachback', async isCurrent => {
      const feedback = await checkTeachBack({ item, explain, history, answer })
      if (!isCurrent()) return
      updateSession(cardId, prev => ({
        teachBackHistory: [...prev.teachBackHistory, { answer, feedback }],
        teachBackDraft: prev.teachBackDraft.trim() === answer ? '' : prev.teachBackDraft,
      }))
    })
  }

  const submitQuiz = () => {
    if (!quiz) return
    const cardId = item.id
    const questions = quiz.questions
    const answers = session.userAnswers
    const confused = session.confused ?? {}
    const answered = questions.filter(q => (answers[q.id] ?? '').trim())
    runTask('grade', async isCurrent => {
      // 看不懂/没答的题不送批改接口，本地记为未答；其余照常批改。
      const graded = answered.length ? await gradeQuiz(answered, answers) : null
      if (!isCurrent()) return
      updateSession(cardId, prev => {
        const currentQuiz = prev.results.quiz?.kind === 'quiz' ? prev.results.quiz : undefined
        if (!currentQuiz || quizFingerprint(currentQuiz.questions) !== quizFingerprint(questions)) return {}
        return { quizEvaluation: combineQuizEvaluation(questions, answers, confused, graded) }
      })
    })
  }

  const deepDive = (q: QuizQuestion) => {
    if (!quiz) return
    const cardId = item.id
    const questions = quiz.questions
    const key = deepDiveKey(questions, q.id)
    setClosedDives(prev => ({ ...prev, [q.id]: false }))
    if (session.deepDives?.[key]) return // 已缓存，不重复调用
    runTask(`deep:${q.id}`, async isCurrent => {
      const dive = await explainQuizQuestion(item, q)
      if (!isCurrent()) return
      updateSession(cardId, prev => {
        const currentQuiz = prev.results.quiz?.kind === 'quiz' ? prev.results.quiz : undefined
        if (!currentQuiz || quizFingerprint(currentQuiz.questions) !== quizFingerprint(questions)) return {}
        return { deepDives: { ...prev.deepDives, [key]: dive } }
      })
    })
  }

  const makeImage = () => {
    if (!explain) return
    const cardId = item.id
    runTask('image', async isCurrent => {
      const url = await generateStudyImage(item, explain)
      if (isCurrent()) updateSession(cardId, { imageUrl: url })
    })
  }

  const baseCard = (): Knowledge => ({
    id: newId(), title: '', type: item.type, category: item.category, tags: '', content: '',
    question: '', answer: '', details: {}, relatedIds: [item.id], stage: 'organized',
    createdAt: new Date().toISOString(), repetitions: 0, intervalDays: 0, easeFactor: 2,
    nextReviewAt: new Date().toISOString(), reviewHistory: [],
  })

  const saveExpansion = (entry: ExpandItem, index: number) => {
    onAddCard({
      ...baseCard(),
      title: entry.title,
      tags: `AI拓展,${entry.level}`,
      kind: 'understand',
      content: `${entry.content}\n\n和「${item.title}」的联系：${entry.reason}`,
      question: entry.teachBackQuestion || `用自己的话讲清楚：${entry.title}`,
      answer: entry.content,
    })
    setSaved(prev => ({ ...prev, [`e${index}`]: true }))
  }

  const saveQuestion = (q: QuizQuestion, index: number) => {
    onAddCard({
      ...baseCard(),
      title: `${item.title} · 练习 ${index + 1}`,
      tags: 'AI练习',
      kind: item.kind,
      content: `来源卡片：${item.title}\n${q.question}${q.options.length ? `\n${q.options.join('\n')}` : ''}`,
      question: q.options.length ? `${q.question}\n${q.options.join('\n')}` : q.question,
      ...quizCardFields(q),
    })
    setSaved(prev => ({ ...prev, [`q${q.id}`]: true }))
  }

  if (item.stage === 'inbox') {
    return (
      <section className="v2-card v2-card-pad sp">
        <h2 className="sp-title">AI 学习助手</h2>
        <p className="v2-hint" style={{ margin: '0 0 12px' }}>这条还是待整理的记录。让 AI 先把它整理成正式卡片（问题、答案、要点），就能开始学了。</p>
        {onOrganize && (
          <button
            type="button"
            className="v2-btn v2-btn-dark"
            disabled={isLoading('organize')}
            onClick={() => runTask('organize', async () => { await onOrganize() })}
          >
            {isLoading('organize') ? 'AI 整理中…' : 'AI 一键整理，开始学'}
          </button>
        )}
        {error && <div className="v2-error" style={{ marginTop: 12 }}>{error}</div>}
      </section>
    )
  }

  return (
    <section className="v2-card v2-card-pad sp">
      <div className="sp-head">
        <h2 className="sp-title">AI 学习助手</h2>
        <div className="v2-seg">
          {MODES.map(m => (
            <button key={m.id} type="button" className={mode === m.id ? 'is-active' : ''} onClick={() => setMode(m.id)}>
              {m.label}
              {session.results[m.id] && <i className="sp-dot" />}
            </button>
          ))}
        </div>
      </div>

      <div className="sp-bar">
        <span className="v2-hint" style={{ margin: 0 }}>{current ? "" : MODES.find(m => m.id === mode)?.hint}</span>
        <div className="sp-bar-actions">
          {mode === 'quiz' && (
            <label className="sp-count">
              <input
                type="number"
                min={1}
                max={20}
                value={session.questionCount}
                onChange={event => update({ questionCount: event.target.value })}
              />
              道
            </label>
          )}
          <button type="button" className="v2-btn v2-btn-dark v2-btn-sm" disabled={Boolean(loading)} onClick={() => generate(mode)}>
            {isLoading(mode) ? 'AI 思考中…' : current ? '重新生成' : '开始'}
          </button>
        </div>
      </div>

      {error && <div className="v2-error">{error}</div>}

      {/* 讲明白 + 费曼复述 */}
      {mode === 'explain' && explain && (
        <div className="sp-body">
          <p className="v2-lead">{explain.summary}</p>
          {explain.analogy && (
            <div className="sp-block">
              <h3>打个比方</h3>
              <p>{explain.analogy}</p>
            </div>
          )}
          {explain.steps.length > 0 && (
            <div className="sp-block">
              <h3>一步步看</h3>
              <ol className="sp-steps">
                {explain.steps.map((step, i) => (
                  <li key={i}>
                    <strong>{step.title}</strong>
                    <span>{step.content}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <details className="v2-details sp-more">
            <summary>例子 · 易误解 · 示意图</summary>
          {explain.example && (
            <div className="sp-block">
              <h3>举个例子</h3>
              <p>{explain.example}</p>
            </div>
          )}
          {explain.commonMisunderstanding && (
            <div className="sp-block is-warn">
              <h3>最容易误解的地方</h3>
              <p>{explain.commonMisunderstanding}</p>
            </div>
          )}

          <div className="sp-image">
            {session.imageUrl ? (
              <img src={session.imageUrl} alt={`${item.title} 示意图`} />
            ) : (
              <button type="button" className="v2-btn v2-btn-light v2-btn-sm" disabled={isLoading('image')} onClick={makeImage}>
                {isLoading('image') ? '正在画…' : '画一张示意图'}
              </button>
            )}
          </div>
          </details>

          <div className="sp-feynman">
            <h3>换你来讲 {session.teachBackHistory.length > 0 && <small>第 {session.teachBackHistory.length + 1} 次</small>}</h3>
            <p className="sp-prompt">{lastFeedback?.nextQuestion || explain.teachBackPrompt}</p>

            {lastFeedback && (
              <div className="sp-feedback">
                <p className="sp-overall">{lastFeedback.overall}</p>
                {lastFeedback.strengths.length > 0 && (
                  <ul className="sp-list is-ok">
                    {lastFeedback.strengths.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                )}
                {lastFeedback.gaps.length > 0 && (
                  <ul className="sp-list is-gap">
                    {lastFeedback.gaps.map((s, i) => <li key={i}>{s}</li>)}
                  </ul>
                )}
                {lastFeedback.correctedExplanation && (
                  <details className="v2-details">
                    <summary>看一版示范讲解</summary>
                    <p className="v2-prose">{lastFeedback.correctedExplanation}</p>
                  </details>
                )}
              </div>
            )}

            <textarea
              className="sp-textarea"
              rows={4}
              placeholder="假装对面坐着一个完全不懂的朋友，用你自己的话讲给他听……"
              value={teachBack}
              onChange={event => update({ teachBackDraft: event.target.value })}
            />
            <div className="v2-actions">
              <button type="button" className="v2-btn v2-btn-dark" disabled={isLoading('teachback')} onClick={submitTeachBack}>
                {isLoading('teachback') ? 'AI 在听…' : '讲完了，帮我看看'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 练一练 */}
      {mode === 'quiz' && quiz && (
        <div className="sp-body">
          {session.quizEvaluation && (
            <div className="sp-score">
              <strong>{session.quizEvaluation.score}</strong>
              <div>
                <p>{session.quizEvaluation.overall}</p>
                {session.quizEvaluation.weakPoints.length > 0 && (
                  <small>需要加强：{session.quizEvaluation.weakPoints.join('、')}</small>
                )}
              </div>
            </div>
          )}
          {quiz.questions.map((q, i) => {
            const result = session.quizEvaluation?.results.find(r => r.questionId === q.id)
            const answer = session.userAnswers[q.id] ?? ''
            const setAnswer = (value: string) => update(prev => ({
              userAnswers: { ...prev.userAnswers, [q.id]: value },
              confused: value.trim() ? { ...prev.confused, [q.id]: false } : prev.confused,
            }))
            const dive = session.deepDives?.[deepDiveKey(quiz.questions, q.id)]
            const diveError = taskErrors[`deep:${q.id}`]
            const diveLoading = isLoading(`deep:${q.id}`)
            const showDiveButton = !result || !result.isCorrect
            return (
              <article className={`sp-q ${result ? (result.isCorrect ? 'is-right' : 'is-wrong') : ''}`} key={q.id}>
                <span className="sp-q-type">{i + 1} · {q.type}</span>
                <p className="sp-q-text">{q.question}</p>
                {q.options.length > 0 ? (
                  <div className="sp-options">
                    {q.options.map(option => (
                      <button
                        key={option}
                        type="button"
                        className={answer === option ? 'is-picked' : ''}
                        disabled={Boolean(session.quizEvaluation)}
                        onClick={() => setAnswer(option)}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                ) : (
                  <textarea
                    className="sp-textarea"
                    rows={2}
                    value={answer}
                    disabled={Boolean(session.quizEvaluation)}
                    onChange={event => setAnswer(event.target.value)}
                    placeholder="写下你的答案"
                  />
                )}
                {result && (
                  <div className="sp-q-result">
                    <p>{result.feedback}</p>
                    <p className="sp-q-answer"><b>参考答案</b>{result.correctAnswer}</p>
                    {q.explanation && (
                      <details className="v2-details"><summary>解析</summary><p className="v2-prose">{q.explanation}</p></details>
                    )}
                    <button
                      type="button"
                      className="v2-btn v2-btn-ghost v2-btn-sm"
                      disabled={saved[`q${q.id}`]}
                      onClick={() => saveQuestion(q, i)}
                    >
                      {saved[`q${q.id}`] ? '已加入复习' : '加入复习'}
                    </button>
                  </div>
                )}
                {showDiveButton && (
                  <div className="sp-dive-row">
                    {session.confused?.[q.id] && !result && <span className="sp-confused">已标记看不懂，可不答这题</span>}
                    <button
                      type="button"
                      className="v2-btn v2-btn-ghost v2-btn-sm"
                      disabled={diveLoading}
                      onClick={() => {
                        if (dive && !closedDives[q.id]) { setClosedDives(prev => ({ ...prev, [q.id]: true })); return }
                        if (!result) update(prev => ({ confused: { ...prev.confused, [q.id]: true } }))
                        deepDive(q)
                      }}
                    >
                      {diveLoading ? 'AI 正在讲…' : dive && !closedDives[q.id] ? '收起仔细学习' : dive ? '仔细学这题' : result ? '仔细学这题' : '我看不懂这题'}
                    </button>
                  </div>
                )}
                {diveError && <div className="v2-error">{diveError} 题目和已填答案都还在，点上面可重试。</div>}
                {dive && !closedDives[q.id] && (
                  <div className="sp-dive">
                    <h4>这题在问什么</h4><p>{dive.meaning}</p>
                    {dive.keywords.length > 0 && (<><h4>关键词</h4><ul>{dive.keywords.map(k => <li key={k.term}><b>{k.term}</b>：{k.meaning}</li>)}</ul></>)}
                    {dive.why && (<><h4>为什么要这样做</h4><p>{dive.why}</p></>)}
                    {dive.example && (<><h4>举个例子</h4><p>{dive.example}</p></>)}
                    <small>看懂就行，不用马上重答。</small>
                  </div>
                )}
              </article>
            )
          })}
          {!session.quizEvaluation && (
            <div className="v2-actions">
              <button type="button" className="v2-btn v2-btn-dark" disabled={isLoading('grade')} onClick={submitQuiz}>
                {isLoading('grade') ? '正在批改…' : '交卷'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* 往外拓 */}
      {mode === 'expand' && expand && (
        <div className="sp-body">
          {expand.items.map((entry, i) => (
            <article className="sp-item" key={i}>
              <div className="sp-item-head">
                <span className="sp-level">{entry.level}</span>
                <strong>{entry.title}</strong>
              </div>
              <p>{entry.content}</p>
              {entry.reason && <small>和这张卡的关系：{entry.reason}</small>}
              <div className="sp-item-foot">
                <button type="button" className="v2-btn v2-btn-light v2-btn-sm" disabled={saved[`e${i}`]} onClick={() => saveExpansion(entry, i)}>
                  {saved[`e${i}`] ? '已存为卡片' : '存为卡片'}
                </button>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* 找关联 */}
      {mode === 'related' && related && (
        <div className="sp-body">
          {related.items.length === 0 ? (
            <p className="v2-hint" style={{ margin: 0 }}>知识库里暂时没找到和它真正相关的卡片。</p>
          ) : (
            related.items.map(entry => {
              const linked = item.relatedIds?.includes(entry.knowledgeId)
              return (
                <article className="sp-item" key={entry.knowledgeId}>
                  <div className="sp-item-head">
                    <strong>{entry.title}</strong>
                  </div>
                  <p>{entry.reason}</p>
                  {entry.teachBackQuestion && <small>试着讲讲：{entry.teachBackQuestion}</small>}
                  <div className="sp-item-foot">
                    <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => onOpen(entry.knowledgeId)}>
                      打开
                    </button>
                    <button type="button" className="v2-btn v2-btn-light v2-btn-sm" disabled={linked} onClick={() => onLink(entry.knowledgeId)}>
                      {linked ? '已关联' : '建立关联'}
                    </button>
                  </div>
                </article>
              )
            })
          )}
        </div>
      )}
    </section>
  )
}
