import type { ReactNode } from 'react'

// Requiredness is part of the developer-authored form definition, not a user setting.
export type BaseFormField = { id: string, sectionId: string, minTracks: number, span: number, required?: boolean }
export type BaseFormSectionDefinition = { id: string, kind: 'editor' | 'grid' | 'footer' | 'group' }
export type BaseFormAction = { id: string; code: string; label: Record<'fa' | 'en' | 'zh', string>; primary?: boolean; disabled?: boolean; required?: boolean; keys?: readonly string[]; iconOnly?: boolean; designerMovable?: boolean; designerValue?: boolean; designerDefaultSize?: {width:number;height:number} }
export type BaseFormDefinition = { id: string, sections: BaseFormSectionDefinition[], fields: BaseFormField[], actions?: BaseFormAction[] }

// These extension points describe the next designer phase. They intentionally have no runtime UI yet.
export type DesignerExtensionPoints = {
  selection: 'all-fields-and-multi-field', propertyOverrides: 'per-property', typography: 'family-size-weight-italic',
  colors: 'background-foreground-border-and-states', interaction: 'live-preview-resize-drag-drop',
  history: 'undo-redo-save-cancel-reset', persistence: 'administrator-defaults-and-personal-settings'
}

export type FormSectionProps = { id: string, children: ReactNode, className?: string }
