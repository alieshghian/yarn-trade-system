import type {CSSProperties, ReactNode} from 'react'

/** The form's own header is content, not Laboratory design chrome. */
export function FormDocumentHeader({title, actions, style, description, className}: {title:string; actions:ReactNode; style?:CSSProperties; description?:string; className?:string}) {
  return <header className={["form-laboratory-banner form-document-header", className].filter(Boolean).join(" ")} data-form-document-header style={style}>
    <div className="laboratory-banner-title"><strong>{title}</strong>{description && <p>{description}</p>}</div>{actions}
  </header>
}
