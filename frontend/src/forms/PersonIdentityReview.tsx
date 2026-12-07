import { useEffect, useRef, useState } from 'react'
import { apiRequest, currentUserKey } from '../api'
import { BaseFormGridBoundary, type GridColumn } from '../components/base-form/BaseFormGridBoundary'
import type { Language } from '../i18n'

type Candidate = {
  id: string; personCode: string; displayName: string; jobCode: string | null; isActive: boolean;
  sameNationalCode: boolean; sameContact: boolean; sameName: boolean
}

export function PersonIdentityReview({ id, name, language, roleLabel, onOpen, onClose }: {
  id: string; name: string; language: Language; roleLabel: (code: string) => string; onOpen: (id: string) => void; onClose: () => void
}) {
  const [rows, setRows] = useState<Candidate[] | undefined>()
  const [error, setError] = useState('')
  const panel = useRef<HTMLElement>(null)
  const t = (fa: string, en: string, zh: string) => language === 'fa' ? fa : language === 'zh' ? zh : en
  const title = t('بررسی پرونده‌های مشابه', 'Review similar records', '查看相似档案')
  const reason = (row: Candidate) => [
    row.sameNationalCode && t('کد ملی یکسان', 'Same national ID', '相同身份证号'),
    row.sameContact && t('شماره تماس یکسان', 'Same phone number', '相同电话号码'),
    row.sameName && t('نام یکسان', 'Same name', '相同姓名'),
    !row.sameNationalCode && !row.sameContact && !row.sameName && t('پیشوند نام یکسان', 'Same name prefix', '姓名前缀相同'),
  ].filter(Boolean).join(' · ')
  const columns: GridColumn<Candidate>[] = [
    { id: 'code', label: t('کد شخص', 'Person code', '人员编号'), width: 120, type: 'text', value: row => row.personCode },
    { id: 'name', label: t('نام', 'Name', '姓名'), width: 190, type: 'text', value: row => row.displayName },
    { id: 'role', label: t('نقش', 'Role', '角色'), width: 120, type: 'text', value: row => roleLabel(row.jobCode ?? '') },
    { id: 'active', label: t('وضعیت', 'Status', '状态'), width: 90, type: 'text',
      value: row => row.isActive ? t('فعال', 'Active', '启用') : t('غیرفعال', 'Inactive', '停用') },
    { id: 'reason', label: t('دلیل پیشنهاد', 'Reason', '匹配原因'), width: 185, type: 'text', value: reason },
  ]
  useEffect(() => {
    const request = new AbortController()
    const previous = document.activeElement
    panel.current?.focus({ preventScroll: true })
    apiRequest<Candidate[]>('/api/master-data/persons/' + id + '/identity-candidates', { signal: request.signal })
      .then(result => { if (!request.signal.aborted) setRows(result) })
      .catch(reason => { if (!request.signal.aborted) setError(reason.message) })
    return () => {
      request.abort()
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true })
    }
  }, [id])
  return <aside ref={panel} tabIndex={-1} aria-label={title} className="person-identity-review panel" data-form-scope
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.defaultPrevented) { event.stopPropagation(); onClose() }
    }}>
    <header>
      <h3>{title} · {name}</h3>
      <button type="button" onClick={onClose} aria-label={t('بستن', 'Close', '关闭')}>×</button>
    </header>
    {error ? <p role="alert">{error}</p> : rows === undefined ? <p role="status">{t('در حال بررسی…', 'Reviewing…', '查询中…')}</p> :
      <BaseFormGridBoundary gridId="person-identity-candidates" language={language} title={title} columns={columns} rows={rows}
        columnPreferencesStorageKey={currentUserKey() + ':person-identity-candidates'}
        operational={{allowColumnReordering:true,protectExportSnapshot:true}}
        onRowDoubleClick={row => onOpen(row.id)}
        renderCell={(row, col) => col === 'code'
          ? <button type="button" onClick={() => onOpen(row.id)}><bdi>{row.personCode}</bdi></button>
          : columns.find(column => column.id === col)?.value(row)?.toString()}/>}
  </aside>
}
