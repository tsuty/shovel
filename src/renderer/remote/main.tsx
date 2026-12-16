import React from 'react'
import ReactDOM from 'react-dom/client'
import '../shared/i18n'
import '../shared/styles/globals.css'
import { App } from './App'

const dark = window.matchMedia('(prefers-color-scheme: dark)')
const applyTheme = (): void => {
  document.documentElement.classList.toggle('dark', dark.matches)
}
applyTheme()
dark.addEventListener('change', applyTheme)

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)
