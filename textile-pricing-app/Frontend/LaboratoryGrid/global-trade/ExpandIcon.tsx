export function ExpandIcon({ expanded }: { expanded: boolean }) {
  return <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {expanded
      ? <path d="M9 4v5H4m16 0h-5V4m0 16v-5h5M4 15h5v5" />
      : <path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5" />}
  </svg>
}
