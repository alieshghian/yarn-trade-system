import assert from 'node:assert/strict'
import test from 'node:test'
import { groupNumber, groupedNumberCaret, ungroupNumber } from './groupedNumber.ts'

test('preserves the sign, decimal scale and numeric precision while grouping', () => {
  for (const [raw, display] of [['', ''], ['300', '300'], ['19000', '19,000'], ['-2055000.0400', '-2,055,000.0400'], ['123456789012345678.5', '123,456,789,012,345,678.5']]) {
    assert.equal(groupNumber(raw), display)
    assert.equal(ungroupNumber(display), raw)
  }
  assert.equal(groupNumber('۱۹٬۰۰۰٫۵'), '19,000.5')
  assert.equal(groupNumber('١٩٠٠٠٫٥'), '19,000.5')
})

test('caret mapping skips thousands separators without skipping digits', () => {
  assert.equal(groupedNumberCaret('19,000.5', 2), 2)
  assert.equal(groupedNumberCaret('19,000.5', 3), 4)
  assert.equal(groupedNumberCaret('19,000.5', 7), 8)
})
