import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import './components/base-form/formTheme.css'
import App from './App'
import { initializeLaboratoryPreview } from './laboratoryPreview'
import { installFormInteraction } from './formInteraction'
import { installEntryFocus } from './components/base-form/entryFocus'

initializeLaboratoryPreview()

const removeFormInteraction = installFormInteraction()
const removeEntryFocus = installEntryFocus()
if (import.meta.hot) import.meta.hot.dispose(() => {
  removeEntryFocus()
  removeFormInteraction()
})

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
