import { useState } from 'react'
import type { Exam } from './exam'
import { parseExamDate } from './exam'
import { newId, SUBJECTS } from './model'

interface ExamSettingsProps {
  exams: Exam[]
  onChange: (exams: Exam[]) => void
}

/** 设置页里的考试管理：只存本机（localUi.ts），不进同步。 */
export default function ExamSettings({ exams, onChange }: ExamSettingsProps) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [subjects, setSubjects] = useState<string[]>([])
  const [error, setError] = useState('')

  const reset = () => {
    setEditingId(null)
    setName('')
    setDate('')
    setSubjects([])
    setError('')
  }

  const startEdit = (exam: Exam) => {
    setEditingId(exam.id)
    setName(exam.name)
    setDate(exam.date)
    setSubjects(exam.subjects)
    setError('')
  }

  const toggleSubject = (subject: string) => {
    setSubjects(prev => (prev.includes(subject) ? prev.filter(item => item !== subject) : [...prev, subject]))
  }

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) {
      setError('考试名称不能为空')
      return
    }
    if (!parseExamDate(date)) {
      setError('请选择有效的考试日期')
      return
    }
    if (subjects.length === 0) {
      setError('至少选一个科目')
      return
    }
    if (editingId) {
      onChange(exams.map(exam => (exam.id === editingId ? { ...exam, name: trimmed, date, subjects } : exam)))
    } else {
      onChange([
        ...exams,
        { id: newId(), name: trimmed, date, subjects, createdAt: new Date().toISOString() },
      ])
    }
    reset()
  }

  const remove = (exam: Exam) => {
    if (!window.confirm(`删除考试「${exam.name}」？`)) return
    onChange(exams.filter(item => item.id !== exam.id))
    if (editingId === exam.id) reset()
  }

  return (
    <article className="ai-settings-card exam-settings">
      <h2>考试</h2>
      <p>考试只存在这台设备，不进同步。复习页会多一个「考试」标签，按考试队列出卡。</p>

      {exams.length > 0 && (
        <ul className="exam-list">
          {exams.map(exam => (
            <li key={exam.id}>
              <span>
                <strong>{exam.name}</strong>
                <small>{exam.date} · {exam.subjects.join(' / ')}</small>
              </span>
              <span className="exam-list-actions">
                <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => startEdit(exam)}>
                  编辑
                </button>
                <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={() => remove(exam)}>
                  删除
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="v2-field">
        <label>{editingId ? '编辑考试' : '新增考试'}</label>
        <input
          value={name}
          onChange={event => setName(event.target.value)}
          placeholder="例如：期末信息安全考试"
        />
      </div>
      <div className="v2-field">
        <label>考试日期</label>
        <input type="date" value={date} onChange={event => setDate(event.target.value)} />
      </div>
      <div className="v2-field">
        <label>科目</label>
        <div className="v2-chip-row">
          {SUBJECTS.map(subject => (
            <button
              key={subject}
              type="button"
              className={`v2-chip ${subjects.includes(subject) ? 'is-active' : ''}`}
              onClick={() => toggleSubject(subject)}
            >
              {subject}
            </button>
          ))}
        </div>
      </div>
      {error && <div className="v2-error">{error}</div>}
      <div className="exam-form-actions">
        {editingId && (
          <button type="button" className="v2-btn v2-btn-ghost v2-btn-sm" onClick={reset}>
            取消
          </button>
        )}
        <button type="button" className="v2-btn v2-btn-dark v2-btn-sm" onClick={submit}>
          {editingId ? '保存考试' : '添加考试'}
        </button>
      </div>
    </article>
  )
}
