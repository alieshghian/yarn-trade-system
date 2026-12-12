import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { StockMovementDialog } from '../src/forms/StockMovementDialog'
import NavigationSidebar from '../src/NavigationSidebar'
import type { MenuKey } from '../src/navigation'
import '../src/styles.css'
import '../src/components/base-form/formTheme.css'
import '../src/forms/tradeBalances.css'

const params = new URLSearchParams(location.search)
const code = params.get('code')
if (!code) throw new Error('Provide the code of a stock item with movement in the restored development database.')
const root = createRoot(document.getElementById('root')!)
const warehouses=params.getAll('warehouse')
const warehouseReport=params.has('warehouseLedger') || warehouses.length>0
const report = <StockMovementDialog warehouseIds={warehouseReport ? warehouses : undefined} activity={warehouseReport ? {id:warehouses[0] ?? '',warehouse:params.get('warehouseCode') ?? 'انبار آزمون'} : {id:code,code}} language="fa" userId="stock-movement-regression"
  approvedPresentation onClose={() => root.unmount()} />
function WorkspaceFixture() {
  const [active,setActive]=useState<MenuKey>('inventory')
  const [collapsed,setCollapsed]=useState(false)
  return <div dir="rtl" className={'app-shell'+(collapsed?' sidebar-collapsed':'')}>
    <aside className="sidebar">
      <button type="button" data-fixture-toggle-menu onClick={()=>setCollapsed(value=>!value)}>منو</button>
      <NavigationSidebar language="fa" administrator={false} demoMode allowedRoutes={['dashboard','inventory','warehouses']} active={active}
        onOpen={setActive} commerceCount={0}/>
    </aside>
    <main>
      <div className="form-tab-pane active" data-fixture-route={active} aria-hidden={active!=='inventory'}>{report}</div>
    </main>
  </div>
}
root.render(params.has('workspace') ? <WorkspaceFixture/> : report)
