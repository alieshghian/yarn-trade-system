export function ungroupNumber(value: string) {
  return value.replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 1776))
    .replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 1632))
    .replace(/[,٬]/g, '').replace(/٫/g, '.').trim()
}

export function groupNumber(value: string) {
  const raw = ungroupNumber(value)
  return raw.replace(/^([+-]?)(\d+)/, (_text, sign: string, integer: string) =>
    sign + integer.replace(/\B(?=(\d{3})+(?!\d))/g, ','))
}

export function groupedNumberCaret(text: string, offset: number) {
  let cursor = 0
  for (let index = 0; index < offset && cursor < text.length; index++) {
    while (text[cursor] === ',') cursor++
    cursor++
  }
  return cursor
}
