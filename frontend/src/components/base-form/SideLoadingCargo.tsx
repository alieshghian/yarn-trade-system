import { useId } from 'react'
import type { InvoiceCargoRow } from './invoiceContainerBinding'
import { blockRegistry } from './container-loading/blockRegistry'

const packagingArtwork = { گونی: 'SACK', کارتن: 'CARTON', پالت: 'PALLET', SACK: 'SACK', CARTON: 'CARTON', PALLET: 'PALLET' } as const

/** A side elevation of the recorded CBM. Draw from the far wall towards the loading door. */
export function SideLoadingCargo({ rows = [], capacity, x, y, width, height, truck, onSelect }: {
  rows?: InvoiceCargoRow[]; capacity: number; x: number; y: number; width: number; height: number
  truck?: boolean; onSelect?: (id: string) => void
}) {
  const id = useId()
  const measured = rows.flatMap(row=>row.volume !== undefined && Number.isFinite(row.volume) && row.volume > 0 ? [{...row,volume:row.volume}] : [])
  const scale = width / Math.max(1, capacity, measured.reduce((sum, row) => sum + row.volume, 0))
  let right = x + width
  return <g>{measured.map((row, index) => {
    const length = row.volume * scale
    right -= length
    const category = packagingArtwork[row.packaging as keyof typeof packagingArtwork]
    const url = category ? blockRegistry[category].renderAssetUrl : undefined
    const pattern = id + '-cargo-' + index
    const cargoHeight = height * (category === 'PALLET' ? .74 : .96)
    const top = y + height - cargoHeight
    return <g key={row.id} data-side-cargo-row={row.id} data-truck-cargo-row={truck ? row.id : undefined}
      role={onSelect ? 'button' : undefined} tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect ? event=>{event.stopPropagation();onSelect(row.id)} : undefined}
      onKeyDown={onSelect ? event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();event.stopPropagation();onSelect(row.id)}} : undefined}>
      <title>{row.product} · {row.packaging} · {row.volume} CBM</title>
      {url && <defs><pattern id={pattern} width={Math.min(18,length)} height={cargoHeight} x={right} y={top} patternUnits="userSpaceOnUse">
        <image href={url} width={Math.min(18,length)} height={cargoHeight} preserveAspectRatio="none"/>
      </pattern></defs>}
      <rect x={right} y={top} width={length} height={cargoHeight} fill={url ? `url(#${pattern})` : '#a9b9b2'} stroke="#405c67" strokeWidth=".55"/>
    </g>
  })}</g>
}
