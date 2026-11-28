/** CNY per USD. The agreement adjustment is measured in percentage points. */
const agreedAdjustmentNumerator = 10442477876106n
const agreedAdjustmentDenominator = 100000000000000n

function decimalRatio(value: number): readonly [bigint, bigint] | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(String(value))
  if (!match) return null
  const fraction = match[2] ?? ''
  return [BigInt(match[1] + fraction), 10n ** BigInt(fraction.length)]
}

function roundAwayFromZero(numerator: bigint, denominator: bigint): bigint {
  const absolute = numerator < 0n ? -numerator : numerator
  const rounded = (absolute * 2n + denominator) / (denominator * 2n)
  return numerator < 0n ? -rounded : rounded
}

/** Exact decimal arithmetic until display; operational finalization is server-authoritative. */
export function purchaseInvoiceCurrency(referenceRate: number, totalCny: number, vatPercent = 13) {
  const rate = decimalRatio(referenceRate)
  const amount = decimalRatio(totalCny)
  const vat = decimalRatio(vatPercent)
  if (!rate || !amount || !vat || rate[0] === 0n || vat[0] > 100n * vat[1]) return null

  const grossVatBase = 100n * vat[1] + vat[0]
  const percentTenths = roundAwayFromZero(
    (100n * vat[0] * agreedAdjustmentDenominator - agreedAdjustmentNumerator * grossVatBase) * 10n,
    grossVatBase * agreedAdjustmentDenominator,
  )
  const rateCents = roundAwayFromZero(rate[0] * (1000n + percentTenths), rate[1] * 10n)
  if (rateCents <= 0n) return null
  const usdCents = roundAwayFromZero(amount[0] * 10000n, amount[1] * rateCents)
  return { agreedPercent: Number(percentTenths) / 10, effectiveRate: Number(rateCents) / 100, totalUsd: Number(usdCents) / 100 }
}
