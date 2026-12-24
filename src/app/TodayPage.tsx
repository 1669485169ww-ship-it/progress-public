import { useEffect, useState } from 'react'
import { DRAFT_EVENT, clearDraft, readDraft, saveDraft } from './localUi'
import type { DraftKind } from './localUi'

interface TodayPageProps {
  /** 复习页三队列去重后的唯一待复习数（含未到期但在考试队列里的卡） */
  reviewTotal: number
  examDaysLeft?: number | null
  onCapture: (tab: 'knowledge' | 'heart', text?: string) => void
  onQuickSave: (text: string) => void
  onOpenReview: () => void
}

export default function TodayPage({
  reviewTotal,
  examDaysLeft,
  onCapture,
  onQuickSave,
  onOpenReview,
}: TodayPageProps) {
  // 今日和记录浮层的「知识」是同一份本机草稿；心事另存，互不影响。
  const [draft, setDraft] = useState(() => readDraft('knowledge'))
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    const onDraft = (event: Event) => {
      const detail = (event as CustomEvent<{ kind: DraftKind; value: string }>).detail
      if (detail?.kind === 'knowledge') setDraft(detail.value)
    }
    window.addEventListener(DRAFT_EVENT, onDraft)
    return () => window.removeEventListener(DRAFT_EVENT, onDraft)
  }, [])

  const today = new Date()
  const dateLabel = `${today.getMonth() + 1}月${today.getDate()}日 · ${today.toLocaleDateString('zh-CN', { weekday: 'long' })}`

  const handleSave = () => {
    const text = draft.trim()
    if (!text) return
    onQuickSave(text)
    clearDraft('knowledge')
    setSaved(true)
    window.setTimeout(() => setSaved(false), 2400)
  }

  return (
    <div className="apple-home">
      <header className="apple-home-head">
        <div>
          <p className="apple-home-date">{dateLabel}</p>
          <h1>今天学会了什么？</h1>
        </div>
      </header>

      <section className={`apple-home-capture${saved ? ' is-saved' : ''}`}>
        <textarea
          value={draft}
          onChange={event => {
            setDraft(event.target.value)
            saveDraft('knowledge', event.target.value)
            setSaved(false)
          }}
          placeholder="学完记一句，一句话也行……"
          aria-label="今天学会了什么"
          onKeyDown={event => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              handleSave()
            }
          }}
        />
        {saved && <p className="apple-home-saved" role="status">✓ 已收进待整理，之后可以随时切成卡片。</p>}
        <div className="apple-home-capture-foot">
          <button type="button" className="apple-home-ai" onClick={() => onCapture('knowledge', draft)}>
            AI 整理
          </button>
          <button type="button" className="apple-home-save" onClick={handleSave} disabled={!draft.trim()}>
            {saved ? '✓ 已收下' : '收下这条'}
          </button>
        </div>
      </section>

      {reviewTotal > 0 && (
        <button type="button" className="apple-home-review-mini" onClick={onOpenReview}>
          <span className="apple-home-review-mini-mark" aria-hidden="true">↻</span>
          <span className="apple-home-review-mini-copy"><strong>{reviewTotal}</strong> 条待复习{examDaysLeft != null && examDaysLeft >= 0 ? <small>考试还有 {examDaysLeft} 天</small> : null}</span>
          <span className="apple-home-review-mini-go">开始 <span aria-hidden="true">→</span></span>
        </button>
      )}
    </div>
  )
}
