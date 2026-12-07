import type { DesignerCanvas, DesignerDraft, DesignerRect, DesignerTableSettings } from './designer.ts'
import { attachCanvasLabelAboveInput, designerEffectiveValues } from './designer.ts'
import type { FormSchemaDraft, FormSchemaField } from './formSchema.ts'
import { invoiceAttachmentsComponentId } from './documentAttachmentContract.ts'
import { invoiceContainerBinding, invoiceContainerIndicatorId } from './invoiceContainerBinding.ts'
import { yarnPurchasePrototypeId } from './yarnPurchasePrototype.ts'
import { compactContainerAspect } from './container-loading/compactContainerBounds.ts'
import { isStockMovementToggle, stockMovementPresentation } from '../../forms/stockMovementPresentation.ts'

export function isCompactContainerField(formId:string,field?:FormSchemaField) {
  if (formId!==yarnPurchasePrototypeId || field?.componentId!==invoiceContainerIndicatorId) return false
  const binding=invoiceContainerBinding(field.settings?.containerIndicator)
  return field.sectionId==='demo.header' && binding.tableId==='demo.items' && binding.containerColumnId==='containerNumber'
}

export const tableDesignerKeys = ['filterPopupFontSize', 'gridSearchPosition', 'tableFont', 'tableHeaderHeight', 'tableColumns', 'tableHeaders'] as const
export const designerRectStyle = (rect?: DesignerRect) => rect ? { position: 'absolute' as const, left: rect.left, top: rect.top, width: rect.width, height: rect.height, transform: 'none', margin: 0 } : {}
const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

/** Merge per-property overrides, preserving inheritance for unspecified properties. */
export function mergeFormSettings<T>(baseline: T, overrides: unknown): T {
  if (!object(baseline) || !object(overrides)) return (overrides === undefined ? baseline : overrides) as T
  const result: Record<string, unknown> = { ...baseline }
  for (const [key, value] of Object.entries(overrides)) result[key] = mergeFormSettings(result[key], value)
  return result as T
}

export function formSettingsDifference(baseline: unknown, current: unknown): unknown {
  if (JSON.stringify(baseline) === JSON.stringify(current)) return undefined
  if (!object(current) || !object(baseline)) return current
  const difference: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(current)) {
    const changed = formSettingsDifference(baseline[key], value)
    if (changed !== undefined) difference[key] = changed
  }
  return Object.keys(difference).length ? difference : undefined
}

export function designerDraftForTable(draft: DesignerDraft, tableId?: string): DesignerDraft {
  return tableId ? mergeFormSettings(draft, draft.tables?.[tableId]) : draft
}

export function updateTableDesigner(draft: DesignerDraft, tableId: string | undefined, update: (table: DesignerDraft) => DesignerDraft): DesignerDraft {
  if (!tableId) return update(draft)
  const changed = update(designerDraftForTable(draft, tableId))
  const settings: DesignerTableSettings = {}
  for (const key of tableDesignerKeys) {
    const difference = formSettingsDifference(draft[key], changed[key])
    if (difference !== undefined) Object.assign(settings, { [key]: difference })
  }
  return { ...draft, tables: { ...draft.tables, [tableId]: settings } }
}

export function designerDraftForEditor(draft: DesignerDraft, schema: FormSchemaDraft, sectionId?: string): DesignerDraft {
  if (draft.layoutMode === 'schema') return { ...draft, canvas: undefined }
  const firstEditor = schema.sections.find(section => section.kind === 'editor')
  const fields = new Map(schema.fields.filter(field => !sectionId || field.sectionId === sectionId).map(field => [field.id, field]))
  const rootBelongsToSection = sectionId === firstEditor?.id
    && (!firstEditor?.tableHeaderFor || Object.keys(draft.canvas?.fields ?? {}).some(id => fields.has(id)))
  const stored = sectionId ? draft.sectionCanvases?.[sectionId] ?? (rootBelongsToSection ? draft.canvas : undefined) : draft.canvas
  const canvas: DesignerCanvas | undefined = stored ? { ...stored, fields: Object.fromEntries(Object.entries(stored.fields).filter(([id]) => fields.has(id))) } : undefined
  const standardControl = (field: FormSchemaField) => ['text','number','select','lookup'].includes(field.kind) && field.componentId !== invoiceContainerIndicatorId
  const peerFor = (field: FormSchemaField, left?: number) => [...fields.values()]
    .filter(peer => peer.id !== field.id && peer.sectionId === field.sectionId && standardControl(peer) && stored?.fields[peer.id])
    .sort((a,b) => left !== undefined
      ? Math.abs(stored!.fields[a.id].input.left-left)-Math.abs(stored!.fields[b.id].input.left-left)
      : Number(b.span===field.span)-Number(a.span===field.span))[0]
  const labelGap = (peer?: DesignerCanvas['fields'][string]) => {
    const gap = peer ? peer.input.top - peer.label.top - peer.label.height : 4
    return gap >= 0 && gap <= 16 ? gap : 4
  }
  // Project new fields below saved geometry without moving or overwriting surviving fields.
  if (canvas) for (const [id, field] of fields) {
    const compact=isCompactContainerField(schema.id,field)
    const existingField=canvas.fields[id]
    if (existingField) {
      if (field.sectionId === stockMovementPresentation.filtersSectionId && (id === 'dateFrom' || id === 'dateTo')) {
        const { input, label } = existingField
        canvas.fields[id] = { ...existingField, label: { ...label, left: input.left + input.width + 6, top: input.top, width: 36, height: input.height } }
      }
      if (isStockMovementToggle(field)) {
        const { input, label } = existingField
        canvas.fields[id] = { ...existingField, label: { ...label, left: input.left - label.width - 5, top: input.top } }
      }
      if (compact) {
        const input=existingField.input
        const width=Math.min(input.width,input.height*compactContainerAspect)
        const height=width/compactContainerAspect
        canvas.fields[id]=attachCanvasLabelAboveInput({...existingField,input:{...input,width,height}})
      } else if (field.componentId===invoiceAttachmentsComponentId) {
        const peer = peerFor(field, existingField.input.left)
        canvas.fields[id]=attachCanvasLabelAboveInput(existingField, labelGap(peer && stored?.fields[peer.id]))
      }
      continue
    }
    const top = Math.max(12, ...Object.values(canvas.fields).flatMap(field => Object.values(field).map(rect => rect.top + rect.height + 12)))
    const existing=Object.values(canvas.fields).map(field=>field.input.left)
    const left=Math.max(12,Math.min(canvas.width-60,existing.length?Math.min(...existing):12))
    const peer = peerFor(field), reference = peer && stored?.fields[peer.id]
    const dimensions = designerEffectiveValues(draft,id,'input')
    const width = Math.max(48, Math.min(Number(dimensions.width ?? (peer?.span===field.span ? reference?.input.width : undefined) ?? 320), canvas.width - left - 12))
    const height = compact ? width/compactContainerAspect : field.componentId === invoiceContainerIndicatorId ? 96 : Number(dimensions.height ?? reference?.input.height ?? 34)
    const labelHeight = reference?.label.height ?? 24, inputTop = top + labelHeight + labelGap(reference)
    canvas.fields[id] = { label: { left, top, width, height: labelHeight }, input: { left, top: inputTop, width, height } }
    canvas.height = Math.max(canvas.height, inputTop + height + 12)
  }
  return { ...draft, canvas }
}
