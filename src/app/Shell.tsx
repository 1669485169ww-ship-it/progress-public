import type { ReactNode } from 'react'
import type { ProgressTheme } from './localUi'

const NAV = [
  { id: 'home', name: '今日' },
  { id: 'library', name: '知识库' },
  { id: 'review', name: '复习' },
  { id: 'heart', name: '心事' },
  { id: 'progress', name: '进步书' },
]

interface ShellProps {
  page: string
  dueCount: number
  onNavigate: (page: string) => void
  onCapture: (tab: 'knowledge' | 'heart') => void
  children: ReactNode
  theme: ProgressTheme
  /** 只在同步中、离线、失败或有未同步改动时出现；正常同步后不占地方。 */
  syncNotice?: { text: string; detail: string; tone: 'working' | 'waiting' } | null
  /** 弹层放在动画容器外面，否则 position: fixed 会被 transform 困住 */
  overlays?: ReactNode
}

export default function Shell({ page, dueCount, onNavigate, onCapture, children, theme, syncNotice, overlays }: ShellProps) {
  const active =
    page === 'study' ? 'review' :
    page === 'detail' || page === 'inbox' ? 'library' :
    page === 'add' ? 'home' :
    page

  const isHome = page === 'home'

  return (
    <div className={`v2 v2-glass-shell v2-theme-${theme} ${theme !== 'apple' ? 'v2-theme-alt' : ''} ${isHome ? 'v2-home-shell' : ''}`}>
      <div className="v2-topbar">
        <nav className="v2-nav" aria-label="主导航">
          {NAV.map(item => (
            <button
              key={item.id}
              type="button"
              className={`v2-nav-item ${active === item.id ? 'is-active' : ''}`}
              onClick={() => onNavigate(item.id)}
            >
              {item.name}
              {item.id === 'review' && dueCount > 0 && <i className="v2-nav-dot" />}
            </button>
          ))}
        </nav>
        {!isHome && (
          <button
            type="button"
            className="v2-glass-icon v2-glass-record"
            title="＋ 记录"
            aria-label="＋ 记录"
            onClick={() => onCapture('knowledge')}
          >
            +
          </button>
        )}
        <button
          type="button"
          className={isHome ? 'v2-home-settings' : 'v2-glass-icon'}
          title="设置与 AI 用量"
          aria-label="设置与 AI 用量"
          onClick={() => onNavigate('ai-settings')}
        >
          ⚙
        </button>
      </div>

      <main className="v2-main">
        {syncNotice && (
          <p className={`v2-sync-notice is-${syncNotice.tone}`} role="status" title={syncNotice.detail}>
            <i aria-hidden="true" />
            <span>{syncNotice.text}</span>
          </p>
        )}
        <div className="v2-page" key={page}>
          {children}
        </div>
      </main>

      {overlays}
    </div>
  )
}
