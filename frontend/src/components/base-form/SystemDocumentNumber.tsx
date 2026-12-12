type Props = {
  label: string
  value: string
  style?: React.CSSProperties
  placeholder?: string
  field?: string
  disabled?: boolean
  maxLength?: number
  onChange?: (value: string) => void
}

export function SystemDocumentNumber({label, value, style, placeholder, field, disabled, maxLength, onChange}: Props) {
  return <span className="system-document-number" data-system-document-number-field style={style}>
    <span data-document-number-label>{label.replace(/[:：]\s*$/, '')}:</span>
    <input data-system-document-number data-field={field} data-form-field-surface="single"
      aria-label={label} dir="ltr" readOnly={!onChange} disabled={disabled} value={value} placeholder={placeholder} maxLength={maxLength}
      onChange={onChange ? event => onChange(event.currentTarget.value) : undefined} />
  </span>
}
