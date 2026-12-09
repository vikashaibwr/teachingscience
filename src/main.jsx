import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import './styles.css'

class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('Science X render error', error, info)
  }

  render() {
    if (this.state.error) {
      return (
        <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24, background: '#f6f8fc', color: '#172033' }}>
          <section style={{ maxWidth: 560, textAlign: 'center' }}>
            <h1>Science X could not start</h1>
            <p>The app encountered a rendering error. Refresh the page or restart the local server.</p>
            <button onClick={() => window.location.reload()} style={{ border: 0, borderRadius: 8, background: '#5b4ae7', color: 'white', padding: '12px 18px', fontWeight: 700 }}>
              Refresh application
            </button>
          </section>
        </main>
      )
    }
    return this.props.children
  }
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
)
