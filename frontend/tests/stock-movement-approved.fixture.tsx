import { createRoot } from 'react-dom/client'
import { StockMovementDialog } from '../src/forms/StockMovementDialog'
import '../src/styles.css'
import '../src/components/base-form/formTheme.css'
import '../src/forms/tradeBalances.css'

const params = new URLSearchParams(location.search)
const code = params.get('code')
if (!code) throw new Error('Provide the code of a stock item with movement in the restored development database.')
const root = createRoot(document.getElementById('root')!)
root.render(<StockMovementDialog activity={{ id: code, code }} language="fa" userId="stock-movement-regression"
  approvedPresentation onClose={() => root.unmount()} />)
