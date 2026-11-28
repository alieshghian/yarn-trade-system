import type {FormSchemaTable} from './formSchema'
import type {BaseFormAction} from './types'

const labels={
  reference:{fa:'نرخ مرجع CNY/USD',en:'CNY/USD reference rate',zh:'人民币兑美元参考汇率'},
  effective:{fa:'نرخ محاسباتی CNY/USD',en:'CNY/USD effective rate',zh:'人民币兑美元计算汇率'},
  'total-cny':{fa:'جمع فاکتور CNY',en:'Invoice total (CNY)',zh:'发票总额（人民币）'},
  'total-usd':{fa:'مبلغ کل فاکتور USD',en:'Invoice total (USD)',zh:'发票总额（美元）'},
  goods:{fa:'جمع مبلغ کالا',en:'Goods total',zh:'货物总额'},
  weight:{fa:'جمع وزن',en:'Total weight',zh:'总重量'},
  volume:{fa:'جمع حجم',en:'Total volume',zh:'总体积'},
}

export type InvoiceSummaryCardId=keyof typeof labels

export function invoiceSummaryAction(table:FormSchemaTable,id:InvoiceSummaryCardId):BaseFormAction{
  const sizes=table.settings?.invoiceSummarySizes as Record<string,{width:number;height:number}>|undefined
  return {id:`invoice-summary.${table.id}.${id}`,label:labels[id],code:'',designerValue:true,designerDefaultSize:sizes?.[id]}
}

export function invoiceSummaryActions(table:FormSchemaTable){
  return (Object.keys(labels) as InvoiceSummaryCardId[]).map(id=>({ ...invoiceSummaryAction(table,id), summaryId:id }))
}
