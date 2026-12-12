import type { ReactNode } from 'react'
import type { Language } from '../i18n'
import { FormDocumentDialog } from '../components/base-form/FormDocumentDialog'
import { OperationalFormFrame } from '../components/base-form/OperationalFormFrame'
import { ReportRegionResize } from './ReportRegionResize'
import './tradeBalances.css'

export const reportAppearance = { colors: true, typography: true, formSize: true, tablePresentation: true }

export function TradeReportDialog({ id, title, language, onClose, children }: {
  id: string; title: string; language: Language; onClose: () => void; children: ReactNode
}) {
  return <FormDocumentDialog workspace title={title} language={language} onClose={onClose} panelClassName="trade-report-dialog"
    renderBody={header => <OperationalFormFrame formId={id} title={title} language={language} permissions={reportAppearance} nativeLayout>
      {controls => <div className="stock-movement-frame trade-balance-report" data-layout-editing={controls.editing || undefined}>
        {header(controls.actions, controls.headerStyle)}
        {controls.tools}
        {children}
        <ReportRegionResize reportId={id} enabled={controls.editing} />
      </div>}
    </OperationalFormFrame>} />
}
