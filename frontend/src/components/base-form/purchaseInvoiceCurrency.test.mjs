import test from 'node:test'
import assert from 'node:assert/strict'
import { purchaseInvoiceCurrency } from './purchaseInvoiceCurrency.ts'

test('uses the rounded invoice rate for the approved example', () => {
  assert.deepEqual(purchaseInvoiceCurrency(6.67, 110000), { agreedPercent: 11.4, effectiveRate: 7.43, totalUsd: 14804.85 })
  assert.equal(purchaseInvoiceCurrency(0, 100), null)
  assert.equal(purchaseInvoiceCurrency(6.67, -1), null)
})

test('approved adjustments and decimal midpoint rounding', () => {
  for (const [vat, expected] of [[13, 11.4], [12, 10.6], [11, 9.8], [10, 9]]) {
    assert.equal(purchaseInvoiceCurrency(6.67, 110000, vat).agreedPercent, expected)
  }
  assert.deepEqual(purchaseInvoiceCurrency(1.005, 1.01505, 0), { agreedPercent: -0.1, effectiveRate: 1, totalUsd: 1.02 })
  assert.equal(purchaseInvoiceCurrency(0.001, 1, 13), null)
})
