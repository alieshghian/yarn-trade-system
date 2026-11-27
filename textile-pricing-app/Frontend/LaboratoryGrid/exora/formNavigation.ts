import type { KeyboardEvent, SyntheticEvent } from 'react'
import { orderedEntryControls } from './operationalLists'
import { functionKeyFromEvent } from './functionKeys'

export const formPopup = 'dialog[open],[data-component-popup],[data-form-settings]:popover-open,.system-date-input.open,.excel-filter-menu,.base-grid-cell-context-menu,.grid-context-menu,.grid-column-picker[open]'
const scopeSelector = '[data-form-navigation]'

export function submitOnF3(event:KeyboardEvent<HTMLFormElement>) {
  if(event.defaultPrevented||event.repeat||event.nativeEvent.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||
    functionKeyFromEvent(event.nativeEvent)!=='F3'||document.querySelector(formPopup))return
  event.preventDefault()
  const submitter=event.currentTarget.querySelector<HTMLButtonElement>('button[type=submit]:not(:disabled)')
  if(submitter)event.currentTarget.requestSubmit(submitter)
}

export function guardInvalidCode(event:SyntheticEvent<HTMLElement>, root:HTMLElement|null=event.currentTarget) {
  const target=event.target
  if(!(target instanceof Element)||target.closest('.code-field,[data-component-popup],[data-layout-editing=true]'))return
  const code=root?.querySelector<HTMLInputElement>('[data-record-code]')
  if(code&&code.willValidate&&!code.validity.valid){
    event.preventDefault();event.stopPropagation();code.focus();code.reportValidity()
  }
}

export function focusAdjacentField(current: HTMLElement, offset = 1) {
  const scope = current.closest<HTMLElement>(scopeSelector)
  if (!scope) return false
  const fields = orderedEntryControls(scope,true).map(item => item.value)
    .filter(field => field.closest(scopeSelector) === scope)
  const date = current.closest('.system-date-input')
  const index = fields.findIndex(field => date ? date.contains(field) : field === current)
  const skipped=current.closest('[data-enter-enabled="false"]')
  const following=index<0?[]:skipped?(offset<0?[...fields].reverse():fields):offset<0?fields.slice(0,index).reverse():fields.slice(index+1)
  const next=following.find(field=>!field.closest('[data-enter-enabled="false"]'))
  next?.focus()
  return Boolean(next)
}

export function navigateFormFields(event: KeyboardEvent<HTMLElement>) {
  const field = event.target
  if (event.defaultPrevented || event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
      [...document.querySelectorAll(formPopup)].some(popup=>!popup.contains(event.currentTarget)) ||
      !(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement) ||
      field.closest(scopeSelector) !== event.currentTarget || field.matches(':disabled') ||
      field.closest('.system-date-input') || field instanceof HTMLTextAreaElement && !field.readOnly) return

  const listDisplay = field.matches('.person-number-control [data-field]')
  if ('readOnly' in field && field.readOnly && !listDisplay) return
  if (['button','submit','hidden','file','radio','range'].includes(field.type)) return
  const enter = event.key === 'Enter'
  const horizontal = event.key === 'ArrowLeft' || event.key === 'ArrowRight'
  if (!enter && !horizontal || enter && listDisplay) return
  if (horizontal && field instanceof HTMLInputElement && (field.type === 'number' || ['decimal','numeric','tel'].includes(field.inputMode))) return
  if (horizontal && field instanceof HTMLInputElement && !listDisplay && field.selectionStart !== null) {
    const { selectionStart: start, selectionEnd: end, value } = field
    const towardEnd = event.key === (getComputedStyle(field).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight')
    const atEdge = start === end && start === (towardEnd ? value.length : 0)
    if (!atEdge && !(start === 0 && end === value.length)) return
  }

  const backward = horizontal && event.key === (getComputedStyle(event.currentTarget).direction === 'rtl' ? 'ArrowRight' : 'ArrowLeft')
  event.preventDefault()
  if ((!backward||field.matches('[data-record-code]')) && !listDisplay && !field.reportValidity()) return
  focusAdjacentField(field, backward ? -1 : 1)
}
