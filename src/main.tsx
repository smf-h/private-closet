import React from 'react'
import ReactDOM from 'react-dom/client'
import { App } from './App'
import './style.css'

class ErrorBoundary extends React.Component<React.PropsWithChildren, { error: Error | null }> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) { return { error } }
  render() {
    if (this.state.error) return <main className="fatal"><h1>衣橱暂时无法打开</h1>
      <p>请关闭后重新打开，并确认没有使用无痕浏览模式。不要清理网站数据，以免丢失照片。</p>
      <p className="error-text">{this.state.error.message}</p><button onClick={() => location.reload()}>重新打开</button></main>
    return this.props.children
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><ErrorBoundary><App /></ErrorBoundary></React.StrictMode>,
)
