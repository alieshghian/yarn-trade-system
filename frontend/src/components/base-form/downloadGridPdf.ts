export type GridPdfData = { title: string; headings: string[]; rows: string[][]; direction?: 'rtl' | 'ltr' }

export function downloadGridFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export async function downloadGridPdf(report: GridPdfData, beforeDownload?: () => Promise<void>) {
  await document.fonts.ready
  const canvas = document.createElement('canvas')
  canvas.width = 1684
  canvas.height = 1190
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('PDF rendering is unavailable.')
  const pageSize = 25
  const tableWidth = canvas.width - 100
  ctx.font = '20px "Microsoft YaHei", "Noto Sans", sans-serif'
  const widths = report.headings.map((heading, index) => {
    let width = Math.max(64, ctx.measureText(heading).width + 16)
    for (const row of report.rows) width = Math.max(width, ctx.measureText(row[index] ?? '').width + 16)
    return Math.min(330, width)
  })
  const requestedWidth = widths.reduce((sum, width) => sum + width, 0)
  const actualWidths = widths.map(width => width * (tableWidth / requestedWidth))
  const rtl = report.direction === 'rtl'
  const starts = actualWidths.map((_width, index) => {
    const offset = actualWidths.slice(0, index).reduce((sum, width) => sum + width, 0)
    return rtl ? canvas.width - 60 - offset : 60 + offset
  })
  ctx.direction = report.direction ?? 'ltr'
  ctx.textAlign = 'start'
  const encoder = new TextEncoder()
  const chunks: ArrayBuffer[] = []
  const offsets = [0]
  let length = 0
  const appendBytes = (bytes: ArrayBuffer) => { chunks.push(bytes); length += bytes.byteLength }
  const append = (s: string) => appendBytes(encoder.encode(s).buffer)
  const object = (id: number, text: string, stream?: ArrayBuffer) => {
    offsets[id] = length
    append(id + ' 0 obj\n' + text)
    if (stream) { append('\nstream\n'); appendBytes(stream); append('\nendstream') }
    append('\nendobj\n')
  }
  const pages = Math.max(1, Math.ceil(report.rows.length / pageSize))
  append('%PDF-1.4\n')
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(2, '<< /Type /Pages /Count ' + pages + ' /Kids [' +
    Array.from({ length: pages }, (_, index) => (3 + index * 3) + ' 0 R').join(' ') + '] >>')
  for (let index = 0; index < pages; index++) {
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#143a36'
    ctx.font = 'bold 28px "Microsoft YaHei", "Noto Sans", sans-serif'
    ctx.textBaseline = 'middle'
    ctx.fillText(report.title + ' · ' + (index + 1) + ' / ' + pages, rtl ? canvas.width - 50 : 50, 57)
    const lines = [report.headings, ...report.rows.slice(index * pageSize, (index + 1) * pageSize)]
    for (const [rowIndex, cells] of lines.entries()) {
      const y = 95 + rowIndex * 40
      ctx.fillStyle = rowIndex === 0 ? '#dcebe4' : rowIndex % 2 ? '#f2f8f5' : '#ffffff'
      ctx.fillRect(50, y, canvas.width - 100, 40)
      ctx.font = (rowIndex ? '20px' : 'bold 20px') + ' "Microsoft YaHei", "Noto Sans", sans-serif'
      ctx.fillStyle = '#102a27'
      for (const [columnIndex, value] of cells.entries()) {
        ctx.fillText(value, starts[columnIndex], y + 20, Math.max(1, actualWidths[columnIndex] - 16))
      }
    }
    const image = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
      value => value ? resolve(value) : reject(new Error('PDF rendering failed.')), 'image/jpeg', 0.95))
    const id = 3 + index * 3
    const content = encoder.encode('q 842 0 0 595 0 0 cm /Im0 Do Q').buffer
    object(id, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im0 ' +
      (id + 1) + ' 0 R >> >> /Contents ' + (id + 2) + ' 0 R >>')
    object(id + 1, '<< /Type /XObject /Subtype /Image /Width 1684 /Height 1190 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + image.size + ' >>', await image.arrayBuffer())
    object(id + 2, '<< /Length ' + content.byteLength + ' >>', content)
  }
  const xref = length
  append('xref\n0 ' + offsets.length + '\n0000000000 65535 f \n' + offsets.slice(1).map(offset =>
    String(offset).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + offsets.length + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n')
  if (beforeDownload) await beforeDownload()
  downloadGridFile(new Blob(chunks, { type: 'application/pdf' }), report.title + '.pdf')
}
