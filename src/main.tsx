import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { applyTheme, readTheme } from './app/localUi'

// React 渲染前先套上本机主题，尽量避免深色主题先闪一下浅色。
applyTheme(readTheme())

// 注册 Service Worker：只有 https（或本机 localhost）才允许，http 的 IP 访问会静默跳过
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
