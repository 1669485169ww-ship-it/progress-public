import { useEffect, useMemo, useState } from 'react'

interface ImportWordsSheetProps {
  open: boolean
  onClose: () => void
  onImport: (rows: { word: string; meaning: string }[]) => void
}

export function parseWordLines(text: string) {
  const rows: { word: string; meaning: string }[] = []

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue

    let parts = line
      .split(/\t+|\s{2,}|[|｜]|[：:]|[,，]|;\s*| - /)
      .map(part => part.trim())
      .filter(Boolean)

    if (parts.length < 2) {
      const match = /^([A-Za-z][A-Za-z'’.\-]*(?:\s+[A-Za-z][A-Za-z'’.\-]*)*)\s+([\u4e00-\u9fff].*)$/.exec(line)
      parts = match ? [match[1].trim(), match[2].trim()] : [line]
    }

    const word = (parts[0] ?? '').trim()
    const meaning = parts
      .slice(1)
      .join('；')
      .trim()

    if (word) rows.push({ word, meaning })
  }

  return rows
}

export default function ImportWordsSheet({ open, onClose, onImport }: ImportWordsSheetProps) {
  const [text, setText] = useState('')

  useEffect(() => {
    if (open) setText('')
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  const rows = useMemo(() => parseWordLines(text), [text])
  const withMeaning = rows.filter(row => row.meaning).length

  if (!open) return null

  return (
    <div
      className="v2-overlay"
      role="dialog"
      aria-modal="true"
      onMouseDown={event => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="v2-sheet" style={{ width: 'min(820px, 100%)' }}>
        <div className="v2-sheet-head">
          <div>
            <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>批量导入单词</h2>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--ink-3)' }}>
              一行一个，单词和释义用空格、Tab 或逗号隔开都可以
            </p>
          </div>
          <button type="button" className="v2-icon-btn" onClick={onClose} aria-label="关闭">
            ✕
          </button>
        </div>

        <textarea
          autoFocus
          value={text}
          onChange={event => setText(event.target.value)}
          placeholder={'abandon\t放弃、抛弃\ncompromise  妥协；被攻破\nsustain, 维持、支撑'}
          style={{ minHeight: 132 }}
        />

        {rows.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <p className="v2-hint" style={{ marginBottom: 8 }}>
              识别到 {rows.length} 条
              {withMeaning < rows.length ? `，其中 ${rows.length - withMeaning} 条没识别到释义（导入后可以手动补）` : ''}
            </p>
            <div className="v2-import-preview">
              {rows.slice(0, 8).map((row, index) => (
                <div className="v2-import-row" key={`${row.word}-${index}`}>
                  <strong>{row.word}</strong>
                  <span>{row.meaning || '—'}</span>
                </div>
              ))}
              {rows.length > 8 && (
                <div className="v2-import-more">还有 {rows.length - 8} 条，导入后可在知识库里看到</div>
              )}
            </div>
          </div>
        )}

        <div className="v2-sheet-foot">
          <small>全部按「记忆类 + 英语」入库，导入后立刻进入复习队列。</small>
          <div>
            <button type="button" className="v2-btn v2-btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="v2-btn v2-btn-dark"
              disabled={rows.length === 0}
              onClick={() => {
                onImport(rows)
                onClose()
              }}
            >
              导入 {rows.length} 张卡
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
