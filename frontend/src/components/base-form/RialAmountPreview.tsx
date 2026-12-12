import {useLayoutEffect,useRef} from 'react'

const digits = new Intl.NumberFormat('fa-IR')
const scales = ['', 'هزار', 'میلیون', 'میلیارد', 'تریلیون', 'کوادریلیون']
const units = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه', 'ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده']
const tens = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود']
const hundreds = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد']

function tomanGroups(tomans: bigint) {
  const groups: string[] = []
  for (const scale of scales) {
    const group = Number(tomans % 1000n)
    tomans /= 1000n
    if (!group) continue
    const rest = group % 100
    const tail = rest < 20 ? units[rest] : [tens[Math.floor(rest / 10)], units[rest % 10]].filter(Boolean).join(' و ')
    const words = [hundreds[Math.floor(group / 100)], tail].filter(Boolean).join(' و ')
    groups.unshift([words, scale].filter(Boolean).join(' '))
  }
  return groups
}

export function useAnchoredFieldPreview(anchor: HTMLElement, viewport?: HTMLElement | null, topLayer = true) {
  const surface = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const popup = surface.current
    if (!popup) return
    if (topLayer) popup.showPopover()
    const place = () => {
      const field = anchor.getBoundingClientRect()
      const grid = viewport?.getBoundingClientRect()
      popup.style.visibility = grid && (field.bottom <= grid.top || field.top >= grid.bottom || field.right <= grid.left || field.left >= grid.right) ? 'hidden' : 'visible'
      const x = Math.max(8, Math.min(field.right - popup.offsetWidth, innerWidth - popup.offsetWidth - 8))
      const above = field.top - popup.offsetHeight - 8
      popup.style.left = `${x}px`
      popup.style.top = `${above >= 8 ? above : field.bottom + 8}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(popup)
    observer.observe(anchor)
    window.addEventListener('resize',place)
    window.addEventListener('scroll',place,true)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize',place)
      window.removeEventListener('scroll',place,true)
      if (topLayer && popup.matches(':popover-open')) popup.hidePopover()
    }
  },[anchor,viewport,topLayer])

  return surface
}

/** The Exora amount preview stays above the field and outside the form's layout. */
export function RialAmountPreview({amount,anchor,viewport}:{amount:string;anchor:HTMLInputElement;viewport?:HTMLElement|null}) {
  const surface = useAnchoredFieldPreview(anchor,viewport)
  const rials = BigInt(amount)
  const tomans = rials / 10n
  const [leading, ...rest] = tomanGroups(tomans)
  const remainder = rials % 10n

  return <div ref={surface} className="rial-amount-preview" popover="manual" dir="rtl" aria-hidden="true">
    <strong><bdi dir="ltr">{digits.format(rials)}</bdi> ریال</strong>
    {tomans > 0n && <div><b>{leading}</b>{rest.length > 0 && ' و ' + rest.join(' و ')} تومان
      {remainder > 0n && ' و ' + digits.format(remainder) + ' ریال'}</div>}
  </div>
}
