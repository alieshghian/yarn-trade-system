import { orderedFocusItems, type FocusItem } from './fieldFocusOrder'
import { normalizeGridSearchText } from './excelGrid'

type EntryControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement
type Permission = 'add' | 'edit' | 'remove' | 'setDefault'
export type ListCapabilities = { confirmRemoval?: boolean; maxEntryLength?: number }
export type ListSettingsPatch = {
  permissions?: Partial<Record<Permission, boolean>>
  searchEnabled?: boolean
  searchFields?: readonly string[]
  allowEmpty?: boolean
  addPlacement?: 'beside' | 'inside' | 'hidden'
}

export function operationalListSettings(patch?: ListSettingsPatch) {
  return {
    searchEnabled: true, searchFields: ['value'], allowEmpty: false, addPlacement: 'beside',
    ...patch,
    permissions: { add: true, edit: true, remove: true, setDefault: true, ...patch?.permissions },
  }
}

export const normalizeChoiceSearch = normalizeGridSearchText
export function choiceMatches(query: string, values: readonly string[]) {
  const searchable = normalizeChoiceSearch(values.join(' '))
  return normalizeChoiceSearch(query).split(' ').every(part => searchable.includes(part))
}

export function orderedEntryControls(root: HTMLElement, includeSkipped = false): FocusItem<EntryControl>[] {
  const controls = Array.from(root.querySelectorAll<EntryControl>('input,select,textarea,button[data-enter-control]')).filter(control =>
    !control.matches(':disabled') && (includeSkipped || !control.closest('[data-enter-enabled="false"]')) &&
    (!('readOnly' in control && control.readOnly) || Boolean(control.closest('.person-number-control'))) &&
    (control instanceof HTMLButtonElement||!['hidden','button','submit','reset','file','range','radio'].includes(control.type)) &&
    control.getClientRects().length > 0 && getComputedStyle(control).visibility === 'visible' &&
    !control.closest('.system-calendar,.person-number-list,.party-lookup-popup,details:not([open]),[aria-hidden="true"],[inert]') &&
    (!control.closest('.system-date-input') || control.matches('.system-date-segment.day')))
  const seen = new Set<string>()
  const items = controls.flatMap(control => {
    const id = control.closest<HTMLElement>('[data-field-id]')?.dataset.fieldId || control.dataset.field
    if (id && seen.has(id)) return []
    if (id) seen.add(id)
    const order = control.closest<HTMLElement>('[data-focus-order]')?.dataset.focusOrder
    const visual = control.closest('.system-date-field,.party-lookup') ?? control
    return [{ value: control, rect: visual.getBoundingClientRect(), order: order === undefined ? undefined : Number(order) }]
  })
  const ordered = orderedFocusItems(items, getComputedStyle(root).direction === 'rtl')
  if(root.querySelector('[data-custom-layout="true"]'))return ordered
  return [...ordered.filter(item => !item.value.closest('.record-active')),
    ...ordered.filter(item => item.value.closest('.record-active'))]
}
