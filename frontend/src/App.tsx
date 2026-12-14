import { purchaseOrderTitle } from './forms/purchaseOrderKind'
import { DatePageScope } from './components/base-form/DatePageScope'
import { restoredPreview } from './restoredPreview'
import { purchaseDeploymentEnabled } from './components/base-form/formIntegrationRegistry'
import {ComponentListProvider} from './components/base-form/ComponentListContext'
import { applyDesignTheme, type ThemeDocument } from './components/base-form/themeDesignSystem'
import { FormEvent, Suspense, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { api, apiRequest, isConcurrencyConflict, withRowVersion, authenticationRequest, type EmailChallenge, isAuthenticated, login, logout, setAccessPermissions, tryDevelopmentSession, verifyEmail } from './api'
import { Language, languageNames, loginText, text } from './i18n'
import type { UserPreferences } from './UserSettingsPage'
import { formatPersianDate } from './persianDate'
import NavigationSidebar from './NavigationSidebar'
import { purchaseEntryKinds, purchaseEntryTitle, type PurchaseEntryKind } from './forms/purchaseEntryKind'
import {InvoiceOpeningFrame} from './forms/InvoiceOpeningFrame'
import { OperationalLayoutCanvas, operationalLayoutUrl } from './components/base-form/OperationalLayoutCanvas'
import { laboratoryPreview } from './laboratoryPreview'
import {CustomerReceiptRoute} from './forms/CustomerReceiptRoute'
import { retryablePage, WorkspacePageBoundary } from './WorkspacePageBoundary'
import { icons, type MenuKey } from './navigation'
import type { DashboardPurchase } from './forms/DashboardPurchasesGrid'

const TreasuryAccountsPage = retryablePage(() => import('./forms/TreasuryAccountsPage'))
const PaymentPage = retryablePage(() => import('./forms/PaymentPage'))
const DispatchOrderPage = retryablePage(() => import('./forms/DispatchOrderPage'))
const PersonsPage = retryablePage(() => import('./PersonsPage'))
const ProductGroupOperationalPage = retryablePage(() => import('./forms/ProductGroupOperationalPage').then(module => ({default:module.ProductGroupOperationalPage})))
const WarehousesPage = retryablePage(() => import('./WarehousesPage'))
const BrandsPage = retryablePage(() => import('./BrandsPage'))
const FormLaboratoryPage = retryablePage(() => import('./FormLaboratoryPage'))
const YarnsPage = retryablePage(() => import('./forms/YarnsOperationalRoute'))
const PurchaseOrdersPage = retryablePage(() => import('./PurchaseOrdersPage'))
const SaleEntryPage = retryablePage(() => import('./forms/SaleEntryPage').then(module=>({default:memo(module.default)})))
const CommercePage = retryablePage(() => import('./CommercePage'))
const ShipmentJourneyWorkspace = retryablePage(() => import('./forms/ShipmentJourneyWorkspace'))
const ShipmentContainerReport = retryablePage(() => import('./forms/ShipmentContainerReport'))
const YarnPurchaseRegisteredPreview = retryablePage(() => import('./forms/YarnPurchaseRegisteredPreview').then(module => ({default: memo(module.YarnPurchaseRegisteredPreview)})))
const YarnPurchasePage = retryablePage(() => import('./forms/YarnPurchasePhaseOnePreview').then(module => ({ default: module.YarnPurchasePhaseOnePreview })))
// A failed native ESM fetch is remembered by URL for the lifetime of a development tab.
let reportRetry = 0
const TradeBalances = retryablePage(() => import('./forms/TradeBalances'), import.meta.env.DEV ? () => {
  const url = new URL('./forms/TradeBalances.tsx', import.meta.url)
  url.searchParams.set('retry', String(++reportRetry))
  return import(/* @vite-ignore */ url.href)
} : undefined)
const CheckCirculationReport = retryablePage(() => import('./forms/CheckCirculationReport'))
const YarnPartnerReportPage = retryablePage(() => import('./forms/YarnPartnerReport').then(module => ({ default: module.YarnPartnerReport })))
const UsersPage = retryablePage(() => import('./UsersPage'))
const UserSettingsPage = retryablePage(() => import('./UserSettingsPage'))
const DataBackupPage = retryablePage(() => import('./DataBackupPage'))
const BusinessContractPage = retryablePage(() => import('./BusinessContractPage'))
const DashboardPurchasesGrid = retryablePage(() => import('./forms/DashboardPurchasesGrid'))

const retryPages: Partial<Record<MenuKey, () => void>> = {
  treasury: TreasuryAccountsPage.retry, persons: PersonsPage.retry, productGroups: ProductGroupOperationalPage.retry,
  warehouses: WarehousesPage.retry, brands: BrandsPage.retry, formLaboratory: FormLaboratoryPage.retry, yarns: YarnsPage.retry,
  purchaseOrders: PurchaseOrdersPage.retry, commerce: CommercePage.retry, dispatchOrders: DispatchOrderPage.retry, finance: CustomerReceiptRoute.retry, payments: PaymentPage.retry, users: UsersPage.retry,
  reports: TradeBalances.retry, inventory: TradeBalances.retry, checks: CheckCirculationReport.retry,
  partners: () => { TradeBalances.retry(); YarnPartnerReportPage.retry() },
  settings: UserSettingsPage.retry, dataBackup: DataBackupPage.retry, businessContract: BusinessContractPage.retry, dashboard: DashboardPurchasesGrid.retry
}

type PurchasePage = { items: DashboardPurchase[], total: number }
type WorkItem = { rowVersion?: string, id: string, category: string, summary: string, title: string, description: string, severity: 'Urgent' | 'Warning' | 'Info', target: string, entityId: string, assignedAtUtc: string, viewedAtUtc?: string, actionStartedAtUtc?: string, slaHours: number }
type MaintenanceNotice = { id: string, requesterName: string, requesterRoles: string, operation: 'Backup' | 'Restore', reason: string, estimatedMinutes: number, createdAtUtc: string, expiresAtUtc: string }
type Access = { id: string, email: string, displayName: string, preferredLanguage: string, sessionTimeoutMinutes: number, theme: UserPreferences['theme'], compactMode: boolean, fontFamily: UserPreferences['fontFamily'], fontSize: UserPreferences['fontSize'], roles: string[], permissions: string[] }

const workspaceStateKey = 'global-trade-workspace-v1'
const workspaceMenuKeys: MenuKey[] = ['dashboard', 'persons', 'brands', 'warehouses', 'treasury', 'productGroups', 'formLaboratory', 'yarns', 'purchaseOrders', 'commerce', 'purchases', 'inventory', 'sales', 'dispatchOrders', 'shipmentLoading', 'shipmentClearance', 'containerReport', 'finance', 'payments', 'checks', 'partners', 'reports', 'users', 'dataBackup', 'businessContract', 'settings']

type PurchaseTab = 'commerce' | `commerce:${PurchaseEntryKind}`
type OrderTab = `purchaseOrders:${PurchaseEntryKind}`
type WorkspaceTab = MenuKey | PurchaseTab | OrderTab
const orderTabs = purchaseEntryKinds.map(kind => ('purchaseOrders:' + kind) as OrderTab)
const orderKindForTab = (tab: WorkspaceTab) => tab.startsWith('purchaseOrders:') ? tab.slice('purchaseOrders:'.length) as PurchaseEntryKind : undefined
const purchaseTabs: PurchaseTab[] = ['commerce', ...purchaseEntryKinds.map(kind => ('commerce:' + kind) as PurchaseTab)]
const workspaceTabs = new Set<WorkspaceTab>([...workspaceMenuKeys, ...purchaseTabs, ...orderTabs])
const isPurchaseTab = (tab: WorkspaceTab): tab is PurchaseTab => purchaseTabs.includes(tab as PurchaseTab)
const purchaseKindForTab = (tab: WorkspaceTab) => tab.startsWith('commerce:') ? tab.slice('commerce:'.length) as PurchaseEntryKind : undefined
const routeForTab = (tab: WorkspaceTab): MenuKey => isPurchaseTab(tab) ? 'commerce' : orderKindForTab(tab) ? 'purchaseOrders' : tab as MenuKey

function readWorkspaceState(): { active: WorkspaceTab, openTabs: WorkspaceTab[] } {
  try {
    const stored = JSON.parse(sessionStorage.getItem(workspaceStateKey) ?? 'null') as { active?: unknown, openTabs?: unknown } | null
    const openTabs = Array.isArray(stored?.openTabs) ? stored.openTabs.filter((key): key is WorkspaceTab => workspaceTabs.has(key as WorkspaceTab)) : []
    const tabs = openTabs.length ? openTabs : ['dashboard' as MenuKey]
    const active = typeof stored?.active === 'string' && tabs.includes(stored.active as WorkspaceTab) ? stored.active as WorkspaceTab : tabs[tabs.length - 1]
    return { active, openTabs: tabs }
  } catch { return { active: 'dashboard', openTabs: ['dashboard'] } }
}

const authenticationLink = new URLSearchParams(location.hash.slice(1))
const activationToken = authenticationLink.get('activate')
const recoveryToken = authenticationLink.get('reset')
if (activationToken || recoveryToken) history.replaceState(null, '', location.pathname + location.search)
const isLanguage = (value: string): value is Language => value === 'fa' || value === 'en' || value === 'zh'

function revealWorkspaceTab(strip: HTMLDivElement | null, requestedTab?: WorkspaceTab) {
  const active = strip?.querySelector<HTMLButtonElement>('.active')
  if (!strip || !active || !strip.clientWidth || (requestedTab && active.dataset.workspaceRoute !== requestedTab)) return
  const tab = active.getBoundingClientRect()
  const left = strip.getBoundingClientRect().left + strip.clientLeft
  const right = left + strip.clientWidth
  const distance = tab.left < left ? tab.left - left : tab.right > right ? tab.right - right : 0
  if (distance) strip.scrollBy({ left: distance, behavior: 'instant' })
}

export default function App() {
  const laboratoryRoute = laboratoryPreview && workspaceTabs.has(laboratoryPreview.route as WorkspaceTab) ? laboratoryPreview.route as WorkspaceTab : undefined
  const demoMode = laboratoryPreview ? laboratoryPreview.demoMode : new URLSearchParams(location.search).get('demo') === '1'
  const [language, setLanguage] = useState<Language>(() => (localStorage.getItem('language') as Language) || 'fa')
  const [themeDocument, setThemeDocument] = useState<ThemeDocument | null>(null)
  const [requestedDesign, setRequestedDesign] = useState<{id:string;sequence:number}>()
  const [laboratoryPurchaseAccount, setLaboratoryPurchaseAccount] = useState<string>()
  const handledDesignLink = useRef<string | undefined>(undefined)
  const receiptCloseGuard=useRef<(()=>Promise<boolean>)|null>(null)
  const registerReceiptCloseGuard=useCallback((guard:(()=>Promise<boolean>)|null)=>{receiptCloseGuard.current=guard},[])
  const laboratoryCloseGuard = useRef<(()=>Promise<boolean>)|null>(null)
  const registerLaboratoryCloseGuard = useCallback((guard:(()=>Promise<boolean>)|null)=>{laboratoryCloseGuard.current=guard},[])
  const [theme, setTheme] = useState<UserPreferences['theme']>(() => (localStorage.getItem('theme') as UserPreferences['theme']) || 'system')
  const [compactMode, setCompactMode] = useState(() => localStorage.getItem('compact-mode') === '1')
  const [sessionTimeoutMinutes, setSessionTimeoutMinutes] = useState(() => Number(localStorage.getItem('session-timeout')) || 30)
  const [fontFamily, setFontFamily] = useState<UserPreferences['fontFamily']>(() => (localStorage.getItem('font-family') as UserPreferences['fontFamily']) || 'vazirmatn')
  const [fontSize, setFontSize] = useState<UserPreferences['fontSize']>(() => (localStorage.getItem('font-size') as UserPreferences['fontSize']) || 'normal')
  const [savedWorkspace] = useState(readWorkspaceState)
  const [activeTab, setActive] = useState<WorkspaceTab>(savedWorkspace.active)
  const active = routeForTab(activeTab)
  const [openTabs, setOpenTabs] = useState<WorkspaceTab[]>(savedWorkspace.openTabs)
  const tabsRef = useRef<HTMLDivElement>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(() => localStorage.getItem('sidebar-collapsed') === '1')
  const [purchaseCreating, setPurchaseCreating] = useState<Partial<Record<PurchaseTab, boolean>>>({})
  const [purchaseSidebarOpen, setPurchaseSidebarOpen] = useState(false)
  const [returnToPurchase, setReturnToPurchase] = useState(false)
  const [selectedDispatch,setSelectedDispatch]=useState<{id:string;request:number;evidence?:boolean}>()
  const [selectedSale,setSelectedSale]=useState<{id:string;request:number}>()
  const [saleCreating,setSaleCreating]=useState(false)
  const purchaseEntryActive = active==='sales'&&saleCreating || isPurchaseTab(activeTab) && Boolean(purchaseCreating[activeTab])
  const visibleSidebarCollapsed = purchaseEntryActive ? !purchaseSidebarOpen : sidebarCollapsed
  const purchaseCreateHandlers = useMemo(() => new Map(purchaseTabs.map(tab => [tab, (creating: boolean) => {
    setPurchaseCreating(current => ({ ...current, [tab]: creating }))
    if (creating) setPurchaseSidebarOpen(false)
  }])), [])
  const [authenticated, setAuthenticated] = useState(!activationToken && !recoveryToken && (isAuthenticated() || demoMode || !!laboratoryRoute))
  const [visitedTabs, setVisitedTabs] = useState<WorkspaceTab[]>([])
  const [authNotice, setAuthNotice] = useState('')
  const [reauthRequired,setReauthRequired]=useState(false)
  const [bootstrapError,setBootstrapError]=useState('')
  const [bootstrapAttempt,setBootstrapAttempt]=useState(0)
  const [languageNotice, setLanguageNotice] = useState('')
  const [explicitLoginLanguage, setExplicitLoginLanguage] = useState<Language>()
  const [access, setAccess] = useState<Access | undefined>(() => laboratoryRoute && laboratoryPreview ? {
    id: 'laboratory', email: '', displayName: '', roles: ['Administrator'], permissions: laboratoryPreview.permissions,
    preferredLanguage: language, sessionTimeoutMinutes, theme, compactMode, fontFamily, fontSize,
  } : undefined)
  const [purchases, setPurchases] = useState<DashboardPurchase[]>([])
  const [workItems, setWorkItems] = useState<WorkItem[]>([])
  const [workDrawerOpen, setWorkDrawerOpen] = useState(false)
  const [expandedWorkItem, setExpandedWorkItem] = useState<string>()
  const [commerceTarget, setCommerceTarget] = useState<{ id: string, request: number }>()
  const [purchaseReplacement, setPurchaseReplacement] = useState(laboratoryPreview?.purchaseReplacement ?? false)
  const registeredPurchasePreview = laboratoryPreview?.registeredPurchase ?? (import.meta.env.DEV && !demoMode && access?.roles.includes('Administrator')
    && (restoredPreview || location.hostname === '127.1.0.1' && ['5173','5175'].includes(location.port))
    && new URLSearchParams(location.search).get('legacyPurchase') !== '1')
  const purchasePublished = laboratoryPreview?.purchasePublished ?? Boolean(registeredPurchasePreview && restoredPreview && access?.permissions.includes('commerce.view')
    && access.permissions.includes('purchases.view') && purchaseDeploymentEnabled())
  const laboratoryPurchaseOpen = purchasePublished && laboratoryPurchaseAccount === access?.id
  const openLaboratoryPurchase = useCallback(() => {
    setRequestedDesign(undefined)
    setLaboratoryPurchaseAccount(access?.id)
  }, [access?.id])
  const closeLaboratoryPurchase = useCallback(() => setLaboratoryPurchaseAccount(undefined), [])
  const dispatchPricingPreview = Boolean(registeredPurchasePreview && restoredPreview)
  const dispatchIssuePreview = import.meta.env.DEV && !demoMode && restoredPreview
  const workItemsPath = dispatchIssuePreview
    ? '/api/work-items?dispatchIssue=true' + (dispatchPricingPreview ? '&dispatchPricing=true' : '')
    : '/api/work-items'
  useEffect(()=>{
    if(!registeredPurchasePreview || !restoredPreview)return
    const request=new AbortController()
    const idle=window.setTimeout(()=>{
      void import('./forms/SaleEntryPage').catch(()=>{})
      if(access?.permissions.includes('commerce.view')||access?.permissions.includes('sales.view'))
        void import('./forms/YarnPurchaseRegisteredPreview').then(page=>page.prepareInvoiceDesign(request.signal)).catch(()=>{})
    },250)
    return ()=>{window.clearTimeout(idle);request.abort()}
  },[registeredPurchasePreview,access])
  const [purchasePartnerReport, setPurchasePartnerReport] = useState(laboratoryPreview?.purchasePartnerReport ?? false)
  const [actioningWorkItem, setActioningWorkItem] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [maintenanceNotice, setMaintenanceNotice] = useState<MaintenanceNotice | null>(null)
  const languageSaveQueue = useRef<Promise<void>>(Promise.resolve())
  const languageChangeSequence = useRef(0)
  const t = text[language]
  const tabTitle = (tab: WorkspaceTab) => {
    const orderKind = orderKindForTab(tab)
    if (orderKind) return purchaseOrderTitle(orderKind, language)
    const kind = purchaseKindForTab(tab)
    return kind ? purchaseEntryTitle(kind, language) : t[routeForTab(tab)]
  }
  const dir = language === 'fa' ? 'rtl' : 'ltr'
  const allMenus = useMemo(() => ['dashboard', 'persons', 'brands', 'warehouses', 'treasury', 'productGroups', 'formLaboratory', 'yarns', 'purchaseOrders', 'commerce', 'purchases', 'inventory', 'sales', 'dispatchOrders', 'shipmentLoading', 'shipmentClearance', 'containerReport', 'finance', 'payments', 'checks', 'partners', 'reports', 'users', 'dataBackup', 'businessContract', 'settings'] as const, [])
  const menu = useMemo(() => allMenus.filter(key => (key !== 'formLaboratory' || demoMode || access?.roles.includes('Administrator')) && (!['shipmentLoading','shipmentClearance','containerReport'].includes(key) || restoredPreview && !demoMode) && (!['dispatchOrders','payments'].includes(key) || (import.meta.env.DEV && restoredPreview)) && (demoMode || key === 'settings' || (!access ? key === 'dashboard' : (restoredPreview && key === 'reports' && access.permissions.includes('inventory.view') || (!['shipmentLoading','containerReport'].includes(key) || access.permissions.includes('purchases.view')) && access.permissions.includes(key === 'dispatchOrders' || key === 'shipmentClearance' ? 'inventory.view' : key === 'shipmentLoading' || key === 'containerReport' ? 'commerce.view' : key === 'businessContract' ? 'settings.view' : (key === 'payments' || key === 'treasury') ? 'finance.view' : `${key}.view`))))), [allMenus, access, demoMode])
  useEffect(() => {
    if (laboratoryRoute) return
    setPurchaseReplacement(false)
    setPurchasePartnerReport(false)
    if (!import.meta.env.DEV || !access || demoMode) return
    const params = new URLSearchParams(location.search)
    if (params.get('form') === 'finance' && access.permissions.includes('finance.view')) {
      setOpenTabs(current => current.includes('finance') ? current : [...current, 'finance'])
      setActive('finance')
    }
    if (params.get('form')==='dispatchOrders' && restoredPreview && access.permissions.includes('inventory.view')) {
      setOpenTabs(current=>current.includes('dispatchOrders')?current:[...current,'dispatchOrders'])
      setActive('dispatchOrders')
    }
    if (params.get('form')==='sales' && restoredPreview && access.permissions.includes('sales.view')) {
      setOpenTabs(current=>current.includes('sales')?current:[...current,'sales'])
      setActive('sales')
    }
    if (params.get('form') === 'commerce' && access.permissions.includes('commerce.view')) {
      setOpenTabs(current => current.includes('commerce') ? current : [...current, 'commerce'])
      setActive('commerce')
    }
    const abort = new AbortController()
    if (access.roles.includes('Partner')) {
      void apiRequest<{ enabled: boolean }>('/api/yarn-purchase-phase1/partner/readiness', { signal: abort.signal }).then(value => {
        if (!abort.signal.aborted) setPurchasePartnerReport(value.enabled)
      }).catch(() => {})
      return () => abort.abort()
    }
    if (!access.roles.includes('Administrator')) return
    if (params.get('legacyPurchase') === '1') return
    void import('./forms/yarnPurchaseRelease').then(release => release.yarnPurchaseAvailable(abort.signal))
      .then(enabled => {
        if (abort.signal.aborted) return
        setPurchaseReplacement(enabled)
      }).catch(() => {})
    return () => abort.abort()
  }, [access, demoMode])
  // هر فرم فقط کارتابل فعالیت مرتبط با خودش را نمایش می‌دهد؛ نقش مقصد در API کنترل می‌شود.
  const currentWorkItems = useMemo(() => workItems.filter(item => item.target === active ||
    (item.category === 'DispatchPricing' && active === 'dashboard' && dispatchPricingPreview && menu.includes('sales')) ||
    (item.target === 'dispatchOrders' && menu.includes('dispatchOrders') && (active === 'dashboard' ||
      (active === 'inventory' && (item.id.startsWith('dispatch-warehouse:') || item.id.startsWith('dispatch-warehouse-issue:'))) ||
      (active === 'sales' && (item.id.startsWith('dispatch-sales:') || item.id.startsWith('dispatch-sales-draft:') || item.category === 'DispatchEvidence'))))), [workItems, active, menu, dispatchPricingPreview])
  const pendingWorkItems = currentWorkItems.filter(item => !item.actionStartedAtUtc)
  const pendingWorkItemCount = pendingWorkItems.length
  const commerceOrderCount = workItems.filter(item => item.category === 'CommerceOrder' && !item.actionStartedAtUtc).length

  useEffect(() => {
    setVisitedTabs(current => {
      const next = authenticated ? current.filter(key => openTabs.includes(key)) : []
      if (authenticated && openTabs.includes(activeTab) && !next.includes(activeTab)) next.push(activeTab)
      return next.length === current.length && next.every((key, index) => key === current[index]) ? current : next
    })
  }, [activeTab, openTabs, authenticated])

  function openForm(key: WorkspaceTab) {
    if (!menu.includes(routeForTab(key))) return
    if (purchaseKindForTab(key) && !purchasePublished) return
    setReturnToPurchase(false)
    setOpenTabs(current => current.includes(key) ? current : [...current, key])
    revealWorkspaceTab(tabsRef.current, key)
    setActive(key)
  }

  function openPurchaseKind(kind: PurchaseEntryKind) {
    openForm('commerce:' + kind as PurchaseTab)
  }

  useEffect(() => {
    if (!authenticated || demoMode || laboratoryRoute) { setThemeDocument(null); return }
    setThemeDocument(null)
    let alive = true
    const read = () => { void apiRequest<ThemeDocument>('/api/design-system/themes').then(value => { if (alive) setThemeDocument(value) }).catch(() => { if (alive) setThemeDocument(null) }) }
    read(); window.addEventListener('design-system-theme-updated', read)
    return () => { alive = false; window.removeEventListener('design-system-theme-updated', read) }
  }, [authenticated, demoMode, access?.id])
  useEffect(() => { applyDesignTheme(document.documentElement, theme, authenticated ? themeDocument : null) }, [theme, themeDocument, authenticated])
  useEffect(() => {
    const open = (event: Event) => { const route = (event as CustomEvent<MenuKey>).detail; if (import.meta.env.DEV && menu.includes(route)) openForm(route) }
    window.addEventListener('open-operational-form', open)
    return () => window.removeEventListener('open-operational-form', open)
  }, [menu])
  useEffect(() => {
    const openDesignLink = () => {
      const id = new URL(location.href).searchParams.get('formDesign')
      if (!id) { handledDesignLink.current = undefined; return }
      const requestKey = `${access?.id ?? 'demo'}:${id}`
      if (!authenticated || !menu.includes('formLaboratory') || !(demoMode || access?.roles.includes('Administrator')) || handledDesignLink.current === requestKey) return
      handledDesignLink.current = requestKey
      openForm('formLaboratory')
      closeLaboratoryPurchase()
      setRequestedDesign({id, sequence: Date.now()})
    }
    openDesignLink()
    window.addEventListener('popstate', openDesignLink)
    return () => window.removeEventListener('popstate', openDesignLink)
  }, [authenticated, menu, access?.id, demoMode, closeLaboratoryPurchase])
  async function requestSignOut(){
    if(!window.confirm(language==='fa'?'از برنامه خارج می‌شوید؟ اطلاعات ذخیره‌نشده ممکن است از دست برود.': 'Sign out? Unsaved work may be lost.'))return false
    if(laboratoryCloseGuard.current&&!await laboratoryCloseGuard.current())return false
    logout();setAccess(undefined);setAuthenticated(false);setReauthRequired(false);return true
  }
  const closeForm = useCallback(async (key: WorkspaceTab) => {
    if (key === 'dashboard') return
    const keepsPurchaseDraft = isPurchaseTab(key) && registeredPurchasePreview && restoredPreview
    if(reauthRequired)return
    if(key==='finance'&&receiptCloseGuard.current){
      if(!await receiptCloseGuard.current())return
    }else if(!keepsPurchaseDraft&&!window.confirm(language==='fa'?'این فرم بسته شود؟ پیش از خروج اطلاعات را ذخیره کنید.':'Close this form? Save your work first.'))return
    if(key==='formLaboratory' && laboratoryCloseGuard.current && !await laboratoryCloseGuard.current())return
    if(key==='formLaboratory')closeLaboratoryPurchase()
    const destination = menu.includes('dashboard') ? 'dashboard' : menu.find(route => route !== key) ?? 'settings'
    setOpenTabs(current => [destination, ...current.filter(route => route !== key && route !== destination)])
    setActive(current => current === key ? destination : current)
    setReturnToPurchase(Boolean(keepsPurchaseDraft))
    if (keepsPurchaseDraft) {
      setSidebarCollapsed(false)
    }
  }, [language, menu, reauthRequired, restoredPreview, registeredPurchasePreview, closeLaboratoryPurchase])
  const purchaseCloseHandlers = useMemo(() => new Map(purchaseTabs.map(tab => [tab, () => void closeForm(tab)])), [closeForm])
  const closeSaleTab=useCallback(()=>void closeForm('sales'),[closeForm])

  const closeActiveByEscape = useCallback(async () => {
    if(reauthRequired)return
    if (active === 'dashboard') {
      await requestSignOut()
      return
    }
    await closeForm(activeTab)
  }, [active, activeTab, closeForm, language, reauthRequired])

  function toggleSidebar() {
    if (purchaseEntryActive) {
      setPurchaseSidebarOpen(value => !value)
      return
    }
    setSidebarCollapsed(value => {
      localStorage.setItem('sidebar-collapsed', value ? '0' : '1')
      return !value
    })
  }

  const applyPreferences = useCallback((value: UserPreferences) => {
    setLanguage(value.preferredLanguage); setTheme(value.theme); setCompactMode(value.compactMode); setSessionTimeoutMinutes(value.sessionTimeoutMinutes); setFontFamily(value.fontFamily); setFontSize(value.fontSize)
    localStorage.setItem('theme', value.theme); localStorage.setItem('compact-mode', value.compactMode ? '1' : '0'); localStorage.setItem('session-timeout', String(value.sessionTimeoutMinutes))
    localStorage.setItem('font-family', value.fontFamily); localStorage.setItem('font-size', value.fontSize)
    setAccess(current => current ? { ...current, ...value } : current)
  }, [])

  const currentPreferences = useCallback((preferredLanguage: Language): UserPreferences => ({
    preferredLanguage, sessionTimeoutMinutes, theme, compactMode, fontFamily, fontSize
  }), [sessionTimeoutMinutes, theme, compactMode, fontFamily, fontSize])

  const savePreferences = useCallback(async (value: UserPreferences) => {
    const saved = await apiRequest<UserPreferences>('/api/user-settings', { method: 'PUT', body: JSON.stringify(value) })
    applyPreferences(saved)
    return saved
  }, [applyPreferences])

  const changeLanguage = useCallback(async (next: Language) => {
    const sequence = ++languageChangeSequence.current
    const preferences = currentPreferences(next)
    setLanguageNotice('')
    applyPreferences(preferences)
    const request = languageSaveQueue.current.then(() => apiRequest<UserPreferences>('/api/user-settings', { method: 'PUT', body: JSON.stringify(preferences) }))
    languageSaveQueue.current = request.then(() => undefined, () => undefined)
    try {
      const saved = await request
      if (sequence === languageChangeSequence.current) applyPreferences(saved)
    }
    catch {
      if (sequence === languageChangeSequence.current) setLanguageNotice(next === 'fa' ? 'زبان تغییر کرد، اما ذخیرهٔ آن برای ورود بعدی ناموفق بود.' : next === 'zh' ? '语言已更改，但无法保存供下次登录使用。' : 'Language changed, but it could not be saved for your next sign-in.')
    }
  }, [applyPreferences, currentPreferences])

  useEffect(() => {
    document.documentElement.lang = language
    document.documentElement.dir = dir
    localStorage.setItem('language', language)
  }, [language, dir])

  useEffect(() => {
    try { sessionStorage.setItem(workspaceStateKey, JSON.stringify({ active: activeTab, openTabs })) }
    catch { /* Keep the current workspace usable when browser storage is unavailable. */ }
  }, [activeTab, openTabs])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => { document.documentElement.dataset.theme = theme === 'system' ? (media.matches ? 'dark' : 'light') : theme }
    apply(); media.addEventListener('change', apply)
    document.documentElement.classList.toggle('compact-mode', compactMode)
    return () => media.removeEventListener('change', apply)
  }, [theme, compactMode])

  useEffect(() => {
    document.documentElement.dataset.userFont = fontFamily
    document.documentElement.dataset.userFontSize = fontSize
  }, [fontFamily, fontSize])

  useEffect(() => {
    const expired = (event: Event) => {
      setAuthNotice(loginText[language].sessionExpired)
      setReauthRequired(true)
    }
    window.addEventListener('auth-expired', expired)
    return () => window.removeEventListener('auth-expired', expired)
  }, [language])

  useEffect(() => {
    if (!authenticated || demoMode || laboratoryRoute) return
    setLoading(true)
    api<PurchasePage>('/api/purchases?page=1&pageSize=8').then(x => setPurchases(x.items)).catch(() => setPurchases([])).finally(() => setLoading(false))
  }, [authenticated, demoMode])

  useEffect(() => {
    if (!authenticated || demoMode || access) return
    let cancelled = false
    void api<Access>('/api/user-access').then(async value => {
      const savedLanguage = isLanguage(value.preferredLanguage) ? value.preferredLanguage : undefined
      const effectiveLanguage = explicitLoginLanguage ?? savedLanguage ?? (isLanguage(language) ? language : 'fa')
      const preferences: UserPreferences = { preferredLanguage: effectiveLanguage, sessionTimeoutMinutes: value.sessionTimeoutMinutes || 30, theme: value.theme || 'system', compactMode: value.compactMode, fontFamily: value.fontFamily || 'vazirmatn', fontSize: value.fontSize || 'normal' }
      applyPreferences(preferences)
      if (explicitLoginLanguage && explicitLoginLanguage !== savedLanguage) {
        try { await apiRequest<UserPreferences>('/api/user-settings', { method: 'PUT', body: JSON.stringify(preferences) }) }
        catch { if (!cancelled) setLanguageNotice(effectiveLanguage === 'fa' ? 'زبان انتخابی اعمال شد، اما ذخیرهٔ آن برای ورود بعدی ناموفق بود.' : effectiveLanguage === 'zh' ? '所选语言已应用，但无法保存供下次登录使用。' : 'Your selected language is active, but it could not be saved for your next sign-in.') }
      }
      if (cancelled) return
      setBootstrapError('');setAccess({ ...value, ...preferences })
      setAccessPermissions(value.permissions)
      setExplicitLoginLanguage(undefined)
    }).catch(error => {
      if (cancelled) return
      setBootstrapError(error instanceof Error?error.message:String(error))
      if(error&&typeof error==='object'&&'status' in error&&error.status===401)setReauthRequired(true)
    })
    return () => { cancelled = true }
  // Authentication starts one deterministic bootstrap. Language changes after bootstrap use changeLanguage.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authenticated, demoMode, access, applyPreferences,bootstrapAttempt])

  // No client-side idle logout: authentication expiry is handled by refresh/re-auth,
  // keeping the mounted workspace and unsaved fields intact.
  useEffect(() => {
    if (!authenticated || demoMode || laboratoryRoute) return
    const poll = () => {
      void apiRequest('/api/presence/heartbeat', { method: 'POST' }).catch(() => undefined)
      void api<MaintenanceNotice | null>('/api/presence/notice').then(setMaintenanceNotice).catch(() => undefined)
    }
    poll(); const timer = window.setInterval(poll, 30_000)
    return () => window.clearInterval(timer)
  }, [authenticated, demoMode])

  useEffect(() => {
    if (!access || demoMode) return
    const allowed = new Set(menu)
    setOpenTabs(current => {
      const next = current.filter(tab => allowed.has(routeForTab(tab)) && (!purchaseKindForTab(tab) || purchasePublished))
      if (!next.length) next.push(menu[0] ?? 'settings')
      if (!next.includes(activeTab)) setActive(next[0])
      return next
    })
  }, [access, menu, activeTab, demoMode, purchasePublished])

  useEffect(() => {
    window.addEventListener('close-active-form', closeActiveByEscape)
    return () => window.removeEventListener('close-active-form', closeActiveByEscape)
  }, [closeActiveByEscape])

  useEffect(() => {
    const implemented = ['persons', 'brands', 'warehouses', 'treasury', 'productGroups', 'yarns', 'purchaseOrders', 'commerce', 'dataBackup', 'businessContract', 'settings'] as MenuKey[]
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'F7' && active === 'dashboard' && !event.defaultPrevented && !demoMode && menu.includes('payments') &&
          !document.querySelector('[role=dialog]')) {
        event.preventDefault()
        if (!event.repeat) openForm('payments')
        return
      }
      if (event.key !== 'Escape' || event.defaultPrevented || implemented.includes(active) ||
          (active === 'finance' && import.meta.env.DEV && !demoMode) ||
          (event.target instanceof Element && event.target.closest('[role="dialog"]'))) return
      event.preventDefault()
      closeActiveByEscape()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [active, closeActiveByEscape, demoMode, menu])

  const refreshWorkItems = useCallback(() => {
    if (!authenticated) return
    if (demoMode) {
      const demo: WorkItem[] = [{ id: 'demo-commerce', category: 'CommerceOrder', summary: 'پیگیری خرید', title: 'سفارش خرید جدید', description: 'سفارش POR-2026-0001 برای بررسی واحد بازرگانی ارجاع شده است.', severity: 'Warning', target: 'commerce', entityId: 'o1', assignedAtUtc: new Date(Date.now() - 75 * 60_000).toISOString(), slaHours: 12 }]
      setWorkItems(demo); return
    }
    api<WorkItem[]>(workItemsPath).then(items => {
      setWorkItems(items)
    }).catch(() => setWorkItems([]))
  }, [authenticated, demoMode, workItemsPath])

  useEffect(() => {
    refreshWorkItems()
    const timer = window.setInterval(refreshWorkItems, 60_000)
    window.addEventListener('purchase-orders-changed', refreshWorkItems)
    window.addEventListener('sales-release-changed', refreshWorkItems)
    return () => {
      clearInterval(timer)
      window.removeEventListener('purchase-orders-changed', refreshWorkItems)
      window.removeEventListener('sales-release-changed', refreshWorkItems)
    }
  }, [refreshWorkItems])

  useEffect(() => {
    setWorkDrawerOpen(false)
    setExpandedWorkItem(undefined)
  }, [active])



  async function viewWorkItem(item: WorkItem) {
    setExpandedWorkItem(current => current === item.id ? undefined : item.id)
    if (item.viewedAtUtc || demoMode) {
      if (demoMode && !item.viewedAtUtc) setWorkItems(current => current.map(x => x.id === item.id ? { ...x, viewedAtUtc: new Date().toISOString() } : x))
      return
    }
    try {
      const state = await apiRequest<{ viewedAtUtc: string, actionStartedAtUtc?: string }>(`/api/work-items/${encodeURIComponent(item.id)}/view`, { method: 'POST' })
      setWorkItems(current => current.map(x => x.id === item.id ? { ...x, ...state } : x))
    } catch (error) { window.alert(error instanceof Error ? error.message : String(error)) }
  }

  async function actionWorkItem(item: WorkItem) {
    if (actioningWorkItem) return
    if (item.category === 'DispatchPricing' && saleCreating &&
      !window.confirm('ورود جاری بسته و فاکتور حواله باز شود؟')) return
    setActioningWorkItem(item.id)
    try {
      const state = demoMode ? { viewedAtUtc: new Date().toISOString(), actionStartedAtUtc: new Date().toISOString() }
        : await apiRequest<{ viewedAtUtc: string, actionStartedAtUtc: string, rowVersion?: string }>(item.category === 'CommerceOrder' ? withRowVersion(`/api/work-items/${encodeURIComponent(item.id)}/action`, item.rowVersion) : `/api/work-items/${encodeURIComponent(item.id)}/action`, { method: 'POST' })
      setWorkItems(current => current.map(x => x.id === item.id ? { ...x, ...state } : x))
    } catch (error) {
      window.alert(error instanceof Error ? error.message : String(error))
      if (isConcurrencyConflict(error)) {
        try { setWorkItems(await api<WorkItem[]>(workItemsPath)) }
        catch (reloadError) { window.alert(reloadError instanceof Error ? reloadError.message : String(reloadError)) }
      }
      return
    }
    finally { setActioningWorkItem(undefined) }
    setWorkDrawerOpen(false)
    if (item.target === 'commerce') { setCommerceTarget({ id: item.entityId, request: Date.now() }); openForm('commerce') }
    else if (item.target === 'dispatchOrders') { setSelectedDispatch({id:item.entityId,request:Date.now(),evidence:item.category==='DispatchEvidence'});openForm('dispatchOrders') }
    else if (item.category === 'DispatchPricing' && dispatchPricingPreview) {
      setSelectedSale({ id: item.entityId, request: Date.now() })
      openForm('sales')
    }
    else if (item.target === 'inventory') openForm('inventory')
  }

  const resumeSession=async()=>{
    const restored=await api<Access>('/api/user-access')
    if(access&&restored.id!==access.id){logout();throw Error('برای ادامه باید با همان حساب وارد شوید.')}
    setAccess(restored);setAccessPermissions(restored.permissions);setReauthRequired(false);setAuthNotice('');setBootstrapError('')
  }
  const recoveryLogin=<Login language={language} setLanguage={setLanguage} lockedEmail={access?.email} notice={authNotice} onSuccess={resumeSession}/>
  useLayoutEffect(() => {
    const strip = tabsRef.current
    if (!strip) return
    let pending = 0
    const measure = () => {
      strip.toggleAttribute('data-tab-overflow', strip.scrollWidth > strip.clientWidth)
      revealWorkspaceTab(strip)
    }
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(pending)
      pending = requestAnimationFrame(measure)
    })
    observer.observe(strip)
    for (const button of strip.children) observer.observe(button)
    measure()
    return () => { observer.disconnect(); cancelAnimationFrame(pending) }
  }, [activeTab, openTabs, menu, authenticated, access, language, fontFamily, fontSize, reauthRequired])

  const closeWorkspaceForm = (tab: WorkspaceTab) => {
    if (laboratoryRoute) { window.parent.postMessage({ type: 'close-operational-layout', route: laboratoryRoute }, location.origin); return }
    void closeForm(tab)
  }
  const laboratoryMenuForms = menu.flatMap(route => {
    if (!import.meta.env.DEV || laboratoryRoute || route === 'formLaboratory' || route === 'purchases' || route === 'sales' && !registeredPurchasePreview ||
      ['checks', 'partners', 'inventory', 'reports'].includes(route) && !restoredPreview ||
      route === 'finance' && (!import.meta.env.DEV || demoMode)) return []
    const tabs = route === 'purchaseOrders' ? [...orderTabs, 'purchaseOrders' as const] : route === 'commerce' && purchasePublished ? purchaseTabs.slice(1) : [route]
    return tabs.map(tab => ({ route: tab, title: tabTitle(tab), preview: operationalLayoutUrl(tab, language, access?.permissions ?? [], {
      theme, compactMode, fontFamily, fontSize, registeredPurchase: !!registeredPurchasePreview, purchasePublished,
      purchasePartnerReport, purchaseReplacement, demoMode, appearanceAccount: access?.id ?? 'local-demo',
    }) }))
  })
  const renderWorkspaceForm = (tab: WorkspaceTab) => tab === 'shipmentLoading' || tab === 'shipmentClearance' ? <ShipmentJourneyWorkspace
    mode={tab==='shipmentLoading'?'loading':'clearance'} language={language} onClose={()=>closeWorkspaceForm(tab)}/> : tab === 'containerReport' ?
    <ShipmentContainerReport language={language} onClose={()=>closeWorkspaceForm(tab)}/> : tab === 'treasury' ? <TreasuryAccountsPage language={language} onClose={()=>closeWorkspaceForm('treasury')}/> : tab === 'dispatchOrders' ? <DispatchOrderPage language={language} selected={selectedDispatch} onClose={()=>closeWorkspaceForm('dispatchOrders')} onChanged={refreshWorkItems} onOpenSale={registeredPurchasePreview&&menu.includes('sales')?id=>{if(saleCreating&&!window.confirm('ورود جاری بسته و فاکتور حواله باز شود؟'))return;setSelectedSale({id,request:Date.now()});openForm('sales')}:undefined}/> : tab === 'payments' && import.meta.env.DEV ? <PaymentPage language={language} onClose={()=>closeWorkspaceForm('payments')}/> : tab === 'finance' && import.meta.env.DEV && !demoMode ? <CustomerReceiptRoute language={language} onClose={()=>closeWorkspaceForm('finance')} registerCloseGuard={registerReceiptCloseGuard}/> : tab === 'persons' ? <PersonsPage language={language} demoMode={demoMode} authenticatedUserId={access?.id} active={!!laboratoryRoute || active === tab} administrator={access?.roles.includes('Administrator') ?? false} /> : tab === 'productGroups' ? <ProductGroupOperationalPage language={language} can={operation => access?.permissions.includes('productGroups.'+operation) ?? false} isAdministrator={access?.roles.includes('Administrator') ?? false} onClose={()=>closeWorkspaceForm('productGroups')} /> : tab === 'warehouses' ? <WarehousesPage language={language} onClose={()=>closeWorkspaceForm('warehouses')} /> : tab === 'brands' ? <BrandsPage language={language} demoMode={demoMode} /> : tab === 'formLaboratory' ? (laboratoryPurchaseOpen && access
            ? <YarnPurchaseRegisteredPreview key={access.id} language={language} userId={access.id} viewOnly operational onClose={closeLaboratoryPurchase} />
            : <FormLaboratoryPage language={language} authenticatedUserId={access?.id ?? (demoMode ? 'local-demo' : undefined)} requestedDesign={requestedDesign} registerCloseGuard={registerLaboratoryCloseGuard}
                onOpenPublishedPurchase={purchasePublished ? openLaboratoryPurchase : undefined} operationalMenuForms={import.meta.env.DEV ? laboratoryMenuForms : undefined} />) : tab === 'yarns' ? <YarnsPage language={language} demoMode={demoMode} onClose={()=>closeWorkspaceForm('yarns')} /> : routeForTab(tab) === 'purchaseOrders' ? <PurchaseOrdersPage language={language} demoMode={demoMode} entryKind={orderKindForTab(tab)} userId={access?.id}
              /> : isPurchaseTab(tab) ? (registeredPurchasePreview && access ? <YarnPurchaseRegisteredPreview key={access.id} entryKind={purchaseKindForTab(tab)} language={language} userId={access.id} operational={purchasePublished} onCreateModeChange={purchaseCreateHandlers.get(tab)} onClose={purchaseCloseHandlers.get(tab)!} /> : purchaseReplacement ? <YarnPurchasePage initialOrderId={commerceTarget?.id} onClose={() => void closeForm('commerce')} onChanged={refreshWorkItems} /> : <CommercePage language={language} initialOrderId={commerceTarget?.id} actionRequest={commerceTarget?.request} onChanged={refreshWorkItems} />) : tab === 'sales' && registeredPurchasePreview && restoredPreview ? <SaleEntryPage language={language} selected={selectedSale} onCreateModeChange={setSaleCreating} onClose={closeSaleTab} onDispatch={menu.includes('dispatchOrders')?()=>openForm('dispatchOrders'):undefined}/> : tab === 'checks' && restoredPreview && !demoMode ? <CheckCirculationReport language={language} /> : (tab === 'reports' || tab === 'inventory' || tab === 'partners') && restoredPreview && !demoMode ? <TradeBalances kind={tab} language={language} userId={access?.id} showPrices={access?.roles.some(role => role === 'Administrator' || role === 'Manager')} alternate={tab === 'partners' && purchasePartnerReport ? <YarnPartnerReportPage operational /> : undefined} /> : tab === 'partners' && purchasePartnerReport ? <YarnPartnerReportPage operational /> : tab === 'users' ? <UsersPage language={language} administrator={access?.roles.includes('Administrator') ?? false} /> : tab === 'dataBackup' ? <DataBackupPage language={language} onRestored={notice => { logout(); setAccess(undefined); setAuthenticated(false); setAuthNotice(notice) }} /> : tab === 'businessContract' ? <BusinessContractPage language={language} canEdit={demoMode || (access?.permissions.includes('settings.edit') ?? false)} /> : tab === 'settings' ? <UserSettingsPage language={language} onLanguageChanged={changeLanguage} onPreferencesChanged={savePreferences} onPasswordChanged={() => { setReauthRequired(true); setAuthNotice(language === 'fa' ? 'رمز عبور تغییر کرد. لطفاً با رمز جدید وارد شوید.' : language === 'zh' ? '密码已更改，请使用新密码登录。' : 'Password changed. Please sign in with your new password.') }} /> : tab === 'dashboard' ? <>
          <div className="metrics">
          <Metric label={t.openReceivables} value={language === 'fa' ? '۲٬۱۸۰٬۰۰۰٬۰۰۰' : '2,180,000,000'} unit={t.irr} trend={language === 'fa' ? '+۸٫۲٪' : '+8.2%'} tone="gold" />
          <Metric label={t.inventoryValue} value={language === 'fa' ? '۴۳٬۶۴۳٫۷' : '43,643.7'} unit={t.kg} trend={t.twoWarehouses} tone="teal" />
          <Metric label={t.checksDue} value={language === 'fa' ? '۱۲' : '12'} unit={t.checkItems} trend={t.dueToday} tone="coral" />
          <Metric label={t.partnerBalance} value={language === 'fa' ? '۴۶۷٬۲۲۹' : '467,229'} unit={t.usd} trend={t.updated} tone="navy" />
        </div>
        <div className="layout-grid">
          <section className="panel purchase-panel" aria-label={t.recentPurchases}><div className="panel-head"><div><p>{t.recentPurchasesHint}</p></div><button>{t.allItems} ←</button></div>
            {loading ? <p role="status">{t.loading}</p> : <DashboardPurchasesGrid rows={purchases} language={language} demoMode={demoMode} />}
          </section>
          <aside className="panel actions"><div className="panel-head"><div><h2>{t.quickActions}</h2><p>{t.quickActionsHint}</p></div></div>
            <button><span className="action-icon purchase">⇩</span><b>{t.newPurchase}</b><small>Ctrl + P</small></button>
            <button><span className="action-icon sale">↗</span><b>{t.newSale}</b><small>Ctrl + S</small></button>
            <button disabled={!import.meta.env.DEV || demoMode || !menu.includes('finance')} onClick={() => openForm('finance')}><span className="action-icon receipt">＋</span><b>{t.receipt}</b></button>
            <button disabled={demoMode || !menu.includes('payments')} onClick={() => openForm('payments')}><span className="action-icon payment">−</span><b>{t.payment}</b><small>F7</small></button>
            <div className="due-card"><div className="ring"><b>{language === 'fa' ? '۷۵٪' : '75%'}</b></div><div><strong>{t.scheduledCollection}</strong><small>{t.thisMonth}</small></div></div>
          </aside>
          </div>
          </> : <section className="panel coming-soon"><span>{icons[routeForTab(tab)]}</span><h2>{t[routeForTab(tab)]}</h2><p>{t.comingSoon}</p></section>

  if (laboratoryRoute) return <ComponentListProvider role="admin"><div dir={dir}><main className="laboratory-live-workspace">
    <section className="content tabbed-content persons-content"><div className="form-tab-pane active" data-entry-workspace-tab>
      <DatePageScope pageId={laboratoryRoute} userId={access?.id}><WorkspacePageBoundary language={language} onRetry={()=>retryPages[routeForTab(laboratoryRoute)]?.()} onClose={()=>closeWorkspaceForm(laboratoryRoute)} onHome={()=>closeWorkspaceForm(laboratoryRoute)}>
        <Suspense fallback={<div role="status">{t.loading}</div>}><OperationalLayoutCanvas route={laboratoryRoute} language={language}>{renderWorkspaceForm(laboratoryRoute)}</OperationalLayoutCanvas></Suspense>
      </WorkspacePageBoundary></DatePageScope>
    </div></section>
  </main></div></ComponentListProvider>
  if (!authenticated) return <Login language={language} setLanguage={value => { setLanguage(value); setExplicitLoginLanguage(value) }} notice={authNotice} onSuccess={() => { setReauthRequired(false);setAuthNotice(''); setAccess(undefined); setAuthenticated(true) }} />
  if (!demoMode&&!access&&reauthRequired)return <div data-session-recovery role="dialog" aria-modal="true">{recoveryLogin}</div>
  if (!demoMode&&!access&&bootstrapError)return <main className="app-language-loading" dir={dir}><p role="alert">{bootstrapError}</p><button onClick={()=>{setBootstrapError('');setBootstrapAttempt(n=>n+1)}}>{language==='fa'?'تلاش دوباره، بدون خروج':'Retry without signing out'}</button><button onClick={()=>setReauthRequired(true)}>{language==='fa'?'ورود مجدد':'Sign in again'}</button></main>
  if (!demoMode && !access) return <main className="app-language-loading" dir={dir}><div className="brand-mark large">G</div><strong>Global Trade</strong><span>{language === 'fa' ? 'در حال آماده‌سازی محیط کار…' : language === 'zh' ? '正在准备工作区…' : 'Preparing your workspace…'}</span></main>

  return <><ComponentListProvider role={demoMode||access?.roles.some(role=>role==='Administrator'||role==='Manager')?'admin':'user'}><div inert={reauthRequired||undefined} className={`app-shell theme-${theme} ${compactMode ? 'compact-ui' : ''} ${visibleSidebarCollapsed ? 'sidebar-collapsed' : ''}`} dir={dir}>
    {languageNotice && <div className="language-notice" role="status"><span>{languageNotice}</span><button aria-label={language === 'fa' ? 'بستن' : language === 'zh' ? '关闭' : 'Close'} onClick={() => setLanguageNotice('')}>×</button></div>}
    {maintenanceNotice && <div className="maintenance-overlay" role="alertdialog" aria-modal="true"><section><div className="maintenance-icon">!</div><h2>{language === 'fa' ? 'درخواست خروج از سیستم' : 'Sign-out requested'}</h2><p>{language === 'fa' ? `برای انجام ${maintenanceNotice.operation === 'Backup' ? 'تهیه نسخه پشتیبان' : 'بازخوانی اطلاعات'} از شما خواسته شده از سیستم خارج شوید.` : `Please sign out so ${maintenanceNotice.operation.toLowerCase()} can begin.`}</p><dl><div><dt>{language === 'fa' ? 'درخواست‌کننده' : 'Requested by'}</dt><dd>{maintenanceNotice.requesterName}</dd></div><div><dt>{language === 'fa' ? 'نقش' : 'Role'}</dt><dd>{formatMaintenanceRoles(maintenanceNotice.requesterRoles, language)}</dd></div><div><dt>{language === 'fa' ? 'دلیل' : 'Reason'}</dt><dd>{maintenanceNotice.reason}</dd></div><div><dt>{language === 'fa' ? 'مدت تقریبی' : 'Estimated duration'}</dt><dd>{maintenanceNotice.estimatedMinutes} {language === 'fa' ? 'دقیقه' : 'minutes'}</dd></div></dl><button className="primary" onClick={async() => { if(!await requestSignOut())return;setMaintenanceNotice(null); setAuthNotice(language === 'fa' ? `به درخواست ${maintenanceNotice.requesterName} برای عملیات نگهداری خارج شدید. پس از حدود ${maintenanceNotice.estimatedMinutes} دقیقه دوباره وارد شوید.` : `Signed out for maintenance requested by ${maintenanceNotice.requesterName}. Try again in about ${maintenanceNotice.estimatedMinutes} minutes.`) }}>{language === 'fa' ? 'خروج از سیستم' : 'Sign out now'}</button></section></div>}
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark">G</div><div className="brand-copy"><strong>Global Trade</strong><small>YARN PARTNERSHIP</small></div><button className="collapse-sidebar" aria-expanded={!visibleSidebarCollapsed} aria-label={t.collapseMenu} title={t.collapseMenu} onClick={toggleSidebar}>
        <svg viewBox="0 0 20 20" aria-hidden="true"><path d={(dir === 'rtl') !== visibleSidebarCollapsed ? 'M7 4l6 6-6 6' : 'M13 4l-6 6 6 6'}/></svg>
      </button></div>
      <NavigationSidebar key={access?.id ?? 'demo'} language={language} userId={access?.id} administrator={Boolean(access?.roles.includes('Administrator') && access.permissions.includes('settings.edit'))} demoMode={demoMode} allowedRoutes={menu} active={active} returnRoute={returnToPurchase && active === "dashboard" ? "commerce" : undefined} onOpen={openForm} activePurchaseKind={purchaseKindForTab(activeTab)} onOpenPurchase={purchasePublished ? openPurchaseKind : undefined} commerceCount={commerceOrderCount} activeOrderKind={orderKindForTab(activeTab)} onOpenOrder={kind=>openForm(('purchaseOrders:' + kind) as OrderTab)} purchasePublished={purchasePublished} onOpenDesign={import.meta.env.DEV && access?.roles.includes('Administrator') && menu.includes('formLaboratory') ? id => { openForm('formLaboratory'); closeLaboratoryPurchase(); setRequestedDesign({ id, sequence: Date.now() }) } : undefined} />
      <div className="user"><div className="avatar">{access?.displayName?.[0] ?? 'A'}</div><div><b>{access?.displayName ?? 'Administrator'}</b><small>{access?.roles?.join('، ') || `${t.systemStatus}: ${t.healthy}`}</small></div><button title={t.signOut} onClick={()=>void requestSignOut()}>↪</button></div>
    </aside>
    <main>
      <header className="workspace-header">
        <div className="workspace-topbar"><button className="mobile-menu" onClick={toggleSidebar}>☰</button><div className="workspace-title"><strong>Global Trade</strong><span>/</span><b>{tabTitle(activeTab)}</b></div><div className="header-actions"><button className="app-refresh" type="button" aria-label={language === 'fa' ? 'تازه‌سازی کل برنامه' : language === 'zh' ? '刷新整个应用' : 'Refresh application'} title={language === 'fa' ? 'تازه‌سازی کل برنامه' : language === 'zh' ? '刷新整个应用' : 'Refresh application'} onClick={() => window.location.reload()}><span aria-hidden="true">⟳</span></button><label className="app-language-selector"><span className="sr-only">{loginText[language].language}</span><select dir="ltr" aria-label={loginText[language].language} value={language} onChange={event => void changeLanguage(event.target.value as Language)}>{(Object.keys(languageNames) as Language[]).map(key => <option key={key} value={key}>{languageNames[key]}</option>)}</select></label><button className={`notification ${workDrawerOpen ? 'active' : ''} ${pendingWorkItemCount ? 'unseen' : ''}`} aria-expanded={workDrawerOpen} title={language === 'fa' ? `کارتابل ${tabTitle(activeTab)}` : language === 'zh' ? `${tabTitle(activeTab)}工作台` : `${tabTitle(activeTab)} inbox`} onClick={() => setWorkDrawerOpen(x => !x)}>♢{currentWorkItems.length > 0 && <i>{currentWorkItems.length}</i>}</button></div>
          {activeTab!=='dashboard'&&<button type="button" className="workspace-form-close" aria-label={language==='fa'?'بستن صفحهٔ فعال':language==='zh'?'关闭当前页面':'Close active form'} onClick={()=>void closeForm(activeTab)}>×</button>}
        </div>
        <div className="form-tabs" ref={tabsRef}>{openTabs.filter(key => menu.includes(routeForTab(key))).map(key => <button key={key} className={activeTab === key ? 'active' : ''} data-workspace-route={key} aria-current={activeTab === key ? 'page' : undefined} title={tabTitle(key)} onClick={() => {
          setReturnToPurchase(false)
          if (activeTab === key) revealWorkspaceTab(tabsRef.current)
          setActive(key)
        }}><span>{icons[routeForTab(key)]}</span><span className="workspace-tab-title">{tabTitle(key)}</span>{key !== "dashboard" && <i role="button" aria-label="close" onClick={event => { event.stopPropagation(); closeForm(key) }}>×</i>}</button>)}</div>
      </header>
      <button className={`work-drawer-rail ${workDrawerOpen ? 'open' : ''} ${pendingWorkItemCount ? 'unseen' : ''}`} onClick={() => setWorkDrawerOpen(x => !x)}><span>☷</span><b>{t.inbox}</b>{currentWorkItems.length > 0 && <i>{currentWorkItems.length}</i>}</button>
      <button aria-label={t.closeInbox} className={`work-drawer-backdrop ${workDrawerOpen ? 'open' : ''}`} onClick={() => setWorkDrawerOpen(false)} />
      <aside aria-hidden={!workDrawerOpen} className={`work-drawer ${workDrawerOpen ? 'open' : ''} ${pendingWorkItemCount ? 'unseen' : ''}`}><div className="work-drawer-head"><div><h2>{language === 'fa' ? `${t.inbox} ${tabTitle(activeTab)}` : `${tabTitle(activeTab)} ${t.inbox}`}</h2><span>{currentWorkItems.length} {t.activeTasks} — {pendingWorkItemCount} {t.awaitingAction}</span></div><button onClick={() => setWorkDrawerOpen(false)}>×</button></div>
        <div className="work-items">{currentWorkItems.length ? <WorkItemClock active={workDrawerOpen}>{clockNow => currentWorkItems.map(item => <WorkItemRow key={item.id} item={item} language={language} now={clockNow} expanded={expandedWorkItem === item.id} actioning={actioningWorkItem === item.id} onView={() => void viewWorkItem(item)} onAction={() => void actionWorkItem(item)} />)}</WorkItemClock> : <p>{t.noActiveTask}</p>}</div>
        <button className="work-refresh" onClick={refreshWorkItems}>{t.refreshInbox}</button>
      </aside>
      <section className={`content tabbed-content ${active === 'persons' || active === 'brands' || active === 'warehouses' || active === 'productGroups' || active === 'formLaboratory' || active === 'yarns' || active === 'purchaseOrders' || active === 'commerce' || active === 'finance' || active === 'users' || active === 'dataBackup' || active === 'businessContract' || active === 'settings' ? 'persons-content' : ''}`}>
        {openTabs.filter(key => menu.includes(routeForTab(key))).map(tab => <div key={tab} className={`form-tab-pane ${activeTab === tab ? 'active' : ''}`} aria-hidden={activeTab !== tab} data-entry-workspace-tab>
          {(tab === activeTab || visitedTabs.includes(tab)) && <DatePageScope pageId={tab} userId={access?.id}><WorkspacePageBoundary language={language} onRetry={() => retryPages[routeForTab(tab)]?.()} onClose={() => void closeForm(tab)} onHome={() => openForm('dashboard')}><Suspense fallback={registeredPurchasePreview&&['sales','commerce'].includes(routeForTab(tab))?<InvoiceOpeningFrame sale={tab==='sales'} language={language}/>:<div className="panel" role="status" aria-live="polite">{t.loading}</div>}>
          {renderWorkspaceForm(tab)}
          </Suspense></WorkspacePageBoundary></DatePageScope>}
        </div>)}
      </section>
    </main>
  </div></ComponentListProvider>
    {reauthRequired&&<div data-session-recovery role="dialog" aria-modal="true" aria-label={language==='fa'?'ورود مجدد با حفظ فرم‌های باز':'Sign in again without losing work'} style={{position:'fixed',inset:0,zIndex:2147483647,overflow:'auto',background:'#edf3f2'}}>
      <p role="status" style={{textAlign:'center'}}>{language==='fa'?'فرم‌ها و اطلاعات واردشده حفظ شده‌اند. برای ادامه با همان حساب دوباره وارد شوید.':'Your open forms are preserved. Sign in with the same account to continue.'}</p>
      {recoveryLogin}
    </div>}
  </>
}

function WorkItemClock({active,children}:{active:boolean;children:(now:number)=>React.ReactNode}) {
  const [now,setNow]=useState(Date.now)
  useEffect(()=>{
    if (!active) return
    setNow(Date.now())
    const timer=window.setInterval(()=>setNow(Date.now()),1000)
    return ()=>window.clearInterval(timer)
  },[active])
  return children(now)
}

function WorkItemRow({ item, language, now, expanded, actioning, onView, onAction }: { item: WorkItem, language: Language, now: number, expanded: boolean, actioning: boolean, onView: () => void, onAction: () => void }) {
  const fa = language === 'fa'
  const t = text[language]
  const assigned = new Date(item.assignedAtUtc).getTime()
  const stopped = item.actionStartedAtUtc ? new Date(item.actionStartedAtUtc).getTime() : now
  const elapsed = Math.max(0, stopped - assigned)
  const overdue = elapsed > item.slaHours * 3_600_000
  const time = new Date(item.assignedAtUtc).toLocaleTimeString(fa ? 'fa-IR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })
  return <article className={`work-item-row ${!item.actionStartedAtUtc ? 'new' : ''} ${item.actionStartedAtUtc ? 'started' : ''} ${item.severity.toLowerCase()}`}>
    <div className="work-item-main">
      <time><b>{formatPersianDate(item.assignedAtUtc)}</b><small>{time}</small></time>
      <strong>{item.summary}</strong>
      <span className={`task-timer ${overdue ? 'overdue' : ''} ${item.actionStartedAtUtc ? 'stopped' : ''}`} title={`${t.roleSla}: ${item.slaHours}h`}><b>{formatElapsed(elapsed, fa)}</b><small>{item.actionStartedAtUtc ? t.stopped : (fa ? `مهلت ${item.slaHours} ساعت` : `${item.slaHours}h SLA`)}</small></span>
      <button className="task-view" onClick={onView}>{t.view}</button>
      <button className="task-action" disabled={actioning} onClick={onAction}>{actioning ? t.opening : item.actionStartedAtUtc ? t.continueAction : t.act}</button>
    </div>
    {expanded && <div className="work-item-details"><b>{item.title}</b><p>{item.description}</p><small>{t.taskType}: {item.category}</small></div>}
  </article>
}

function formatElapsed(milliseconds: number, persian: boolean) {
  const totalSeconds = Math.floor(milliseconds / 1000)
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const value = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  return persian ? value.replace(/\d/g, digit => '۰۱۲۳۴۵۶۷۸۹'[Number(digit)]) : value
}

function Metric({ label, value, unit, trend, tone }: { label: string, value: string, unit: string, trend: string, tone: string }) {
  return <article className={`metric ${tone}`}><div className="metric-icon">◇</div><p>{label}</p><strong>{value}</strong><div><span>{unit}</span><em>{trend}</em></div></article>
}

function Login({ language, setLanguage, notice, onSuccess,lockedEmail }: { language: Language, setLanguage: (x: Language) => void, notice?: string, onSuccess: () => void|Promise<void>,lockedEmail?:string }) {
  const t = text[language], authText = loginText[language], fa = language === 'fa'
  const [mode, setMode] = useState<'login' | 'otp' | 'activate' | 'reset' | 'forgot'>(activationToken ? 'activate' : recoveryToken ? 'reset' : 'login')
  const [email, setEmail] = useState(lockedEmail??(import.meta.env.DEV ? 'admin@yarntrade.local' : ''))
  const [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState('')
  const [code, setCode] = useState(''), [challenge, setChallenge] = useState<EmailChallenge>()
  const [showPassword, setShowPassword] = useState(false), [busy, setBusy] = useState(false), [developmentBusy, setDevelopmentBusy] = useState(false)
  const [error, setError] = useState(notice ?? ''), [message, setMessage] = useState(''), [wait, setWait] = useState(0)
  useEffect(() => { if (wait <= 0) return; const timer = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(timer) }, [wait])
  function authError(e: unknown) {
    const status = e && typeof e === 'object' && 'status' in e ? e.status : 0
    if(status===408){setError(fa?'پاسخ ورود دریافت نشد؛ بدون بستن برنامه دوباره تلاش کنید.':'Sign-in timed out. Retry without closing the application.');return}
    setError(status === 429 ? authText.rateLimited : status === 503 ? authText.emailUnavailable : status === 401 ? authText.incorrectCredentials : (mode === 'activate' || mode === 'reset') && status === 400 ? authText.passwordPolicyFailed : authText.operationFailed)
  }
  async function submit(e: FormEvent) {
    e.preventDefault(); setError(''); setBusy(true)
    try {
      if (mode === 'login') {
        const result = await login(email, password); setPassword('')
        if ('requiresVerification' in result) { setChallenge(result); setWait(result.resendAfterSeconds); setMode('otp') } else await onSuccess()
      } else if (mode === 'otp' && challenge) { await verifyEmail(challenge.challenge, code, email); await onSuccess() }
      else if (mode === 'forgot') {
        await authenticationRequest('forgotPassword', { email })
        setMessage(authText.forgotSent)
      } else {
        if (password !== confirmation) { setError(authText.passwordMismatch); return }
        await authenticationRequest(mode === 'activate' ? 'activate' : 'resetPassword', { token: mode === 'activate' ? activationToken : recoveryToken, newPassword: password })
        setPassword(''); setConfirmation(''); setMode('login'); setMessage(authText.passwordSaved)
      }
    } catch (e) { authError(e) } finally { setBusy(false) }
  }
  async function resend() {
    if (!challenge) return
    setBusy(true); setError('')
    try { const result = await authenticationRequest<EmailChallenge>('resend-code', { challenge: challenge.challenge }); setChallenge(result); setCode(''); setWait(result.resendAfterSeconds) }
    catch (e) { authError(e) } finally { setBusy(false) }
  }
  const [developmentProfile,setDevelopmentProfile]=useState<'developer'|'manager'|'user'>('developer')
  async function developmentLogin() {
    setDevelopmentBusy(true); setError(''); setMessage('')
    try { if (await tryDevelopmentSession(developmentProfile)) await onSuccess(); else setError(authText.developmentUnavailable) }
    catch { setError(authText.developmentUnavailable) }
    finally { setDevelopmentBusy(false) }
  }
  const choosingPassword = mode === 'activate' || mode === 'reset'
  return <main className="login-page" dir={fa ? 'rtl' : 'ltr'}>
    <form className="login-card" onSubmit={submit}>
      <div className="login-language" role="group" aria-label={authText.language} dir="ltr">{(['fa', 'en', 'zh'] as Language[]).map(option => <button type="button" key={option} className={language === option ? 'active' : ''} aria-pressed={language === option} onClick={() => setLanguage(option)}>{languageNames[option]}</button>)}</div>
      <header className="login-brand"><div className="brand-mark large">G</div><h1>Global Trade</h1><p>{mode === 'otp' ? authText.otpSent : choosingPassword ? authText.choosePassword : authText.subtitle}</p></header>
      {!lockedEmail && import.meta.env.DEV && mode === 'login' && <aside className="development-login"><span>{authText.developmentHint}</span><select aria-label={fa ? "حساب ورود توسعه" : "Development account"} value={developmentProfile} disabled={developmentBusy} onChange={event=>setDevelopmentProfile(event.target.value as typeof developmentProfile)}><option value="developer">{fa?"توسعه‌دهنده":"Developer"}</option><option value="manager">{fa?"مدیر":"Manager"}</option><option value="user">{fa?"کاربر عادی":"Ordinary user"}</option></select><button type="button" disabled={developmentBusy} onClick={() => void developmentLogin()}>{developmentBusy ? authText.working : authText.developmentAccess}</button></aside>}
      <div className="login-fields">
        {(mode === 'login' || mode === 'forgot') && <input dir={fa ? 'rtl' : 'ltr'} aria-label={t.email} autoComplete="username" placeholder={authText.emailPlaceholder} value={email} readOnly={Boolean(lockedEmail)} onChange={e => setEmail(e.target.value)} type="email" required />}
        {(mode === 'login' || choosingPassword) && <div className="login-password"><input dir={fa ? 'rtl' : 'ltr'} aria-label={t.password} autoComplete={choosingPassword ? 'new-password' : 'current-password'} placeholder={authText.passwordPlaceholder} minLength={choosingPassword ? 12 : undefined} value={password} onChange={e => setPassword(e.target.value)} type={showPassword ? 'text' : 'password'} required /><button className={showPassword ? 'password-visible' : ''} type="button" aria-label={showPassword ? authText.hidePassword : authText.showPassword} onClick={() => setShowPassword(x => !x)}>👁</button></div>}
        {choosingPassword && <input dir={fa ? 'rtl' : 'ltr'} aria-label={authText.confirmPassword} autoComplete="new-password" placeholder={authText.confirmPassword} type="password" value={confirmation} onChange={e => setConfirmation(e.target.value)} required minLength={12} />}
        {mode === 'otp' && <input className="login-code" dir="ltr" aria-label={authText.verificationCode} autoComplete="one-time-code" placeholder={authText.codePlaceholder} inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value)} required />}
      </div>
      {error && <div className="error" role="alert">{error}</div>}{message && <p role="status">{message}</p>}
      <button className="primary" type="submit" disabled={busy}>{busy ? authText.working : mode === 'otp' ? authText.verifySignIn : choosingPassword ? authText.savePassword : mode === 'forgot' ? authText.sendInstructions : t.login}</button>
      {mode === 'otp' && <button type="button" disabled={busy || wait > 0} onClick={() => void resend()}>{authText.resendCode}{wait > 0 ? ` (${wait})` : ''}</button>}
      {mode === 'login' && <button type="button" onClick={() => { setMode('forgot'); setError(''); setMessage('') }}>{authText.forgotPassword}</button>}
      {mode !== 'login' && <button type="button" disabled={busy} onClick={() => { setMode('login'); setError(''); setMessage(''); setPassword(''); setCode('') }}>{authText.backToSignIn}</button>}
    </form>
  </main>
}

function formatMaintenanceRoles(value: string, language: Language) {
  if (!value) return '—'
  if (language === 'en') return value
  const names: Record<string, string> = { Administrator: 'مدیر سیستم', Manager: 'مدیریت', Orders: 'سفارشات', Commerce: 'بازرگانی', WarehouseOperator: 'انباردار', FinanceOperator: 'مالی', Seller: 'فروشنده', Supplier: 'تأمین‌کننده', Partner: 'شریک', Customer: 'مشتری', Other: 'سایر' }
  return value.split(',').map(x => names[x.trim()] ?? x.trim()).join('، ')
}

