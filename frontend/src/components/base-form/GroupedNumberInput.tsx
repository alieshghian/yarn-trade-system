import { useLayoutEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes, type RefObject } from 'react'
import { groupedNumberCaret, groupNumber, ungroupNumber } from './groupedNumber'

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'onChange'> & {
  value?: string | number
  onValueChange?: (value: string) => void
  inputRef?: RefObject<HTMLInputElement | null>
}

export function GroupedNumberInput({ value, defaultValue = '', name, onValueChange, inputRef, min, max, step, inputMode = 'decimal', ...props }: Props) {
  const ownRef = useRef<HTMLInputElement>(null)
  const ref = inputRef ?? ownRef
  const [uncontrolledValue, setUncontrolledValue] = useState(String(defaultValue))
  const rawValue = String(value ?? uncontrolledValue)
  const formatted = groupNumber(rawValue)
  const validate = (input: HTMLInputElement, raw: string) => {
    const number = Number(raw)
    const minimum = min === undefined ? -Infinity : Number(min)
    const maximum = max === undefined ? Infinity : Number(max)
    const increment = Number(step)
    const offset = (number - (Number.isFinite(minimum) ? minimum : 0)) / increment
    const validStep = !(increment > 0) || Math.abs(offset - Math.round(offset)) <= Math.min(1e-6,1e-8 * Math.max(1,Math.abs(offset)))
    input.setCustomValidity(!raw || (Number.isFinite(number) && number >= minimum && number <= maximum && validStep)
      ? '' : document.documentElement.lang === 'fa' ? 'عدد معتبر وارد کنید.' : 'Enter a valid number.')
  }
  useLayoutEffect(() => { if (ref.current) validate(ref.current, ungroupNumber(rawValue)) })
  useLayoutEffect(() => {
    const input = ref.current
    const form = input?.form
    if (!input || !form || !name) return
    const submitValue = (event: FormDataEvent) => {
      if (!input.matches(':disabled')) event.formData.set(name, ungroupNumber(input.value))
    }
    form.addEventListener('formdata', submitValue)
    return () => form.removeEventListener('formdata', submitValue)
  }, [name,ref])

  const change = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget
    let raw = ungroupNumber(input.value)
    let offset = ungroupNumber(input.value.slice(0, input.selectionStart ?? input.value.length)).length
    const previous = ungroupNumber(rawValue)
    const inputType = (event.nativeEvent as InputEvent).inputType
    if (raw === previous && input.value !== formatted && (inputType === 'deleteContentBackward' || inputType === 'deleteContentForward')) {
      if (inputType === 'deleteContentBackward') offset = Math.max(0, offset - 1)
      raw = raw.slice(0, offset) + raw.slice(offset + 1)
    }
    if (!/^[+-]?(?:\d*\.?\d*)(?:[eE][+-]?\d*)?$/.test(raw)) {
      raw = previous
      offset = Math.max(0, offset - 1)
    }
    const display = groupNumber(raw)
    if (input.value !== display) {
      input.value = display
      const caret = groupedNumberCaret(display, offset)
      input.setSelectionRange(caret, caret)
    }
    validate(input, raw)
    if (value === undefined) setUncontrolledValue(raw)
    onValueChange?.(raw)
  }

  return <input {...props} name={name} ref={ref} type="text" data-grouped-number="" inputMode={inputMode} value={formatted} onChange={change}/>
}
