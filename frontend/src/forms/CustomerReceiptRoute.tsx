import {retryablePage} from '../WorkspacePageBoundary'

export const CustomerReceiptRoute = retryablePage(() => import('./CustomerReceiptPage'))
