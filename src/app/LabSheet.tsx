import { useEffect, useState } from 'react'
import type { Knowledge, LabRecord, LabResult } from './model'
import { selectLabCards, isLabSaved, MAX_LAB_GENERATIONS_PER_DAY, MAX_LAB_SUBMISSION_LENGTH } from './labs'
import type { GeneratedLab } from './labs'
import { evaluateLab, generateLab } from './labAi'
import { renderRichText } from './richText'
import { readDailyLabCache, saveDailyLabCache } from './localUi'
import type { DailyLabCache } from './localUi'
import { localDateKey } from './exam'

interface LabSheetProps {
  cards: Knowledge[]
  /** 从某张信息安全卡片详情页进入时，优先用那张卡 */
  seedId?: string | null
  onClose: () => void
  onSave: (cardIds: string[], record: LabRecord) => void
}

const VERDICT_LABEL: Record<string, string> = { pass: '通过', partial: '部分完成', fail: '还不够' }
const RESULT_OPTIONS: { id: LabResult; label: string }[] = [
  { id: 'done', label: '做出来了' },
  { id: 'stuck', label: '卡住了' },
  { id: 'skipped', label: '没做' },
]

export default function LabSheet({ cards, seedId, onClose, onSave }: LabSheetProps) {
  const [cache, setCache] = useState<DailyLabCache | null>(() => readDailyLabCache())
  const [generating, setGenerating] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [error, setError] = useState('')
  const [evalError, setEvalError] = useState('')
  const initialCache = cache && cache.date === localDateKey(new Date()) ? cache : null
  const [submission, setSubmission] = useState(() => initialCache?.submission ?? '')

  const [today] = useState(() => new Date())
  const todayKey = localDateKey(today)
  const todayCache = cache && cache.date === todayKey ? cache : null
  const selected = selectLabCards(cards, today, 3, seedId ?? undefined)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  const lab: GeneratedLab | null = todayCache?.lab ?? null
  const generations = todayCache?.generations ?? 0
  const sourceIds = todayCache?.cardIds?.length ? todayCache.cardIds : selected.map(item => item.id)
  const sourceCards = cards.filter(item => sourceIds.includes(item.id))
  const evaluation = todayCache?.evaluation ?? null
  const remaining = Math.max(0, MAX_LAB_GENERATIONS_PER_DAY - generations)
  // 已保存 = 缓存里记着这个实验 id，或者卡片数据里已有这条 labId（刷新/换设备后仍准确）。
  const saved = Boolean(lab && (
    (todayCache?.savedLabIds ?? []).includes(lab.id) || isLabSaved(cards, lab.id)
  ))

  const handleGenerate = async () => {
    if (generating || selected.length === 0 || generations >= MAX_LAB_GENERATIONS_PER_DAY) return
    setGenerating(true)
    setError('')
    setEvalError('')
    try {
      const nextLab = await generateLab(selected)
      const next: DailyLabCache = {
        date: localDateKey(new Date()),
        generations: generations + 1,
        lab: nextLab,
        cardIds: selected.map(item => item.id),
        evaluation: null,
        submission: '',
        // 保留已保存的实验 id；新实验是新 id，不会命中，因此可再保存一次
        savedLabIds: todayCache?.savedLabIds ?? [],
      }
      saveDailyLabCache(next)
      setCache(next)
      setSubmission('')
    } catch (err) {
      setError(err instanceof Error ? err.message : '生成实验失败，请重试。')
    } finally {
      setGenerating(false)
    }
  }

  const handleEvaluate = async () => {
    if (!lab || evaluating) return
    const text = submission.trim()
    if (!text || text.length > MAX_LAB_SUBMISSION_LENGTH) return
    setEvaluating(true)
    setEvalError('')
    try {
      const nextEvaluation = await evaluateLab(lab, text)
      const next: DailyLabCache = {
        date: localDateKey(new Date()),
        generations,
        lab,
        cardIds: sourceIds,
        evaluation: nextEvaluation,
        submission: text,
        savedLabIds: todayCache?.savedLabIds ?? [],
      }
      saveDailyLabCache(next)
      setCache(next)
    } catch (err) {
      setEvalError(err instanceof Error ? err.message : '提交失败，请重试。')
    } finally {
      setEvaluating(false)
    }
  }

  const handleResult = (result: LabResult) => {
    if (!lab || !evaluation || saved) return
    const at = new Date().toISOString()
    // 记录同时保存用户的提交内容和 AI 反馈，不只是标题/结果/时间。
    onSave(sourceIds, {
      at,
      title: lab.title,
      result,
      labId: lab.id,
      submission: submission.trim().slice(0, MAX_LAB_SUBMISSION_LENGTH),
      evaluation: {
        verdict: evaluation.verdict,
        feedback: evaluation.feedback,
        missing: evaluation.missing,
      },
    })
    // 立即落盘已保存 id；刷新/重开后即使 isLabSaved 尚未跑也能挡住重复追加。
    const nextSavedIds = [...new Set([...(todayCache?.savedLabIds ?? []), lab.id])]
    const next: DailyLabCache = {
      date: localDateKey(new Date()),
      generations,
      lab,
      cardIds: sourceIds,
      evaluation,
      submission,
      savedLabIds: nextSavedIds,
    }
    saveDailyLabCache(next)
    setCache(next)
  }

  return (
    <div
      className="v2-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="今日小实验"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="v2-sheet lab-sheet">
        <div className="v2-sheet-head">
          <div>
            <h2 className="lab-title">今日小实验</h2>
            <p className="lab-sub">动手验证一条信息安全卡片，比死记更有用</p>
          </div>
          <button type="button" className="v2-icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        {!lab && (
          <div className="lab-empty">
            {selected.length > 0 ? (
              <>
                <p className="lab-lead">将从这些卡片里出题：</p>
                <ul className="lab-cards">
                  {selected.map(item => (
                    <li key={item.id}>{item.title}</li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="lab-lead">还没有信息安全卡片。先去记一条，再来做小实验。</p>
            )}
            {error && (
              <div className="v2-error">
                {error}
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => void handleGenerate()}>
                    重试
                  </button>
                </div>
              </div>
            )}
            <div className="lab-generate-row">
              <button
                type="button"
                className="v2-btn v2-btn-dark"
                onClick={() => void handleGenerate()}
                disabled={generating || selected.length === 0 || remaining === 0}
              >
                {generating ? '正在生成…' : generations > 0 ? '再生成一个' : '生成今日实验'}
              </button>
              <span className="lab-quota">
                {remaining > 0 ? `今天还能生成 ${remaining} 次` : '今天已经生成 2 次，明天再来'}
              </span>
            </div>
          </div>
        )}

        {lab && (
          <div className="lab-body">
            <p className="lab-ai-note">AI 生成，先读懂每条命令再运行</p>
            <p className="lab-sources">
              基于：{sourceCards.length > 0 ? sourceCards.map(item => item.title).join('、') : '（来源卡片已删除）'}
            </p>

            <h3 className="lab-heading">{lab.title}</h3>
            {lab.goal && (
              <section className="lab-section">
                <h4>目标</h4>
                <p>{lab.goal}</p>
              </section>
            )}
            {lab.environment && (
              <section className="lab-section">
                <h4>环境</h4>
                <p>{lab.environment}</p>
              </section>
            )}
            <section className="lab-section">
              <h4>步骤</h4>
              <ol className="lab-steps">
                {lab.steps.map((step, index) => (
                  <li key={index}>{renderRichText(step, { mode: 'reveal' })}</li>
                ))}
              </ol>
            </section>
            {lab.checkpoints.length > 0 && (
              <section className="lab-section">
                <h4>观察点</h4>
                <ul className="lab-checkpoints">
                  {lab.checkpoints.map((point, index) => (
                    <li key={index}>{point}</li>
                  ))}
                </ul>
              </section>
            )}
            {lab.expected && (
              <section className="lab-section">
                <h4>预期现象</h4>
                <p>{lab.expected}</p>
              </section>
            )}
            {lab.risk && (
              <section className="lab-section lab-risk">
                <h4>风险与回滚</h4>
                <p>{lab.risk}</p>
              </section>
            )}

            {error && (
              <div className="v2-error">
                {error}
                <div style={{ marginTop: 10 }}>
                  <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => void handleGenerate()}>
                    重试
                  </button>
                </div>
              </div>
            )}

            {!saved && (
              <section className="lab-submit">
                <label className="lab-label" htmlFor="lab-submission">
                  做完后，把你做了什么、看到了什么写下来
                </label>
                <textarea
                  id="lab-submission"
                  value={submission}
                  onChange={event => setSubmission(event.target.value)}
                  maxLength={MAX_LAB_SUBMISSION_LENGTH}
                  placeholder="例如：在虚拟机里改了 iptables，抓包看到 SYN 包被丢弃……"
                  disabled={evaluating}
                />
                <div className="lab-submit-foot">
                  <small>先去掉密码、Token、真实 IP（{submission.length}/{MAX_LAB_SUBMISSION_LENGTH}）</small>
                  <button
                    type="button"
                    className="v2-btn v2-btn-dark v2-btn-sm"
                    onClick={() => void handleEvaluate()}
                    disabled={evaluating || !submission.trim()}
                  >
                    {evaluating ? '正在看…' : '提交给 AI 看'}
                  </button>
                </div>

                {evaluation && (
                  <div className={`lab-verdict is-${evaluation.verdict}`}>
                    <strong>{VERDICT_LABEL[evaluation.verdict] ?? evaluation.verdict}</strong>
                    {evaluation.feedback && <p>{evaluation.feedback}</p>}
                    {evaluation.missing.length > 0 && (
                      <ul>
                        {evaluation.missing.map((item, index) => (
                          <li key={index}>{item}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}

                {evalError && (
                  <div className="v2-error">
                    {evalError}
                    <div style={{ marginTop: 10 }}>
                      <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => void handleEvaluate()}>
                        重试
                      </button>
                    </div>
                  </div>
                )}

                <div className="lab-result-row">
                  <span>最后，给自己一个结果：</span>
                  <div className="lab-result-buttons">
                    {RESULT_OPTIONS.map(option => (
                      <button
                        key={option.id}
                        type="button"
                        className="v2-chip"
                        disabled={!evaluation}
                        onClick={() => handleResult(option.id)}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>
                {!evaluation && <p className="lab-tip">先提交记录给 AI 看，再自评。</p>}

                <div className="lab-generate-row">
                  <button
                    type="button"
                    className="v2-btn v2-btn-ghost v2-btn-sm"
                    onClick={() => void handleGenerate()}
                    disabled={generating || selected.length === 0 || remaining === 0}
                  >
                    {generating ? '正在生成…' : '换一个实验'}
                  </button>
                  <span className="lab-quota">
                    {remaining > 0 ? `今天还能生成 ${remaining} 次` : '今天已经生成 2 次'}
                  </span>
                </div>
              </section>
            )}

            {saved && (
              <div className="lab-saved" role="status">
                <strong>✓ 已记入卡片</strong>
                <p>去对应卡片的详情页可以看到「已动手」次数。</p>
                <button type="button" className="v2-btn v2-btn-dark v2-btn-sm" onClick={onClose}>
                  好的
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
