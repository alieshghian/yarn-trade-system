import { ungroupNumber } from '../components/base-form/groupedNumber'

type BarcodeReader = {
  detect: (image: ImageBitmap) => Promise<{ rawValue: string }[]>
}

export async function readChequeSayad(files: readonly File[], signal: AbortSignal): Promise<string | undefined> {
  const { BarcodeDetector } = globalThis as typeof globalThis & { BarcodeDetector?: new () => BarcodeReader }
  if (!BarcodeDetector || signal.aborted) return
  const values = new Set<string>()
  try {
    const detector = new BarcodeDetector()
    // Photos also remain available as ordinary attachments when scanning is unavailable.
    for (const file of files.slice(0, 2)) {
      if (signal.aborted) return
      if (!file.type.startsWith('image/') || file.size > 10 * 1024 * 1024) continue
      const bitmap = await createImageBitmap(file)
      try {
        if (signal.aborted) return
        const codes = await detector.detect(bitmap)
        if (signal.aborted) return
        for (const { rawValue } of codes) {
          const value = ungroupNumber(rawValue.trim())
          if (/^\d{16}$/.test(value)) values.add(value)
        }
      } finally { bitmap.close() }
    }
  } catch { return }
  if (values.size === 1) return values.values().next().value
}
