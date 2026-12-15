import { useEffect, useState } from 'react'
import { apiRequest, hasPermission } from './api'
import type { Language } from './i18n'
import { FormDocumentDialog } from './components/base-form/FormDocumentDialog'

type Center = { id: string, code: string, name: string, isActive: boolean }
type Warehouse = { id: string, code: string, name: string }
type Person = { id: string, personCode: string, displayName: string }
type Member = { centerId: string, viewTeam: boolean }
type Access = "None" | "Centers" | "AllCenters" | "Partner"
type Profile = { access: Access, memberships: Member[] }
type CenterForm = Omit<Center, 'id'> & {
  id?: string,
  kind?: string, handoverReference?: string, managerPersonId?: string | null, settlementPersonId?: string | null,
  warehouses: { warehouseId: string, canSell: boolean }[],
  customers: { customerId: string, showIdentity: boolean }[]
}
type Catalog = { centers: Center[], warehouses: Warehouse[] }

const path = '/api/users/business-scope'
const blankCenter: CenterForm = { code: '', name: '', isActive: true, warehouses: [], customers: [] }

export default function UserBusinessScope({ userId, persons, language, onClose }: {
  userId: string, persons: Person[], language: Language, onClose: () => void
}) {
  const fa = language === 'fa'
  const [catalog, setCatalog] = useState<Catalog>({ centers: [], warehouses: [] })
  const [profile, setProfile] = useState<Profile>()
  const [center, setCenter] = useState<CenterForm>()
  const [term, setTerm] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [dirty, setDirty] = useState(false)
  const reportError = (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause))
  const updateProfile = (next: Profile) => { setProfile(next); setDirty(true) }
  const updateCenter = (next: CenterForm) => { setCenter(next); setDirty(true) }

  useEffect(() => {
    const controller = new AbortController()
    void Promise.all([
      apiRequest<Catalog>(path, { signal: controller.signal }),
      apiRequest<Profile>(path + '/' + userId, { signal: controller.signal }),
    ]).then(([catalog, profile]) => {
      if (!controller.signal.aborted) { setCatalog(catalog); setProfile(profile) }
    }).catch(cause => { if (!controller.signal.aborted) reportError(cause) })
    return () => controller.abort()
  }, [userId])

  async function openCenter(id: string) {
    if (dirty) return
    setBusy(true)
    setError('')
    try { setCenter(id ? await apiRequest<CenterForm>(path + '/center/' + id) : blankCenter) }
    catch (cause) { reportError(cause) }
    finally { setBusy(false) }
  }

  const [uploaded,setUploaded]=useState('')
  async function attach(file?:File) {
    if(!file||!center?.id)return
    const close=center.kind==='Independent'
    if(!center.handoverReference?.trim()||(!close&&!center.managerPersonId)){setError('مرجع صورتجلسه و مدیر بعدی را بررسی کنید.');return}
    const data=new FormData()
    data.append('file',file);data.append('entityType','CenterHandover');data.append('entityId',center.id);data.append('documentType','Signed')
    data.append('description',JSON.stringify({reference:center.handoverReference,close,nextManager:close?null:center.managerPersonId,
      managerName:close?null:persons.find(p=>p.id===center.managerPersonId)?.displayName}))
    setBusy(true);setError('');setUploaded('')
    try{await apiRequest('/api/attachments',{method:'POST',body:data});setUploaded(center.id)}
    catch(e){reportError(e)}finally{setBusy(false)}
  }

  async function save() {
    if (busy || !profile) return false
    setBusy(true)
    setError('')
    try {
      if (center) {
        await apiRequest(path + '/center', { method: 'PUT', body: JSON.stringify(center) })
        setCatalog(await apiRequest<Catalog>(path))
        setCenter(undefined)
      } else {
        const payload = { ...profile, memberships: profile.access === "Centers" ? profile.memberships : [] }
        await apiRequest(path + '/' + userId, { method: 'PUT', body: JSON.stringify(payload) })
      }
      setDirty(false)
      return true
    } catch (cause) {
      reportError(cause)
      return false
    } finally { setBusy(false) }
  }

  const options: Record<Access,string> = { None: fa ? "بدون قلمرو" : "None", Centers: fa ? "مراکز تعیین‌شده" : "Assigned centers", AllCenters: fa ? "همهٔ مراکز" : "All centers", Partner: fa ? "قراردادهای شریک" : "Partner contracts" }
  const addable = term.trim() ? persons.filter(person =>
    !center?.customers.some(link => link.customerId === person.id) &&
    (person.personCode + ' ' + person.displayName).toLowerCase().includes(term.trim().toLowerCase())).slice(0, 30) : []

  return <FormDocumentDialog language={language} title={fa ? 'قلمرو مراکز فروش' : 'Sales center access'}
    onClose={onClose} dirty={dirty} onSave={() => {
      void save().then(saved => { if (saved) onClose() })
      return false
    }}>
    <div className="panel">
      {error && <p role="alert" className="form-message error-message">{error}</p>}
      {center ? <>
        <div className="person-form-grid">
          <label>{fa ? 'کد مرکز' : 'Center code'}<input required value={center.code} onChange={e => updateCenter({ ...center, code: e.target.value })} /></label>
          <label>{fa ? 'نام مرکز' : 'Center name'}<input required value={center.name} onChange={e => updateCenter({ ...center, name: e.target.value })} /></label>
          <label>{fa ? 'نوع مرکز' : 'Center type'}<select value={center.kind ?? 'Internal'} onChange={e => updateCenter({...center, kind:e.target.value,settlementPersonId:null})}>
            <option value="Internal">{fa?'داخلی':'Internal'}</option><option value="Independent">{fa?'عامل مستقل قراردادی یا پورسانتی':'Independent agent'}</option>
          </select></label>
          {(['managerPersonId','settlementPersonId'] as const).filter(key=>key==='managerPersonId'||center.kind==='Independent').map(key => <label key={key}>
            {key === 'managerPersonId' ? (fa?'مدیر مرکز':'Manager') : (fa?'طرف تسویه':'Settlement party')}
            <select value={center[key] ?? ''} onChange={e => updateCenter({...center,[key]:e.target.value || null})}>
              <option value="">—</option>
              {persons.map(p => <option key={p.id} value={p.id}>{p.personCode} · {p.displayName}</option>)}
            </select></label>)}
          {center.id && (center.kind==='Internal'||!center.isActive) && <label>{fa?'مرجع صورتجلسه حسابرسی، تسویه و تحویل رسمی هنگام تغییر مدیر':'Audited handover reference on manager change'}
            <input maxLength={200} value={center.handoverReference??''} onChange={e=>updateCenter({...center,handoverReference:e.target.value})}/></label>}
          {center.id&&center.handoverReference&&hasPermission('commerce.upload')&&<label>صورتجلسه امضاشده
            <input type="file" accept=".jpg,.jpeg,.png,.pdf" disabled={busy} onChange={e=>void attach(e.target.files?.[0])}/>
            {uploaded===center.id&&<span>پیوست ثبت شد. تأیید مستقل مالی لازم است.</span>}</label>}
          <label><input type="checkbox" checked={center.isActive} onChange={e => updateCenter({ ...center, isActive: e.target.checked })} />{fa ? 'فعال' : 'Active'}</label>
        </div>
        <fieldset><legend>{fa ? 'انبارهای مجاز' : 'Allowed warehouses'}</legend>
          {catalog.warehouses.map(warehouse => {
            const link = center.warehouses.find(x => x.warehouseId === warehouse.id)
            const rest = center.warehouses.filter(x => x.warehouseId !== warehouse.id)
            return <div key={warehouse.id}>
              <label><input type="checkbox" checked={!!link} onChange={e => updateCenter({ ...center, warehouses: e.target.checked ? [...rest, { warehouseId: warehouse.id, canSell: false }] : rest })} />{warehouse.code} · {warehouse.name}</label>
              {link && <label><input type="checkbox" checked={link.canSell} onChange={e => updateCenter({ ...center, warehouses: [...rest, { ...link, canSell: e.target.checked }] })} />{fa ? 'مجوز فروش' : 'Can sell'}</label>}
            </div>
          })}
        </fieldset>
        <fieldset><legend>{fa ? 'مشتریان مرکز' : 'Center customers'}</legend>
          <label>{fa ? 'جست‌وجوی مشتری' : 'Find customer'}<input type="search" value={term} onChange={e => setTerm(e.target.value)} /></label>
          {addable.map(person => <button key={person.id} type="button" onClick={() => {
            updateCenter({ ...center, customers: [...center.customers, { customerId: person.id, showIdentity: false }] })
            setTerm('')
          }}>{person.personCode} · {person.displayName}</button>)}
          {center.customers.map(link => {
            const person = persons.find(x => x.id === link.customerId)
            const rest = center.customers.filter(x => x.customerId !== link.customerId)
            return <div key={link.customerId}>
              <span>{person?.displayName ?? link.customerId}</span>
              <label><input type="checkbox" checked={link.showIdentity} onChange={e => updateCenter({ ...center, customers: [...rest, { ...link, showIdentity: e.target.checked }] })} />{fa ? 'نمایش هویت' : 'Show identity'}</label>
              <button type="button" onClick={() => updateCenter({ ...center, customers: rest })}>{fa ? 'برداشتن دسترسی' : 'Remove access'}</button>
            </div>
          })}
        </fieldset>
      </> : profile && <>
        <label>{fa ? 'قلمرو کاربر' : 'User data scope'}<select value={profile.access}
          onChange={e => updateProfile({ ...profile, access: e.target.value as Access })}>
          {Object.entries(options).map(([access, label]) => <option key={access} value={access}>{label}</option>)}
        </select></label>
        <fieldset><legend>{fa ? 'مراکز فروش' : 'Sales centers'}</legend>
          {catalog.centers.map(item => {
            const link = profile.memberships.find(x => x.centerId === item.id)
            const rest = profile.memberships.filter(x => x.centerId !== item.id)
            return <div key={item.id}>
              {profile.access === "Centers" && <label><input type="checkbox" disabled={!item.isActive && !link} checked={!!link}
                onChange={e => updateProfile({ ...profile, memberships: e.target.checked ? [...rest, { centerId: item.id, viewTeam: false }] : rest })} />{item.name}</label>}
              {profile.access === "Centers" && link && <label><input type="checkbox" checked={link.viewTeam}
                onChange={e => updateProfile({ ...profile, memberships: [...rest, { ...link, viewTeam: e.target.checked }] })} />{fa ? 'مشاهده فروش مرکز' : 'View center sales'}</label>}
              <button type="button" disabled={busy || dirty} onClick={() => void openCenter(item.id)}>{fa ? 'تنظیم' : 'Configure'} {item.name}</button>
            </div>
          })}
          <button type="button" disabled={busy || dirty} onClick={() => void openCenter('')}>{fa ? 'مرکز جدید' : 'New center'}</button>
        </fieldset>
      </>}
      <div className="shortcut-bar"><button type="button" className="primary" disabled={busy || !dirty}
        onClick={() => void save()}>{fa ? 'ذخیره' : 'Save'}</button>
        {center && <button type="button" disabled={busy} onClick={() => { setCenter(undefined); setDirty(false); setError('') }}>{fa ? 'بازگشت' : 'Back'}</button>}</div>
    </div>
  </FormDocumentDialog>
}
