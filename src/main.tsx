import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { installThemeStyles } from './themes/css'
import App from './App.tsx'

// Variáveis CSS dos temas (geradas de src/themes/themes.ts); a página começa neutra.
installThemeStyles()
document.documentElement.dataset.theme = 'classico'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
