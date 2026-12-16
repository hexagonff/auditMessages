import '@fontsource-variable/manrope'
import './styles.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

const root = document.getElementById('root')
if (!root) throw new Error('Не найден контейнер приложения')
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
