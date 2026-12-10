import { createRoot } from 'react-dom/client'
import { NumberControl } from './exora/NumberControl'
import { choiceMatches } from './exora/operationalLists'
import './exora/value-list.css'

type Choice = { value: string, label: string }

export function mountCatalogValueList(source: HTMLInputElement | HTMLSelectElement, choices: Choice[], add?: (name: string) => Promise<boolean>) {
  const host = document.createElement('div')
  host.className = 'pricing-value-list'
  source.after(host)
  const root = createRoot(host)
  const label = source.labels?.[0]
  const name = label?.textContent?.trim() || source.getAttribute('aria-label') || source.name
  let matches = choices
  let query = ''
  const selectionOnly = source instanceof HTMLSelectElement
  const available = () => source instanceof HTMLSelectElement
    ? [...source.options].filter(option => option.value && !option.disabled).map(option => ({value: option.value, label: option.text}))
    : matches
  const setValue = (value: string) => {
    source.value = value
    source.dispatchEvent(new Event('input', { bubbles: true }))
    source.dispatchEvent(new Event('change', { bubbles: true }))
  }
  const search = (value: string) => { query = value; render() }
  const onPopupChange = (open: boolean) => { if (!open && query) search('') }
  const render = () => {
    const options = available()
    const labels = new Map(options.map(item => [item.value, item.label]))
    root.render(<NumberControl field={source.name} label={name} primary={source.value}
      numbers={options.filter(item => !selectionOnly || choiceMatches(query, [item.label, item.value])).map(item => item.value)} disabled={source.disabled || (source instanceof HTMLInputElement && source.readOnly)} fa multiline
      className="value-list-field" componentDefinitionId="persons.title-control" keyboardPrimarySelection
      browseOnly={selectionOnly} protectedMode={selectionOnly}
      onSearchChange={selectionOnly ? search : undefined} onPopupChange={onPopupChange}
      canAdd={Boolean(add)} canEdit={() => false} canRemove={() => false}
      listSettings={{searchEnabled:true,addPlacement:add?'inside':'hidden',permissions:{setDefault:false}}}
      listLabel={'باز کردن فهرست '+name}
      formatValue={value => labels.get(value) ?? value}
      formatSelectedValue={value => labels.get(value) ?? value}
      getSearchValues={value => [labels.get(value) ?? value]}
      onSelectValue={setValue}
      onChange={async (_primary, items) => {
        const added = items.find(item => !labels.has(item))
        if (!add || !added || !await add(added)) return false
        matches = [...matches, {value:added,label:added}]
        setValue(added)
        return true
      }} />)
  }
  const listeners = new AbortController()
  const { signal } = listeners
  source.hidden = true
  if (selectionOnly) host.dataset.selectionOnly = 'true'
  source.addEventListener('change', render, { signal })
  source.addEventListener('catalog:refresh', render, { signal })
  source.addEventListener('invalid', event => {
    event.preventDefault()
    host.querySelector<HTMLButtonElement>('.number-chevron')?.focus()
  }, { signal })
  label?.addEventListener('click', event => {
    event.preventDefault()
    host.querySelector<HTMLButtonElement>('.number-chevron')?.click()
  }, { signal })
  const observer = new MutationObserver(render)
  observer.observe(source, {attributes:true,attributeFilter:['disabled','readonly'],subtree:true})
  let resetFrame = 0
  source.form?.addEventListener('reset', () => {
    cancelAnimationFrame(resetFrame)
    resetFrame = requestAnimationFrame(render)
  }, { signal })
  render()
  return { render, dispose: () => {
    listeners.abort()
    observer.disconnect()
    cancelAnimationFrame(resetFrame)
    root.unmount()
    host.remove()
    source.hidden = false
  } }
}
