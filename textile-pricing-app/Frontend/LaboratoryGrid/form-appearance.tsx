import { useLayoutEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { FormAppearance, appearanceColor, foregroundFor, type FormAppearanceValue } from './exora/FormAppearance'

export const defaultAppearance = { fontSize: 14 }
export function readSetting<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback }
  catch { return fallback }
}

export function mountFormAppearance(host: HTMLElement, target: HTMLElement, storage: string) {
  function StandaloneAppearance() {
    const key = storage + '.appearance'
    const [appearance, setAppearance] = useState<FormAppearanceValue>(() => readSetting(key, defaultAppearance))
    useLayoutEffect(() => {
      const panelColor = appearanceColor(appearance, 'panelColor')
      const headerColor = appearanceColor(appearance, 'headerColor')
      for (const [name, value] of Object.entries({
        '--form-font-size': appearance.fontSize + 'px',
        '--form-panel-color': panelColor,
        '--form-header-color': headerColor,
        '--form-panel-ink': foregroundFor(panelColor),
        '--form-header-ink': foregroundFor(headerColor)
      })) target.style.setProperty(name, value)
    }, [appearance])
    function change(next: FormAppearanceValue) {
      try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* Apply for this session. */ }
      setAppearance(next)
    }
    return <FormAppearance appearance={appearance} change={change} reset={() => change(defaultAppearance)} />
  }
  createRoot(host).render(<StandaloneAppearance />)
}
